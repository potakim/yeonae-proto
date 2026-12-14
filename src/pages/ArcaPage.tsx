import { useEffect, useRef, useState } from 'react';
import ArcaCounselSheet from '../components/ArcaCounselSheet';
import ArcaGate from '../components/ArcaGate';
import BirthDateSheet from '../components/BirthDateSheet';
import ArcaPick from '../components/ArcaPick';
import { Avatar } from '../components/CharacterRow';
import MemorySheet from '../components/MemorySheet';
import { CrystalBall, TarotCardView } from '../components/Tarot';
import type { Character } from '../data/characters';
import { LOGIN_LINES, TAROT_PRICE } from '../data/pricing';
import { TAROT_MAX_QUESTION, TAROT_POSITIONS, TAROT_SPEC, TAROT_THREE, cardImage, fitsExtend, type TarotProduct } from '../data/tarot/cards';
import { ARCA_BIRTH, ARCA_COMPAT, ARCA_COUNSEL } from '../data/tarot/lines';
import { defaultBirth } from '../lib/birth-defaults';
import { ARCA_ASK, ARCA_CLOSE_NOTE, ARCA_EXTEND_LINE, ARCA_FAILED, ARCA_FAILED_NOTE, ARCA_GREETING, ARCA_GREETING_MEMBER, ARCA_PRODUCT_LABEL, ARCA_RETRY, ARCA_SCOPE_EXAMPLES, ARCA_SUBTITLE } from '../data/tarot/lines';
import { strongCrisis } from '../lib/ai/chat';
import { arcaChat, arcaCheck, arcaCreate, arcaRead, arcaReveal, arcaState, type ArcaRound, type ArcaState } from '../lib/arca-client';
import { getAccount, requestLogin, setAccount, useAccount } from '../lib/auth-client';
import { useSessionStore } from '../lib/sessions/context';
import { dateTitle, type ArcaCardView, type Session, type StoredMsg } from '../lib/sessions/store';
import { claimMemorySheet, setMemory } from '../lib/settings-client';

type Pay = { price: number; credits: number } & ({ kind: 'create'; product: TarotProduct; originId?: string } | { kind: 'read'; roundId: string } | { kind: 'chat'; content: string; requestId: string; birthSubmitted: boolean });
const WHO = '타로마스터 아르카';
const fixed = (content: string, kind: 'greet' | 'ask' | 'close', roundId?: string): StoredMsg => ({ role: 'assistant', content, fixed: true, arca: { kind, ...(roundId ? { roundId } : {}) } });
const errOf = (e: unknown) => e as { code?: string | null; message?: string; data?: { price?: number; credits?: number } };
function findLast<T>(list: readonly T[], ok: (x: T) => boolean): T | undefined {
  for (let i = list.length - 1; i >= 0; i--) if (ok(list[i])) return list[i];
  return undefined;
}

/**
 * 아르카의 방 (노션 최종기획안 아르카 1~3절).
 * 입장 → 고정 인사 → (비로그인) 질문 작성, '보내기'에서 로그인 → 초안 복원·직접 전송 → 질문 확인 → 상품 선택과 이용 조건 확인
 * → 카드 선택·확정 → 서버 추첨·공개·기본 의미 → 접수한 질문이 있으면 바로 리딩, 없으면 고민을 묻는다.
 * 로그인 회원은 인사 뒤에 상품부터 고른다. 카드는 서버가 뽑고, 화면은 회차 ID 와 공개된 카드만 가진다.
 */
export default function ArcaPage({
  character,
  session,
  onHome,
  starter,
  onCounsel,
  onCompat,
}: {
  character: Character;
  session: Session;
  onHome: () => void;
  /** 다른 상담사가 넘겨 준 고민 (사용자가 확인한 문장). 입장 연출 없이 첫 질문으로 접수한다 */
  starter?: string | null;
  /** 고른 상담사의 새 대화방 입력창에 초안을 채워 연다 (보내는 것은 사용자가 한다) */
  onCounsel: (characterId: string, text: string) => void;
  /** 확인한 문장을 서화의 새 상담 첫 메시지로 보낸다 */
  onCompat: (text: string) => void;
}) {
  const store = useSessionStore();
  const account = useAccount();
  const [msgs, setMsgs] = useState<StoredMsg[]>(session.messages);
  const list = useRef(msgs);
  const [draftEntry] = useState(() => !!store.getDraft(session.id)?.trim());
  const [input, setInputRaw] = useState(() => store.getDraft(session.id) ?? '');
  const setInput = (v: string) => {
    setInputRaw(v);
    store.setDraft(session.id, v);
  };
  const [state, setState] = useState<ArcaState | null>(null);
  const [picking, setPicking] = useState<ArcaRound | null>(null);
  const [loading, setLoading] = useState<'check' | 'read' | 'round' | 'chat' | null>(null);
  const [birthOpen, setBirthOpen] = useState(false);
  const [counselOpen, setCounselOpen] = useState(false);
  const [compatDraft, setCompatDraft] = useState<string | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const [pay, setPay] = useState<Pay | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [more, setMore] = useState(false);
  const [memorySheet, setMemorySheet] = useState(false);
  const checking = useRef(false);
  const bottom = useRef<HTMLDivElement | null>(null);

  const save = (next: StoredMsg[]) => {
    const firstUser = !list.current.some((m) => m.role === 'user') && next.some((m) => m.role === 'user');
    list.current = next;
    setMsgs(next);
    store.updateSession(session.id, {
      messages: next,
      ...(session.title === '새 상담' && firstUser ? { title: dateTitle(Date.now(), store.listSessions(character.id).filter((s) => s.id !== session.id).map((s) => s.title)) } : {}),
    });
  };
  const push = (...items: StoredMsg[]) => save([...list.current, ...items]);
  const refresh = () => void arcaState(store).then(setState).catch(() => {});
  useEffect(() => {
    if (account.member) refresh();
    // oxlint-disable-next-line react-hooks/exhaustive-deps -- 로그인 상태가 바뀔 때만
  }, [account.member]);
  useEffect(() => {
    bottom.current?.scrollIntoView?.({ block: 'end' });
  }, [msgs, loading, picking, failed]);

  // ── 지금 어느 단계인지는 저장된 말풍선에서 읽는다 (새로고침해도 같은 자리에서 이어진다)
  const entered = msgs.length > 0;
  const last = msgs[msgs.length - 1];
  const lastReveal = findLast(msgs, (m) => m.arca?.kind === 'reveal');
  const lastReading = findLast(msgs, (m) => m.arca?.kind === 'reading');
  const openRoundId = lastReveal?.arca?.roundId && !msgs.some((m) => m.arca?.kind === 'reading' && m.arca.roundId === lastReveal.arca!.roundId) ? lastReveal.arca.roundId : null;
  const guestEntry = msgs.filter((m) => m.arca?.kind === 'greet').length === ARCA_GREETING.length;
  const legacy = entered && !msgs.some((m) => m.arca);
  const safetyHold = findLast(msgs, (m) => m.role === 'assistant')?.arca?.status === 'safety';
  const closed = last?.arca?.kind === 'close';
  /** 카드를 고르기 전에 보낸 질문 (보완 답변 포함). 범위 밖·안전 안내 뒤에 보낸 글은 새 질문으로 본다 */
  const preParts = (() => {
    if (openRoundId) return [];
    const out: string[] = [];
    for (let i = msgs.length - 1; i >= 0; i--) {
      const m = msgs[i];
      if (m.role === 'user' && m.arca?.kind === 'question' && !m.arca.roundId) out.unshift(m.content);
      else if (m.role === 'assistant' && m.arca?.kind === 'reply' && m.arca.status === 'need_question' && !m.arca.roundId) continue;
      else break;
    }
    return out;
  })();
  const preReady = preParts.length > 0 && last?.role === 'user' && !!last.arca?.checked;
  const busy = !!loading || !!picking;
  // 열린 회차가 있는데 해석이 오지 않았다 (실패했거나 도중에 나갔다) → 같은 카드로 다시 읽는다
  const needsRead = !!openRoundId && !busy && (failed === openRoundId || last?.role === 'user' || last?.arca?.kind === 'reveal');
  const lastAction = last?.role === 'assistant' && last.arca?.kind === 'follow' ? last.arca.action : null;
  // 결과 아래의 다음 행동: 리딩 직후, 또는 아르카가 추가 리딩을 제안했을 때
  const afterReading = last?.arca?.kind === 'reading' || lastAction === 'more_reading';
  const showChooser = account.member && !busy && !openRoundId && !safetyHold && !closed && (preReady || (preParts.length === 0 && last?.arca?.kind === 'greet' && !guestEntry));
  // 로그인 회원은 인사 뒤에 상품부터 고르므로 그때는 입력창이 없다. 비로그인 입장·초안이 있는 입장·카드 공개 뒤·이미 말을 보낸 방에서는 입력창을 둔다
  const showInput = entered && !picking && (guestEntry || legacy || draftEntry || !!openRoundId || !!lastReading || msgs.some((m) => m.role === 'user') || !!input.trim());

  const enter = () => push(...ARCA_GREETING.map((t) => fixed(t, 'greet')), ...(getAccount().member ? [fixed(ARCA_GREETING_MEMBER, 'greet')] : []));

  /** 해석 요청. 같은 회차·카드·방향·고민으로 다시 불러도 된다 (서버가 같은 글을 두 번 잇지 않는다) */
  const read = async (roundId: string, question?: string, confirm = false) => {
    setLoading('read');
    setFailed(null);
    setError(null);
    try {
      const r = await arcaRead(store, roundId, { ...(question ? { question } : {}), ...(confirm ? { confirm: true } : {}) });
      if (r.account) setAccount(r.account);
      setPay(null);
      const product = findLast(list.current, (m) => m.arca?.kind === 'reveal' && m.arca.roundId === roundId)?.arca?.product;
      if (r.status === 'reading') {
        push({ role: 'assistant', content: r.reply, arca: { kind: 'reading', roundId, product, charged: r.charged, benefit: r.benefit } });
        refresh();
      } else push({ role: 'assistant', content: r.reply, ...(r.status === 'safety' ? { safety: true } : {}), arca: { kind: 'reply', status: r.status, roundId } });
    } catch (e) {
      const x = errOf(e);
      if (x.code === 'payment_required' || x.code === 'insufficient_credits') setPay({ kind: 'read', roundId, price: x.data?.price ?? 0, credits: x.data?.credits ?? 0 });
      else if (x.code === 'login_required') void requestLogin(LOGIN_LINES.tarot);
      else if (x.code === 'daily_used') setError(x.message ?? null);
      else setFailed(roundId);
    } finally {
      setLoading(null);
    }
  };
  /** 후속 채팅: 저장된 리딩에 이어서 묻는다. 새 카드를 뽑지 않는다. 무료분이 없으면 비용을 확인한 뒤에만 보낸다 */
  const follow = async (content: string, opts: { pushed?: boolean; confirm?: boolean; requestId?: string; birthSubmitted?: boolean; meta?: Partial<NonNullable<StoredMsg['arca']>> } = {}) => {
    const roundId = findLast(list.current, (m) => m.arca?.kind === 'reading')?.arca?.roundId;
    if (!roundId) return;
    const history = list.current.filter((m) => !m.fixed).slice(-12).map(({ role, content: c }) => ({ role, content: c }));
    if (!opts.pushed) push({ role: 'user', content, at: Date.now(), arca: { kind: 'follow', roundId, ...opts.meta } });
    const all = list.current;
    const birth = findLast(all, (m) => !!m.arca?.birth)?.arca?.birth;
    const requestId = opts.requestId ?? crypto.randomUUID();
    setLoading('chat');
    setError(null);
    try {
      const r = await arcaChat(store, { roundId, requestId, content, history, ...(birth ? { birth } : {}), ...(opts.birthSubmitted ? { birthSubmitted: true } : {}), birthdayDeclined: all.some((m) => m.arca?.birthDeclined), astrologyUsed: all.some((m) => m.role === 'assistant' && !!m.arca?.zodiac), ...(opts.confirm ? { confirm: true } : {}) });
      if (r.account) setAccount(r.account);
      setPay(null);
      push({ role: 'assistant', content: r.reply, ...(r.status === 'safety' ? { safety: true } : {}), arca: { kind: 'follow', roundId, action: r.action, counted: r.counted, charged: r.charged, freeLeft: r.follow.freeLeft, ...(r.status !== 'reading' ? { status: r.status } : {}), ...(r.zodiac ? { zodiac: r.zodiac } : {}) } }, ...(r.action === 'end' ? [closing()] : []));
      refresh();
    } catch (e) {
      const x = errOf(e);
      if (x.code === 'payment_required' || x.code === 'insufficient_credits') setPay({ kind: 'chat', content, requestId, birthSubmitted: !!opts.birthSubmitted, price: x.data?.price ?? 1, credits: x.data?.credits ?? 0 });
      else if (x.code === 'login_required') void requestLogin(LOGIN_LINES.tarot);
      else {
        // 보내지 못했다 → 보낸 말을 입력창으로 되돌린다 (생일 입력·거절은 그대로 둔다)
        if (!opts.meta && list.current[list.current.length - 1]?.role === 'user') {
          save(list.current.slice(0, -1));
          setInput(content);
        }
        setError(x.message ?? '답을 받지 못했어요. 다시 보내 주세요.');
      }
    } finally {
      setLoading(null);
    }
  };
  const closing = () => fixed(['결과를 저장했어요.', '오늘의 연애운은 한국시간 자정에 다시 무료로 열려요.', ARCA_CLOSE_NOTE].join('\n'), 'close');
  const lastQuestion = () => findLast(list.current, (m) => m.role === 'user' && m.arca?.kind === 'question')?.content;

  const afterReveal = (round: ArcaRound) => {
    setPicking(null);
    const shown: ArcaCardView[] = round.cards;
    // 오늘의 연애운은 질문을 받지 않는다: 카드를 공개하면 바로 오늘의 관계 조언을 읽는다 (노션 유료 상품 BM 5절)
    const direct = round.question.length > 0 || round.product === 'daily';
    push({ role: 'assistant', content: round.lines.join('\n'), fixed: true, arca: { kind: 'reveal', roundId: round.id, product: round.product, cards: shown } }, ...(direct ? [] : [fixed(ARCA_ASK, 'ask', round.id)]));
    // 이미 접수한 질문이 있으면 다시 묻지 않고 바로 읽는다
    if (direct) void read(round.id);
  };

  /** 상품 선택 → 이용 조건 확인 → 회차 생성. 유료는 비용을 확인한 뒤에만 만든다 */
  const choose = async (product: TarotProduct, confirm = false, originId?: string) => {
    if (busy) return;
    // 아르카가 추가 리딩을 제안한 직후라면, 그 제안을 부른 내 말을 새 카드의 주제로 기존 고민에 잇는다
    const lastMsg = list.current[list.current.length - 1];
    const topic = lastMsg?.arca?.kind === 'follow' && lastMsg.arca.action === 'more_reading' ? findLast(list.current, (m) => m.role === 'user')?.content : undefined;
    setError(null);
    setLoading('round');
    try {
      const round = await arcaCreate(store, { id: crypto.randomUUID(), roomRef: session.id, product, ...(preReady ? { question: preParts } : topic && originId ? { question: [topic] } : {}), ...(originId ? { originId } : {}), ...(confirm ? { confirm: true } : {}) });
      setPay(null);
      setMore(false);
      setLoading(null);
      if (round.revealed) afterReveal(round);
      else setPicking(round);
    } catch (e) {
      setLoading(null);
      const x = errOf(e);
      if (x.code === 'payment_required' || x.code === 'insufficient_credits') setPay({ kind: 'create', product, originId, price: x.data?.price ?? 0, credits: x.data?.credits ?? 0 });
      else if (x.code === 'login_required') void requestLogin(LOGIN_LINES.tarot);
      else {
        setPay(null);
        setError(x.message ?? '카드를 준비하지 못했어요. 다시 시도해 주세요.');
        if (x.code === 'daily_used') refresh();
      }
    }
  };

  const deliver = async (typed: string) => {
    setInput('');
    setError(null);
    if (openRoundId) {
      push({ role: 'user', content: typed, at: Date.now(), arca: { kind: 'question', roundId: openRoundId } });
      return read(openRoundId, typed);
    }
    // 리딩이 끝난 방에서 보낸 말은 후속 채팅이다 (새 카드는 아르카의 제안이나 결과 아래 버튼으로 고른다)
    if (lastReading) return follow(typed);
    // 카드 없이 보낸 질문: 읽을 수 있는 연애 고민인지 먼저 확인하고, 통과하면 상품을 고른다
    const parts = [...preParts, typed];
    push({ role: 'user', content: typed, at: Date.now(), arca: { kind: 'question' } });
    setLoading('check');
    try {
      const r = await arcaCheck(store, parts);
      if (r.status === 'ok') save(list.current.map((m, i, all) => (i === all.length - 1 ? { ...m, arca: { ...m.arca!, checked: true } } : m)));
      else push({ role: 'assistant', content: r.reply, ...(r.status === 'safety' ? { safety: true } : {}), arca: { kind: 'reply', status: r.status } });
    } catch (e) {
      // 보내지 못했다 → 보낸 말을 입력창으로 되돌린다
      save(list.current.slice(0, -1));
      setInput(typed);
      const x = errOf(e);
      if (x.code === 'login_required') void requestLogin(LOGIN_LINES.tarot);
      else setError(x.message ?? '질문을 보내지 못했어요. 다시 시도해 주세요.');
    } finally {
      setLoading(null);
    }
  };
  const send = async () => {
    const typed = input.trim();
    if (!typed || busy || checking.current) return;
    // 비로그인: '보내기'에서 로그인을 청한다. 로그인에 성공해도 초안을 보내지 않고 그대로 둔다 (사용자가 다시 '보내기'를 누른다)
    if (!getAccount().member) {
      const ok = await requestLogin(LOGIN_LINES.tarot);
      if (ok && !getAccount().member) setError('이 환경에서는 로그인을 쓸 수 없어요.');
      return;
    }
    // 위험 신호가 있는 말은 시트로 막지 않는다. 그 밖에는 누구에게든 처음 보내는 말이면 상담 기억 시트를 한 번 연다
    if (!strongCrisis(typed)) {
      checking.current = true;
      const first = await claimMemorySheet(store).finally(() => (checking.current = false));
      if (first) return setMemorySheet(true);
    }
    await deliver(typed);
  };
  const chooseMemory = async (remember: boolean) => {
    await setMemory(store, remember).catch(() => {});
    setMemorySheet(false);
    const typed = input.trim();
    if (typed) await deliver(typed);
  };
  const finish = () => push(closing());

  // 넘겨받은 고민: 인사 뒤에 바로 첫 질문으로 접수한다. 로그인 전이면 입력창에 초안으로만 둔다
  const handed = useRef(false);
  useEffect(() => {
    if (handed.current || !starter || list.current.length > 0) return;
    handed.current = true;
    push(...ARCA_GREETING.map((t) => fixed(t, 'greet')));
    if (getAccount().member) void deliver(starter);
    else setInput(starter);
    // oxlint-disable-next-line react-hooks/exhaustive-deps -- 방이 열릴 때 한 번
  }, []);

  if (!entered) return starter ? null : <ArcaGate member={account.member} onEnter={enter} />;

  const price = (p: TarotProduct) => (state ? state.prices[p] : null);
  const sub = (p: TarotProduct): string =>
    p === 'daily' ? (state?.daily.used ? '오늘은 이미 봤어요 · 자정에 다시 열려요' : '1장 · 오늘 무료') : p === 'question' ? (state?.firstFree ? '1장 · 첫 1장 무료' : `1장 · ${price(p) ?? 2}크레딧`) : `${TAROT_SPEC[p].cards}장 · ${TAROT_POSITIONS[p].join(', ')} · ${price(p) ?? TAROT_PRICE[p]}크레딧`;
  const originId = lastReading?.arca?.roundId;

  return (
    <div className={`chat arca${picking ? ' tarot-dark' : ''}`}>
      <div className="chat-head">
        <Avatar c={character} size={44} />
        <div>
          <strong>{WHO}</strong>
          <span>{ARCA_SUBTITLE}</span>
        </div>
      </div>
      <div className="chat-list">
        {msgs.map((m, i) =>
          m.role === 'user' ? (
            <div key={i} className="chat-row me">
              <div className="chat-bubble me">{m.content}</div>
              {m.tarot && <TarotCardView card={m.tarot} />}
            </div>
          ) : (
            <div key={i} className="chat-row">
              <div className="chat-who">
                {WHO} <span className="ai-badge">{m.safety ? '안내' : 'AI'}</span>
              </div>
              {m.arca?.kind === 'reveal' && m.arca.cards && (
                <div className="arca-cards">
                  {m.arca.cards.map((c) => (
                    <figure key={c.id} className="tarot-card sm">
                      <img src={cardImage(c.id)} alt={`${c.name} 카드`} className={c.reversed ? 'reversed' : ''} />
                      <figcaption>
                        <strong>{c.name}</strong>
                        <span className={c.reversed ? 'rev' : ''}>{c.orientation}</span>
                      </figcaption>
                      {c.position && <em>{c.position}</em>}
                    </figure>
                  ))}
                </div>
              )}
              {m.content
                .split(/\n+/)
                .map((t) => t.trim())
                .filter(Boolean)
                .map((t, j) => (
                  <div key={j} className={`chat-bubble${m.safety ? ' safety' : ''}${j > 0 ? ' cont' : ''}`}>
                    {t}
                  </div>
                ))}
              {m.arca?.kind === 'reading' && (
                <p className="arca-foot">
                  재미로 보는 타로예요 · {m.arca.charged ? `${m.arca.charged}크레딧을 썼어요` : m.arca.benefit === 'daily_free' ? '오늘의 연애운 무료 1장을 썼어요' : m.arca.benefit === 'first_free' ? '자유 질문 첫 무료 1장을 썼어요' : '추가 차감 없이 열었어요'} · 결과를 저장했어요
                </p>
              )}
              {m.arca?.kind === 'follow' && m.arca.counted && (
                <p className="arca-foot">{m.arca.counted === 'explain' ? '이 결과의 설명 1회를 썼어요' : m.arca.counted === 'credit' ? `${m.arca.charged ?? 1}크레딧을 썼어요` : `무료 대화 ${m.arca.freeLeft ?? 0}턴 남았어요`}</p>
              )}
              {m.arca?.kind === 'follow' && i === msgs.length - 1 && !busy && m.arca.action === 'birthday' && (
                <div className="arca-chips">
                  <button onClick={() => setBirthOpen(true)}>{ARCA_BIRTH.open}</button>
                  <button onClick={() => void follow(ARCA_BIRTH.declined, { meta: { birthDeclined: true } })}>{ARCA_BIRTH.decline}</button>
                </div>
              )}
              {m.arca?.kind === 'follow' && i === msgs.length - 1 && !busy && m.arca.action === 'counsel' && (
                <div className="arca-chips">
                  <button onClick={() => setCounselOpen(true)}>{ARCA_COUNSEL.open}</button>
                </div>
              )}
              {m.arca?.kind === 'follow' && i === msgs.length - 1 && !busy && m.arca.action === 'compat' && (
                <div className="arca-chips">
                  <button onClick={() => setCompatDraft(findLast(msgs, (u) => u.role === 'user')?.content ?? ARCA_COMPAT.draft)}>{ARCA_COMPAT.open}</button>
                </div>
              )}
              {((m.arca?.kind === 'reply' && m.arca.status === 'out_of_scope') || (m.arca?.kind === 'follow' && m.arca.status === 'out_of_scope')) && i === msgs.length - 1 && (
                <div className="arca-chips">
                  {ARCA_SCOPE_EXAMPLES.map((t) => (
                    <button key={t} onClick={() => setInput(t)}>
                      {t}
                    </button>
                  ))}
                </div>
              )}
              {m.arca?.kind === 'close' && i === msgs.length - 1 && (
                <button className="btn-secondary arca-home" onClick={onHome}>
                  홈으로
                </button>
              )}
            </div>
          ),
        )}
        {/* 비로그인으로 들어와 아직 질문을 보내지 않았다: 예시를 누르면 입력창에 초안만 채운다 */}
        {guestEntry && !msgs.some((m) => m.role === 'user') && !input.trim() && (
          <div className="arca-chips">
            {(character.asks ?? []).map((a) => (
              <button key={a.label} onClick={() => setInput(a.text ?? a.label)}>
                {a.label}
              </button>
            ))}
          </div>
        )}
        {showChooser && (
          <div className="arca-products" role="group" aria-label="리딩 고르기">
            {(['daily', 'question', ...TAROT_THREE, 'five'] as const).map((p) => (
              <button key={p} disabled={p === 'daily' && !!state?.daily.used} onClick={() => void choose(p)}>
                <strong>{ARCA_PRODUCT_LABEL[p]}</strong>
                <span>{sub(p)}</span>
              </button>
            ))}
          </div>
        )}
        {account.member && afterReading && !busy && !safetyHold && (
          <div className="arca-next">
            <button className="btn-primary" onClick={() => void choose('question', false, originId)}>
              다른 카드 한 장 더 · {state?.firstFree ? '무료' : `${price('question') ?? 2}크레딧`}
            </button>
            {/* 1장 → 3장 확장: 첫 카드가 확장 배열의 첫 주제와 맞을 때만 제안한다 (노션 유료 상품 BM 5절) */}
            {lastReading?.arca?.product === 'question' && fitsExtend(lastQuestion() ?? '') && (
              <>
                <p className="hint">{ARCA_EXTEND_LINE}</p>
                <button className="btn-secondary" onClick={() => void choose('extend', false, originId)}>
                  {ARCA_PRODUCT_LABEL.extend} · {price('extend') ?? 4}크레딧
                </button>
              </>
            )}
            {more ? (
              <div className="arca-products">
                {(['daily', ...TAROT_THREE, 'five'] as const).map((p) => (
                  <button key={p} disabled={p === 'daily' && !!state?.daily.used} onClick={() => void choose(p, false, originId)}>
                    <strong>{ARCA_PRODUCT_LABEL[p]}</strong>
                    <span>{sub(p)}</span>
                  </button>
                ))}
              </div>
            ) : (
              <button className="btn-text" onClick={() => setMore(true)}>
                다른 리딩 보기
              </button>
            )}
            <button className="btn-text" onClick={() => setCounselOpen(true)}>
              {ARCA_COUNSEL.open}
            </button>
            <button className="btn-text" onClick={finish}>
              오늘은 여기까지
            </button>
          </div>
        )}
        {picking && <ArcaPick key={picking.id} round={picking} reveal={() => arcaReveal(store, picking.id)} onDone={afterReveal} />}
        {loading === 'read' && <CrystalBall />}
        {(loading === 'check' || loading === 'round' || loading === 'chat') && (
          <div className="chat-row">
            <div className="chat-who">
              {WHO} <span className="ai-badge">AI</span>
            </div>
            <div className="chat-bubble" aria-live="polite">
              …
            </div>
          </div>
        )}
        {needsRead && (
          <div className="arca-failed" role="status">
            <strong>{ARCA_FAILED}</strong>
            <span>{ARCA_FAILED_NOTE}</span>
            <button className="btn-secondary" onClick={() => void read(openRoundId!, lastQuestion())}>
              {ARCA_RETRY}
            </button>
          </div>
        )}
        {error && <p className="error">{error}</p>}
        <div ref={bottom} />
      </div>
      {showInput && (
        <div className="chat-input">
          <textarea
            rows={1}
            maxLength={TAROT_MAX_QUESTION}
            placeholder="연애 고민을 적어 주세요"
            value={input}
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
                e.preventDefault();
                void send();
              }
            }}
          />
          <button className="btn-primary" disabled={!input.trim() || busy} onClick={() => void send()}>
            보내기
          </button>
        </div>
      )}
      {pay && (
        <div className="sheet-backdrop" onClick={() => setPay(null)}>
          <div className="sheet login-sheet" role="dialog" aria-modal="true" aria-label="이용 조건 확인" onClick={(e) => e.stopPropagation()}>
            <p className="login-message">
              {pay.credits < pay.price
                ? `크레딧이 부족해요. 보유 ${pay.credits}크레딧 · 필요 ${pay.price}크레딧. 충전은 준비 중이에요.`
                : `${pay.kind === 'create' ? `${ARCA_PRODUCT_LABEL[pay.product]} (${TAROT_SPEC[pay.product].cards}장${TAROT_POSITIONS[pay.product][0] ? ` · ${TAROT_POSITIONS[pay.product].join(', ')}` : ''})` : pay.kind === 'chat' ? '무료 대화를 다 썼어요. 이어서 묻기' : '이번 리딩'} · ${pay.price}크레딧을 써요. 보유 ${pay.credits} → ${pay.credits - pay.price}크레딧`}
            </p>
            {pay.credits >= pay.price && (
              <button className="btn-primary" disabled={!!loading} onClick={() => void (pay.kind === 'create' ? choose(pay.product, true, pay.originId) : pay.kind === 'chat' ? follow(pay.content, { pushed: true, confirm: true, requestId: pay.requestId, birthSubmitted: pay.birthSubmitted }) : read(pay.roundId, lastQuestion(), true))}>
                {pay.kind === 'create' ? `${pay.price}크레딧으로 카드 뽑기` : pay.kind === 'chat' ? `${pay.price}크레딧으로 이어가기` : `${pay.price}크레딧으로 리딩 보기`}
              </button>
            )}
            <button className="btn-text" onClick={() => setPay(null)}>
              나중에
            </button>
          </div>
        </div>
      )}
      {birthOpen && (
        <BirthDateSheet
          value={{ ...defaultBirth('female'), year: 0, month: 0, day: 0 }}
          title={ARCA_BIRTH.title}
          hint={ARCA_BIRTH.hint}
          action={ARCA_BIRTH.action}
          cancel={ARCA_BIRTH.cancel}
          onClose={() => setBirthOpen(false)}
          onSave={(b) => {
            setBirthOpen(false);
            // 입력만으로 새 카드나 결제를 실행하지 않는다. 기존 카드와 별자리를 함께 읽는 답만 받는다 (미차감)
            void follow(`생일을 알려 드렸어요. (${b.year}년 ${b.month}월 ${b.day}일 · ${b.isLunar ? '음력' : '양력'})`, { birthSubmitted: true, meta: { birth: { year: b.year, month: b.month, day: b.day, isLunar: b.isLunar, isLeapMonth: b.isLeapMonth } } });
          }}
        />
      )}
      {counselOpen &&
        (() => {
          const r = findLast(msgs, (m) => m.arca?.kind === 'reading');
          const lines = (r?.content ?? '').split(/\n+/).filter(Boolean);
          const q = findLast(msgs, (m) => m.role === 'user' && m.arca?.kind === 'question')?.content ?? '';
          return (
            <ArcaCounselSheet
              question={q}
              summary={lines[lines.length - 1] ?? ''}
              full={lines.join(' ')}
              onClose={() => setCounselOpen(false)}
              onPick={(id, text) => {
                setCounselOpen(false);
                onCounsel(id, text);
              }}
            />
          );
        })()}
      {compatDraft !== null && (
        <div className="sheet-backdrop" onClick={() => setCompatDraft(null)}>
          <div className="sheet" role="dialog" aria-modal="true" aria-label={ARCA_COMPAT.open} onClick={(e) => e.stopPropagation()}>
            <div className="sheet-handle" />
            <h3>{ARCA_COMPAT.open}</h3>
            <textarea className="question" rows={3} maxLength={300} value={compatDraft} onChange={(e) => setCompatDraft(e.target.value)} aria-label="서화에게 보낼 말" />
            <div className="memory-actions">
              <button
                className="btn-primary"
                disabled={!compatDraft.trim()}
                onClick={() => {
                  const text = compatDraft.trim();
                  setCompatDraft(null);
                  onCompat(text);
                }}
              >
                {ARCA_COMPAT.send}
              </button>
              <button className="btn-text" onClick={() => setCompatDraft(null)}>
                취소
              </button>
            </div>
          </div>
        </div>
      )}
      {memorySheet && <MemorySheet onChoose={(r) => void chooseMemory(r)} onClose={() => setMemorySheet(false)} />}
    </div>
  );
}
