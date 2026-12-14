import { useEffect, useRef, useState } from 'react';
import { Avatar } from '../components/CharacterRow';
import { byId, type Character } from '../data/characters';
import { AI_NOTICE } from '../lib/ai/client';
import { strongCrisis } from '../lib/ai/chat';
import { getAccount, requestLogin, setAccount, useAccount, type Account } from '../lib/auth-client';
import { parseKakaoExport, type ParsedChat } from '../lib/kakao/parse';
import { addDays, buildReport } from '../lib/kakao/report';
import { GAP_HOURS, KAKAO_MAX_BYTES, KAKAO_TIER, MIN_REPLY_SAMPLES, MIN_STARTS, SILWOO_LINES, comparableOf, fmtMinutes, pct1, pctOf, statsOf, type SilwooStats } from '../lib/kakao/silwoo';
import { useSessionStore } from '../lib/sessions/context';
import { dateTitle, type Session, type SilwooMeta, type StoredMsg } from '../lib/sessions/store';

const WHO = '진실우 탐정';
/** 노션에 문장이 없어 앱이 정한 문구 (임시) → 기획 확인 목록 */
const T = {
  sub: '카톡 기록 감식',
  free: '첫 조사 1회 무료 (메시지 10,000개까지) · 이후 2·4·8크레딧',
  guide: '카톡 원본은 서버로 보내지 않아요. 이 기기에서 이름을 고객님·상대방으로 바꿔 집계하고, 집계한 숫자만 AI 해설에 써요. 지금은 카카오톡 내보내기 TXT 파일(20MB 이하)만 받아요.',
  group: '본인이 참여한 1:1 대화만 조사할 수 있어요. 두 사람의 대화 파일로 다시 골라 주세요.',
  empty: '읽을 수 있는 메시지를 찾지 못했어요. 카카오톡의 「대화 내보내기」로 받은 TXT 파일인지 확인해 주세요.',
  oversized: '고객님, 자료가 30,000개를 넘어요. 분석 기간을 줄여서 다시 산정해 볼까요?',
  failed: '조사를 마치지 못했어요. 무료분과 크레딧은 쓰지 않았어요.',
  scene: '대화 장면의 앞뒤 맥락 요약은 준비 중이에요. 지금은 끝난 대화의 마지막 메시지를 누가 보냈는지만 세어 보여 드려요.',
  seohwaDraft: '카톡 기록으로는 알 수 없는 인연의 흐름이 궁금해요.',
};
const RANGES = [
  ['all', '전체', 0],
  ['3m', '최근 3개월', 90],
  ['1m', '최근 1개월', 30],
] as const;
type RangeKey = (typeof RANGES)[number][0];
const SAMPLE: SilwooStats = { period: { from: '예시', to: '예시', days: 28 }, valid: 1840, excluded: { others: 0, deleted: 3, noTime: 0 }, messages: { me: 1010, them: 830 }, starts: { me: 14, them: 6 }, replies: { me: { n: 212, medianMin: 4 }, them: { n: 198, medianMin: 17 } }, questions: { me: 96, them: 41 }, lastMessage: { me: 5, them: 15 } };
const COUNSELORS = ['seonghyun', 'hub-f', 'hub-m', 'soeun'];

interface Quote {
  eligible: boolean;
  reason?: 'oversized' | 'insufficient';
  comparable: string[];
  tier: 'small' | 'normal' | 'deep' | 'oversized';
  label?: string;
  price?: number;
  benefit?: 'free_first' | 'credits';
  benefitApplied?: number;
  charge?: number;
  balanceBefore?: number;
  balanceAfter?: number;
}
interface ReportText {
  finding: string;
  evidence: string[];
  answer: string;
  insight: string;
  alternative: string;
  unknown: string;
  questions: string[];
}
interface CaseDto {
  id: string;
  tier: string;
  benefit: string;
  charged: number;
  stats: SilwooStats;
  question: string | null;
  report: ReportText;
}
type Feature = <R>(m: 'GET' | 'POST', p: string, b?: unknown) => Promise<R> | null;
const errOf = (e: unknown) => e as { code?: string | null; message?: string; data?: { price?: number; credits?: number } };
const fixed = (content: string, kind: SilwooMeta['kind'], extra: Partial<SilwooMeta> = {}): StoredMsg => ({ role: 'assistant', content, fixed: true, silwoo: { kind, ...extra } });

/**
 * 진실우 탐정의 방 (노션 최종기획안 진실우 0~3절).
 * 첫인사·예시 리포트 → 자료 선택(로그인) → 기기에서 파싱·집계 → 미리보기 → 견적과 조사 의뢰서 → 리포트 → 후속 채팅.
 * 카톡 원문은 이 화면의 메모리에만 있고 저장하거나 서버로 보내지 않는다. 대화 기록에는 집계값과 해설만 남는다.
 */
export default function SilwooPage({ character, session, starter, onCounsel, onSeohwa }: { character: Character; session: Session; starter?: string | null; onCounsel: (characterId: string, text: string) => void; onSeohwa: (text: string) => void }) {
  const store = useSessionStore();
  const account = useAccount();
  const feature = (store as { feature?: Feature }).feature?.bind(store);
  const [msgs, setMsgs] = useState<StoredMsg[]>(() =>
    session.messages.length ? session.messages : [fixed(SILWOO_LINES.greeting, 'greet'), ...(starter ? [{ role: 'user' as const, content: starter, silwoo: { kind: 'question' as const } }] : []), fixed('', 'sample')],
  );
  const list = useRef(msgs);
  const [input, setInput] = useState('');
  const [upload, setUpload] = useState(false);
  const [parsed, setParsed] = useState<ParsedChat | null>(null);
  const [me, setMe] = useState<string | null>(null);
  const [range, setRange] = useState<RangeKey>('all');
  const [busy, setBusy] = useState<'quote' | 'case' | 'chat' | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pay, setPay] = useState<{ price: number; credits: number; content: string } | null>(null);
  const [counsel, setCounsel] = useState<string | null>(null);
  const [others, setOthers] = useState(false);
  const [seohwa, setSeohwa] = useState<string | null>(null);
  const [parts, setParts] = useState<Parts>({ concern: '', options: [], picks: [], ask: '' });
  const composed = composeParts(parts);
  const bottom = useRef<HTMLDivElement | null>(null);

  const save = (next: StoredMsg[]) => {
    const firstCase = !list.current.some((m) => m.silwoo?.kind === 'report') && next.some((m) => m.silwoo?.kind === 'report');
    list.current = next;
    setMsgs(next);
    store.updateSession(session.id, { messages: next, ...(session.title === '새 상담' && firstCase ? { title: dateTitle(Date.now(), store.listSessions(character.id).filter((s) => s.id !== session.id).map((s) => s.title)).replace('상담', '조사') } : {}) });
  };
  const push = (...items: StoredMsg[]) => save([...list.current, ...items]);
  const patch = (i: number, meta: Partial<SilwooMeta>) => save(list.current.map((m, k) => (k === i && m.silwoo ? { ...m, silwoo: { ...m.silwoo, ...meta } } : m)));
  useEffect(() => {
    if (!session.messages.length) store.updateSession(session.id, { messages: list.current });
    // oxlint-disable-next-line react-hooks/exhaustive-deps -- 방을 처음 열 때 고정 인사와 예시를 저장한다
  }, []);
  useEffect(() => {
    bottom.current?.scrollIntoView?.({ block: 'end' });
  }, [msgs, busy, upload, parsed, me]);

  const question = msgs.find((m) => m.silwoo?.kind === 'question')?.content ?? null;
  const lastCase = [...msgs].reverse().find((m) => m.silwoo?.kind === 'report')?.silwoo;
  const declined = (offer: string) => msgs.some((m) => m.silwoo?.offer === offer && m.silwoo.offerDone);

  /** 자료 선택: 파일 선택기를 열기 전에 로그인을 확인한다. 취소·실패하면 자료를 받지 않고 예시 화면 그대로다 */
  const pickStart = async () => {
    setError(null);
    if (!(await requestLogin(SILWOO_LINES.login))) return;
    if (!getAccount().member) return setError('이 환경에서는 로그인을 쓸 수 없어요.');
    setParsed(null);
    setMe(null);
    setUpload(true);
  };
  const onFile = async (file: File | undefined) => {
    setError(null);
    if (!file) return;
    if (!/\.txt$/i.test(file.name) || file.size > KAKAO_MAX_BYTES) return setError('카카오톡 내보내기 TXT 파일(20MB 이하)만 받을 수 있어요. 기간을 줄여 다시 내보내 주세요.');
    const p = parseKakaoExport(await file.text(), { keepMedia: true });
    if (!p.messages.length || !p.participants.length) return setError(T.empty);
    if (p.participants.length !== 2) return setError(T.group);
    setParsed(p);
    setMe(null);
    setRange('all');
  };
  /** 기기에서 집계한다. 이름은 고객님·상대방으로만 다룬다 */
  const statsFor = (who: string, key: RangeKey): SilwooStats | null => {
    if (!parsed?.lastDate) return null;
    const them = parsed.participants.find((x) => x.name !== who)?.name;
    if (!them) return null;
    const days = RANGES.find((r) => r[0] === key)![2];
    const r = buildReport(parsed.messages, { me: who, them, gapHours: GAP_HOURS, ...(days ? { from: addDays(parsed.lastDate, -(days - 1)), to: parsed.lastDate } : {}) });
    return r ? statsOf(r) : null;
  };
  /** 미리보기와 견적. 비교할 지표가 없으면 무료 미리보기와 보완 안내만 한다 (의뢰·차감 없음) */
  const preview = async (who: string, key: RangeKey) => {
    setMe(who);
    setRange(key);
    setError(null);
    const stats = statsFor(who, key);
    if (!stats) return setError(T.empty);
    setBusy('quote');
    try {
      const r = await feature?.<{ quote: Quote }>('POST', '/v1/kakao/quote', { stats });
      if (!r) throw new Error('서버에 연결되지 않았어요.');
      const q = r.quote;
      const startTotal = stats.starts.me + stats.starts.them;
      const line = !q.eligible
        ? q.reason === 'oversized'
          ? T.oversized
          : `대화가 시작된 장면이 ${startTotal}번 보여요. ${Math.max(1, MIN_STARTS - startTotal)}번 더 확인되면 누가 먼저 연락했는지 비율로 볼 수 있어요.`
        : [SILWOO_LINES.found(stats.valid), q.tier === 'deep' && q.benefit === 'free_first' ? SILWOO_LINES.priceDeepFirst : q.charge === 0 ? SILWOO_LINES.priceFree : SILWOO_LINES.price(q.charge ?? 0)].join('\n');
      // 범위를 바꿔 다시 산정하면 앞의 의뢰서는 닫는다
      save([...list.current.filter((m) => m.silwoo?.kind !== 'quote'), fixed(line, 'quote', { stats, quote: q })]);
      setUpload(false);
    } catch (e) {
      const x = errOf(e);
      if (x.code === 'login_required') void requestLogin(SILWOO_LINES.login);
      else setError(x.message ?? '견적을 받지 못했어요. 다시 시도해 주세요.');
    } finally {
      setBusy(null);
    }
  };
  /** 조사 의뢰: 의뢰서의 금액을 보고 누른 것이 확정이다. 리포트가 저장될 때 한 번만 차감된다 */
  const order = async (i: number) => {
    const meta = list.current[i]?.silwoo;
    const stats = meta?.stats as SilwooStats | undefined;
    const q = meta?.quote as Quote | undefined;
    if (!stats || !q?.eligible || busy) return;
    setBusy('case');
    setError(null);
    try {
      const r = await feature?.<{ case: CaseDto; account?: Partial<Account> }>('POST', '/v1/kakao/cases', { id: crypto.randomUUID(), roomRef: session.id, stats, question, confirm: true, charge: q.charge });
      if (!r) throw new Error('서버에 연결되지 않았어요.');
      if (r.account) setAccount(r.account);
      const c = r.case;
      save([
        ...list.current.filter((m) => m.silwoo?.kind !== 'quote'),
        fixed(SILWOO_LINES.accepted, 'note'),
        fixed(SILWOO_LINES.done, 'report', { caseId: c.id, stats: c.stats, report: c.report, question: c.question, charged: c.charged, benefit: c.benefit, tier: c.tier }),
      ]);
      setParsed(null);
      setMe(null);
    } catch (e) {
      const x = errOf(e);
      // 그 사이 무료분을 썼거나 잔액이 달라졌다 → 다시 산정해 의뢰서를 새로 보여 준다
      if ((x.code === 'payment_required' || x.code === 'insufficient_credits') && me) void preview(me, range);
      else setError(x.code === 'report_failed' ? T.failed : (x.message ?? T.failed));
    } finally {
      setBusy(null);
    }
  };
  /** 후속 질문: 저장된 리포트의 집계값으로 답한다. 무료분이 없으면 1크레딧 사용을 먼저 확인한다 */
  const ask = async (content: string, confirm = false, pushed = false) => {
    if (!lastCase?.caseId || busy) return;
    const history = list.current.filter((m) => m.silwoo?.kind === 'ask' || m.silwoo?.kind === 'reply').map(({ role, content: c }) => ({ role, content: c }));
    if (!pushed) push({ role: 'user', content, at: Date.now(), silwoo: { kind: 'ask' } });
    setInput('');
    setBusy('chat');
    setError(null);
    try {
      const r = await feature?.<{ intent: string; offer: string; reply: string; counted: string | null; charged: number | null; clues?: { kind: 'record' | 'guess'; text: string }[]; topics?: string[]; account?: Partial<Account> }>('POST', `/v1/kakao/cases/${lastCase.caseId}/chat`, { content, history, confirm, seohwaShown: list.current.some((m) => m.silwoo?.offer === 'seohwa'), seohwaDeclined: declined('seohwa'), counselorDeclined: declined('counselor') });
      if (!r) throw new Error('서버에 연결되지 않았어요.');
      if (r.account) setAccount(r.account);
      setPay(null);
      push({ role: 'assistant', content: r.reply, ...(r.intent === 'safety' ? { safety: true } : {}), silwoo: { kind: 'reply', offer: r.offer, counted: r.intent === 'definition' ? 'definition' : r.counted, charged: r.charged ?? 0, ...(r.clues?.length ? { clues: r.clues } : {}), ...(r.topics?.length ? { topics: r.topics } : {}) } });
    } catch (e) {
      const x = errOf(e);
      if (x.code === 'payment_required' || x.code === 'insufficient_credits') setPay({ price: x.data?.price ?? 1, credits: x.data?.credits ?? 0, content });
      else {
        // 보내지 못했다 → 보낸 말을 입력창으로 되돌린다
        if (list.current[list.current.length - 1]?.silwoo?.kind === 'ask') save(list.current.slice(0, -1));
        setInput(content);
        if (x.code === 'login_required') void requestLogin(SILWOO_LINES.login);
        else setError(x.message ?? '답을 받지 못했어요. 다시 보내 주세요.');
      }
    } finally {
      setBusy(null);
    }
  };
  const send = () => {
    const typed = input.trim();
    if (!typed || busy) return;
    if (strongCrisis(typed) || lastCase) void ask(typed);
  };
  /**
   * 넘길 내용의 미리보기 (노션 진실우 3.2): 현재 고민 + 사용자가 고른 조사 요약 + 묻고 싶은 질문을 나눠 고친다.
   * 조사 요약은 고른 것만 보낸다. 서화에게는 기본으로 아무것도 고르지 않고, 상담사에게는 첫 소견만 골라 둔다.
   */
  const summaryOptions = (): string[] => {
    const r = lastCase?.report as ReportText | undefined;
    const st = lastCase?.stats as SilwooStats | undefined;
    if (!r || !st) return [];
    const cmp = comparableOf(st);
    return [
      `첫 소견: ${r.finding}`,
      `조사 기간 ${st.period.from} ~ ${st.period.to} (${st.period.days}일)`,
      `선톡 고객님 ${st.starts.me}번 · 상대방 ${st.starts.them}번`,
      ...(cmp.includes('reply') ? [`답장 시간 중앙값 고객님 ${fmtMinutes(st.replies.me.medianMin)} · 상대방 ${fmtMinutes(st.replies.them.medianMin)}`] : []),
    ];
  };
  const partsFor = (to: 'counsel' | 'seohwa'): Parts => {
    const lastAsk = [...list.current].reverse().find((m) => m.silwoo?.kind === 'ask')?.content;
    return { concern: (lastAsk ?? question ?? '').slice(0, 200), options: summaryOptions(), picks: to === 'counsel' ? [0] : [], ask: to === 'seohwa' ? T.seohwaDraft : '' };
  };
  const summaryOf = () => {
    setParts(partsFor('counsel'));
    return '';
  };
  const rec = byId(COUNSELORS[0]);

  return (
    <div className="chat silwoo">
      <div className="chat-head">
        <Avatar c={character} size={44} />
        <div>
          <strong>{WHO}</strong>
          <span>{T.sub}</span>
        </div>
      </div>
      <p className="hint center">{AI_NOTICE}</p>
      <div className="chat-list">
        {msgs.map((m, i) =>
          m.role === 'user' ? (
            <div key={i} className="chat-row me">
              {m.silwoo?.kind === 'question' && <span className="haein-tag">고객님의 질문</span>}
              <div className="chat-bubble me">{m.content}</div>
            </div>
          ) : (
            <div key={i} className="chat-row">
              <div className="chat-who">
                {WHO} <span className="ai-badge">{m.safety ? '안내' : 'AI'}</span>
              </div>
              {m.content
                .split(/\n+/)
                .filter((t) => t.trim())
                .map((t, j) => (
                  <div key={j} className={`chat-bubble${m.safety ? ' safety' : ''}${j > 0 ? ' cont' : ''}`}>
                    {t}
                  </div>
                ))}
              {m.silwoo?.kind === 'sample' && (
                <div className="silwoo-card">
                  <span className="haein-tag">예시 리포트 · 실제 고객님 자료가 아니에요</span>
                  <Numbers stats={SAMPLE} />
                  <p className="hint">{T.free}</p>
                  {i === msgs.length - 1 && !upload && (
                    <button className="btn-primary" onClick={() => void pickStart()}>
                      {question ? '내 카톡 분석하기' : '내 카톡 자료 선택'}
                    </button>
                  )}
                </div>
              )}
              {m.silwoo?.kind === 'quote' &&
                (() => {
                  const stats = m.silwoo.stats as SilwooStats;
                  const q = m.silwoo.quote as Quote;
                  const cmp = comparableOf(stats);
                  return (
                    <div className="silwoo-card">
                      <strong>{q.eligible ? '조사 의뢰서' : '자료 미리보기'}</strong>
                      <dl>
                        <dt>분석 대상</dt>
                        <dd>고객님 · 상대방 (이름은 가렸어요)</dd>
                        <dt>기간</dt>
                        <dd>
                          {stats.period.from} ~ {stats.period.to} ({stats.period.days}일)
                        </dd>
                        <dt>읽을 수 있는 메시지</dt>
                        <dd>{stats.valid.toLocaleString('ko-KR')}개</dd>
                        <dt>제외한 것</dt>
                        <dd>
                          삭제된 메시지 {stats.excluded.deleted}건 · 시각 불명 {stats.excluded.noTime}건
                        </dd>
                        {q.eligible && cmp.length === 1 ? (
                          // 비교 지표가 하나만 기준을 채웠다: 제공하는 것과 빼는 것을 나눠 보여 준다 (노션 2.1)
                          <>
                            <dt>이번 조사에 넣는 단서</dt>
                            <dd>{cmp[0] === 'starts' ? '선톡 비율' : '답장 시간 비교'} · 대화량 · 물음표 메시지</dd>
                            <dt>빼는 단서</dt>
                            <dd>{cmp[0] === 'starts' ? `답장 시간 비교 (답장 ${stats.replies.me.n}건·${stats.replies.them.n}건, 각 ${MIN_REPLY_SAMPLES}건 이상 필요)` : `선톡 비율 (대화 시작 ${stats.starts.me + stats.starts.them}회, 합계 ${MIN_STARTS}회 이상 필요)`}</dd>
                          </>
                        ) : (
                          <>
                        <dt>볼 수 있는 단서</dt>
                            <dd>
                              선톡 비율 {cmp.includes('starts') ? '가능' : `자료 부족(대화 시작 ${stats.starts.me + stats.starts.them}회)`} · 답장 시간 비교 {cmp.includes('reply') ? '가능' : `자료 부족(답장 ${stats.replies.me.n}·${stats.replies.them.n}회)`}
                            </dd>
                          </>
                        )}
                        {q.eligible && (
                          <>
                            <dt>조사 구간</dt>
                            <dd>
                              {q.label} · 상시가 {q.price}크레딧
                            </dd>
                            <dt>이번에 쓰는 크레딧</dt>
                            <dd>
                              {q.charge}크레딧{q.benefit === 'free_first' ? ` (첫 조사 무료 ${q.benefitApplied}크레딧 적용)` : ''} · 잔액 {q.balanceBefore} → {q.balanceAfter}
                            </dd>
                          </>
                        )}
                      </dl>
                      <p className="hint">원본은 보관하지 않아요. 같은 파일을 다시 고르면 무료로 다시 산정해요.</p>
                      {i === msgs.length - 1 && !busy && (
                        <div className="haein-result-actions">
                          {q.eligible &&
                            ((q.balanceAfter ?? 0) >= 0 ? (
                              <button className="btn-primary" onClick={() => void order(i)}>
                                {cmp.length === 1 ? '이대로 분석하기' : '조사 의뢰하기'}
                              </button>
                            ) : (
                              <p className="error">크레딧이 부족해요. 충전은 준비 중이에요.</p>
                            ))}
                          <button className="btn-secondary" onClick={() => (parsed ? setUpload(true) : void pickStart())}>
                            {q.eligible && cmp.length > 1 ? '조사 범위 변경하기' : '자료 더 추가하기'}
                          </button>
                        </div>
                      )}
                    </div>
                  );
                })()}
              {m.silwoo?.kind === 'report' && <Report meta={m.silwoo} last={m.silwoo === lastCase && !busy} onAsk={(t) => setInput(t)} onCounsel={() => (setOthers(false), setCounsel(summaryOf()))} onNew={() => void pickStart()} onClose={() => push(fixed('조사 결과는 보관함에 남겨 뒀어요. 대화방을 삭제하면 대화가 지워져요.', 'note'))} />}
              {/* 짚은 단서: 기록에 있는 것과 추측을 나눠 보인다 (노션 3.3.1) */}
              {m.silwoo?.kind === 'reply' && !!m.silwoo.clues?.length && (
                <div className="silwoo-card silwoo-clues" aria-label="짚은 단서">
                  <strong>짚은 단서</strong>
                  <ul>
                    {m.silwoo.clues.map((k) => (
                      <li key={k.text}>
                        <span className="haein-tag">{k.kind === 'record' ? '기록' : '추측'}</span> {k.text}
                      </li>
                    ))}
                  </ul>
                </div>
              )}
              {/* 다음 대화 주제: 누르면 입력창에 문구만 채운다 */}
              {m.silwoo?.kind === 'reply' && !!m.silwoo.topics?.length && i === msgs.length - 1 && !busy && (m.silwoo.offer ?? 'none') === 'none' && (
                <div className="arca-chips" aria-label="다음 대화 주제">
                  {m.silwoo.topics.map((t) => (
                    <button key={t} onClick={() => setInput(t)}>
                      {t}
                    </button>
                  ))}
                </div>
              )}
              {m.silwoo?.kind === 'reply' && m.silwoo.counted && <p className="arca-foot">{m.silwoo.counted === 'definition' ? '집계 기준 설명은 무료예요' : m.silwoo.counted === 'explain' ? '이 보고서의 설명 1회를 썼어요' : `${m.silwoo.charged ?? 1}크레딧을 썼어요`}</p>}
              {m.silwoo?.kind === 'reply' && m.silwoo.offer === 'seohwa' && !m.silwoo.offerDone && i === msgs.length - 1 && !busy && (
                <div className="arca-chips">
                  <button onClick={() => (setParts(partsFor('seohwa')), setSeohwa(''))}>서화에게 인연 물어보기</button>
                  <button
                    onClick={() => {
                      patch(i, { offerDone: true });
                      push(fixed(SILWOO_LINES.seohwaDeclined, 'note'));
                    }}
                  >
                    진실우와 기록 더 살펴보기
                  </button>
                  <button onClick={() => (setOthers(true), setCounsel(summaryOf()))}>다른 상담사 보기</button>
                </div>
              )}
              {m.silwoo?.kind === 'reply' && m.silwoo.offer === 'counselor' && !m.silwoo.offerDone && i === msgs.length - 1 && !busy && (
                <div className="arca-chips">
                  <button onClick={() => (setOthers(false), setCounsel(summaryOf()))}>이 결과로 상담하기</button>
                  <button onClick={() => patch(i, { offerDone: true })}>진실우와 계속하기</button>
                </div>
              )}
            </div>
          ),
        )}
        {upload && (
          <div className="silwoo-card">
            <p>{T.guide}</p>
            {!parsed ? (
              <label className="btn-primary silwoo-file">
                카톡 TXT 파일 선택
                <input type="file" accept=".txt,text/plain" hidden onChange={(e) => void onFile(e.target.files?.[0])} />
              </label>
            ) : !me ? (
              <>
                <p>
                  <strong>어느 쪽이 고객님인가요?</strong> 이름은 이 기기에서만 보여요.
                </p>
                <div className="arca-chips">
                  {parsed.participants.map((x) => (
                    <button key={x.name} disabled={!!busy} onClick={() => void preview(x.name, range)}>
                      {x.name} ({x.count.toLocaleString('ko-KR')}개)
                    </button>
                  ))}
                </div>
              </>
            ) : (
              <>
                <p>
                  <strong>조사 범위</strong> · 파일의 기간 {parsed.firstDate} ~ {parsed.lastDate}
                </p>
                <div className="arca-chips">
                  {RANGES.map(([k, label]) => (
                    <button key={k} disabled={!!busy} onClick={() => void preview(me, k)}>
                      {label}
                    </button>
                  ))}
                  <label>
                    다른 파일 선택
                    <input type="file" accept=".txt,text/plain" hidden onChange={(e) => void onFile(e.target.files?.[0])} />
                  </label>
                </div>
              </>
            )}
            <button className="btn-text" onClick={() => setUpload(false)}>
              나중에
            </button>
          </div>
        )}
        {busy && (
          <div className="chat-row">
            <div className="chat-who">
              {WHO} <span className="ai-badge">AI</span>
            </div>
            <div className="chat-bubble" aria-live="polite">
              {busy === 'case' ? '자료 확인 → 통계 집계 → 리포트 생성 중…' : '…'}
            </div>
          </div>
        )}
        {error && <p className="error">{error}</p>}
        <div ref={bottom} />
      </div>
      {account.member && lastCase && !busy && <p className="chat-turns">기록에 대한 질문 · {lastCase.charged && !msgs.some((m) => m.silwoo?.counted === 'explain' ) ? '이 보고서의 설명 1회 무료, 이후 ' : ''}1답변 1크레딧 (보유 {account.credits}크레딧)</p>}
      {lastCase && (
        <div className="chat-input">
          <textarea
            rows={1}
            maxLength={500}
            placeholder="탐정에게 질문하기"
            value={input}
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
                e.preventDefault();
                send();
              }
            }}
          />
          <button className="btn-primary" disabled={!input.trim() || !!busy} onClick={send}>
            보내기
          </button>
        </div>
      )}
      {pay && (
        <div className="sheet-backdrop" onClick={() => setPay(null)}>
          <div className="sheet login-sheet" role="dialog" aria-modal="true" aria-label="이용 조건 확인" onClick={(e) => e.stopPropagation()}>
            <p className="login-message">{pay.credits < pay.price ? `크레딧이 부족해요. 보유 ${pay.credits}크레딧 · 필요 ${pay.price}크레딧. 충전은 준비 중이에요.` : `기록에 대한 맞춤 답변은 ${pay.price}크레딧을 써요. 보유 ${pay.credits} → ${pay.credits - pay.price}크레딧`}</p>
            {pay.credits >= pay.price && (
              <button className="btn-primary" onClick={() => void ask(pay.content, true, true)}>
                {pay.price}크레딧으로 물어보기
              </button>
            )}
            <button
              className="btn-text"
              onClick={() => {
                // 취소: 보낸 말을 입력창으로 되돌린다
                if (list.current[list.current.length - 1]?.silwoo?.kind === 'ask') save(list.current.slice(0, -1));
                setInput(pay.content);
                setPay(null);
              }}
            >
              나중에
            </button>
          </div>
        </div>
      )}
      {counsel !== null && (
        <div className="sheet-backdrop" onClick={() => setCounsel(null)}>
          <div className="sheet" role="dialog" aria-modal="true" aria-label="이 결과로 상담하기" onClick={(e) => e.stopPropagation()}>
            <div className="sheet-handle" />
            <h3>이 결과로 상담하기</h3>
            <p className="hint">고른 요약과 고민만 보내요. 카톡 원문과 캡처는 전달하지 않아요.</p>
            <PartsEditor parts={parts} onChange={setParts} askLabel="상담사에게 묻고 싶은 말" />
            {rec && !others && (
              <div className="arca-rec">
                <Avatar c={rec} size={44} />
                <div>
                  <strong>{rec.name}</strong>
                  <span>{rec.roleLine}</span>
                </div>
              </div>
            )}
            <div className="memory-actions">
              {!others && (
                <button className="btn-primary" disabled={!composed} onClick={() => (onCounsel(COUNSELORS[0], composed), setCounsel(null))}>
                  성현과 이야기하기
                </button>
              )}
              {others ? (
                <div className="arca-chips">
                  {COUNSELORS.map((id) => (
                    <button key={id} disabled={!composed} onClick={() => (onCounsel(id, composed), setCounsel(null))}>
                      {byId(id)?.name}
                    </button>
                  ))}
                </div>
              ) : (
                <button className="btn-text" onClick={() => setOthers(true)}>
                  다른 캐릭터와 대화하기 ›
                </button>
              )}
              <button className="btn-text" onClick={() => setCounsel(null)}>
                진실우와 계속하기
              </button>
            </div>
          </div>
        </div>
      )}
      {seohwa !== null && (
        <div className="sheet-backdrop" onClick={() => setSeohwa(null)}>
          <div className="sheet" role="dialog" aria-modal="true" aria-label="서화에게 인연 물어보기" onClick={(e) => e.stopPropagation()}>
            <div className="sheet-handle" />
            <h3>서화에게 인연 물어보기</h3>
            <p className="hint">서화의 사주 풀이는 해석 서비스예요. 카톡 원문은 전달하지 않아요.</p>
            <PartsEditor parts={parts} onChange={setParts} askLabel="서화에게 묻고 싶은 말" />
            <div className="memory-actions">
              <button className="btn-primary" disabled={!composed} onClick={() => (onSeohwa(composed), setSeohwa(null))}>
                서화에게 보내기
              </button>
              <button className="btn-text" onClick={() => setSeohwa(null)}>
                취소
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

/** 근거 문장이 어느 지표의 숫자인지 (낱말로 가린다). 모르면 null → 누를 수 없는 글로 둔다 */
export const metricOf = (evidence: string): 'reply' | 'questions' | 'starts' | null =>
  /답장/.test(evidence) ? 'reply' : /물음표/.test(evidence) ? 'questions' : /선톡|대화 시작|먼저 (말|연락)|대화량/.test(evidence) ? 'starts' : null;

/** 넘길 내용의 세 부분. picks 는 options 에서 고른 것의 순번 */
export interface Parts {
  concern: string;
  options: string[];
  picks: number[];
  ask: string;
}
/** 보낼 글: 현재 고민 → 고른 조사 요약 → 묻고 싶은 말. 비어 있는 부분은 뺀다 */
export const composeParts = (p: Parts): string =>
  [p.concern.trim(), p.picks.length ? `카톡 조사 요약: ${[...p.picks].sort((a, b) => a - b).map((i) => p.options[i]).filter(Boolean).join(' / ')}` : '', p.ask.trim()].filter(Boolean).join('\n').slice(0, 500);

function PartsEditor({ parts, onChange, askLabel }: { parts: Parts; onChange: (p: Parts) => void; askLabel: string }) {
  return (
    <div className="silwoo-parts">
      <label>
        <span className="hint">현재 고민</span>
        <textarea className="question" rows={2} maxLength={200} value={parts.concern} onChange={(e) => onChange({ ...parts, concern: e.target.value })} aria-label="현재 고민" />
      </label>
      {parts.options.length > 0 && (
        <div>
          <p className="hint">함께 보낼 조사 요약 (고른 것만 보내요)</p>
          {parts.options.map((o, i) => (
            <label key={o} className="handoff-check">
              <input type="checkbox" checked={parts.picks.includes(i)} onChange={(e) => onChange({ ...parts, picks: e.target.checked ? [...parts.picks, i] : parts.picks.filter((x) => x !== i) })} />
              <span>{o}</span>
            </label>
          ))}
        </div>
      )}
      <label>
        <span className="hint">{askLabel}</span>
        <textarea className="question" rows={2} maxLength={200} value={parts.ask} onChange={(e) => onChange({ ...parts, ask: e.target.value })} aria-label={askLabel} />
      </label>
    </div>
  );
}

/** 선톡·대화량·답장 시간·물음표의 숫자 표 (리포트 ②③과 예시가 함께 쓴다). 표본이 부족하면 '자료 부족' */
function Numbers({ stats }: { stats: SilwooStats }) {
  const cmp = comparableOf(stats);
  const startTotal = stats.starts.me + stats.starts.them;
  const total = stats.messages.me + stats.messages.them;
  const bar = (a: number, b: number) => (
    <div className="axis-track">
      <div className="axis-fill-left" style={{ width: `${pctOf(a, a + b) ?? 50}%` }} />
    </div>
  );
  return (
    <div className="silwoo-numbers">
      <h4 data-metric="starts">누가 먼저 말을 걸었을까요?</h4>
      <p>
        고객님 {stats.starts.me}번 · 상대방 {stats.starts.them}번{cmp.includes('starts') ? ` (${pctOf(stats.starts.me, startTotal)}% · ${pctOf(stats.starts.them, startTotal)}%)` : ' · 비율은 자료 부족'}
      </p>
      {cmp.includes('starts') && bar(stats.starts.me, stats.starts.them)}
      <p className="hint">
        대화량: 고객님 {stats.messages.me.toLocaleString('ko-KR')}개({pctOf(stats.messages.me, total)}%) · 상대방 {stats.messages.them.toLocaleString('ko-KR')}개({pctOf(stats.messages.them, total)}%)
      </p>
      <details>
        <summary>어떻게 셌나요?</summary>
        <p className="hint">
          마지막 메시지 뒤 {GAP_HOURS}시간 넘게 조용하다가 온 첫 메시지를 새 대화의 시작으로 세요. 자정이 지났다는 이유로 새로 세지 않아요. 파일의 맨 처음 대화는 앞에 공백이 있었는지 알 수 없어 뺐어요. 유효한 시작이 합계 {MIN_STARTS}회 이상일 때만 비율을 보여요.
        </p>
      </details>
      <h4 data-metric="reply">답장은 얼마나 걸렸을까요?</h4>
      <p>
        고객님 {fmtMinutes(stats.replies.me.medianMin)} ({stats.replies.me.n}건) · 상대방 {fmtMinutes(stats.replies.them.medianMin)} ({stats.replies.them.n}건){cmp.includes('reply') ? '' : ' · 두 사람 비교는 자료 부족'}
      </p>
      <details>
        <summary>중앙값이 뭐예요?</summary>
        <p className="hint">
          답장 시간을 짧은 순으로 놓았을 때 가운데 값이에요. 한 사람이 연달아 보낸 말의 마지막부터 상대의 첫 답까지를 재고, {GAP_HOURS}시간 넘는 공백은 뺐어요. 사람마다 {MIN_REPLY_SAMPLES}건 이상일 때만 보여요.
        </p>
      </details>
      {stats.recent && (
        <>
          <h4>최근 7일과 그 전 7일</h4>
          {[stats.recent.prev, stats.recent.last].map((p, i) => (
            <p key={p.from}>
              {i === 0 ? '직전 7일' : '최근 7일'} ({p.from.slice(5)} ~ {p.to.slice(5)}):{' '}
              {stats.recent!.metrics.includes('starts') && `선톡 고객님 ${p.starts.me}번 · 상대방 ${p.starts.them}번`}
              {stats.recent!.metrics.length === 2 && ' / '}
              {stats.recent!.metrics.includes('reply') && `답장 고객님 ${fmtMinutes(p.replies.me.medianMin)}(${p.replies.me.n}건) · 상대방 ${fmtMinutes(p.replies.them.medianMin)}(${p.replies.them.n}건)`}
            </p>
          ))}
          <p className="hint">두 구간 모두 표본 기준을 채운 지표만 견줬어요. 숫자의 차이일 뿐, 마음이 변했다는 뜻은 아니에요.</p>
        </>
      )}
      <p className="hint" data-metric="questions">
        물음표가 들어간 메시지: 고객님 {stats.questions.me}건({pct1(stats.questions.me, stats.messages.me) ?? 0}%) · 상대방 {stats.questions.them}건({pct1(stats.questions.them, stats.messages.them) ?? 0}%) · 각자 보낸 메시지 중 비율이에요 (물음표 없는 질문은 빠질 수 있어요)
      </p>
    </div>
  );
}

/** 카톡 조사 보고서 (노션 2.2): ① 첫 소견 ② 선톡·대화량 ③ 답장 시간 ④ 누가 다시 이었을까요 ⑤ 눈여겨본 점 ⑥ 더 궁금한 것 */
function Report({ meta, last, onAsk, onCounsel, onNew, onClose }: { meta: SilwooMeta; last: boolean; onAsk: (t: string) => void; onCounsel: () => void; onNew: () => void; onClose: () => void }) {
  const stats = meta.stats as SilwooStats;
  const r = meta.report as ReportText;
  return (
    <div className="silwoo-card silwoo-report">
      <p className="hint">
        분석 기간 {stats.period.from} ~ {stats.period.to} · 유효 메시지 {stats.valid.toLocaleString('ko-KR')}개 · {KAKAO_TIER[meta.tier as 'small' | 'normal' | 'deep']?.label} · {meta.charged ? `${meta.charged}크레딧을 썼어요` : '첫 조사 무료'}
      </p>
      <details>
        <summary>집계 기준 보기</summary>
        <p className="hint">
          유효 메시지 {stats.valid.toLocaleString('ko-KR')}개 · 대화 시작 합계 {stats.starts.me + stats.starts.them}회(비율은 {MIN_STARTS}회 이상일 때) · 답장 표본 고객님 {stats.replies.me.n}건 · 상대방 {stats.replies.them.n}건(중앙값은 각 {MIN_REPLY_SAMPLES}건 이상일 때)
        </p>
        <p className="hint">
          뺀 것: 삭제된 메시지 {stats.excluded.deleted}건 · 시각을 알 수 없는 줄 {stats.excluded.noTime}건 · 다른 참여자 {stats.excluded.others}건. 입장·퇴장 같은 안내 줄도 세지 않아요.
        </p>
        <p className="hint">사진·이모티콘·파일은 메시지 한 건으로 대화량에 세고, 물음표는 글 메시지에서만 세요. {GAP_HOURS}시간 넘는 공백 뒤의 첫 메시지는 새 대화의 시작으로 세고 답장 표본에서는 빼요.</p>
      </details>
      <h4>진실우의 첫 소견</h4>
      {meta.question && r.answer && (
        <p>
          <em>고객님의 질문: {meta.question}</em>
          {r.answer}
        </p>
      )}
      <p>
        <strong>{r.finding}</strong>
      </p>
      <ul>
        {r.evidence.map((e) => {
          // 근거를 누르면 그 숫자가 있는 지표로 간다 (노션 2절 「근거를 누르면 해당 지표로 이동」)
          const metric = metricOf(e);
          return (
            <li key={e}>
              {metric ? (
                <button
                  className="btn-text silwoo-evidence"
                  onClick={(ev) => ev.currentTarget.closest('.silwoo-report')?.querySelector(`[data-metric="${metric}"]`)?.scrollIntoView({ behavior: 'smooth', block: 'center' })}
                >
                  {e} ›
                </button>
              ) : (
                e
              )}
            </li>
          );
        })}
      </ul>
      <Numbers stats={stats} />
      <h4>대화가 끝날 때, 누가 다시 이었을까요?</h4>
      <p>
        끝난 대화의 마지막 메시지: 고객님 {stats.lastMessage.me}번 · 상대방 {stats.lastMessage.them}번. 그 뒤 새 대화를 연 것은 고객님 {stats.starts.me}번 · 상대방 {stats.starts.them}번이에요.
      </p>
      <p className="hint">{T.scene}</p>
      <h4>진실우가 눈여겨본 점</h4>
      <p>{r.insight}</p>
      <p>
        <em>달리 볼 여지</em>
        {r.alternative}
      </p>
      <p>
        <em>이 자료로 확인할 수 없는 것</em>
        {r.unknown}
      </p>
      <h4>더 궁금한 게 있으세요?</h4>
      <div className="arca-chips">
        {r.questions.map((q) => (
          <button key={q} onClick={() => onAsk(q)}>
            {q}
          </button>
        ))}
      </div>
      {last && (
        <div className="haein-result-actions">
          <button className="btn-secondary" onClick={onCounsel}>
            이 결과로 상담하기
          </button>
          <button className="btn-text" onClick={onNew}>
            새 대화 분석하기
          </button>
          <button className="btn-text" onClick={onClose}>
            오늘은 여기까지
          </button>
        </div>
      )}
    </div>
  );
}
