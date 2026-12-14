import { useEffect, useRef, useState, type ReactNode } from 'react';
import type { HubCharacter, Screen } from '../App';
import { postApi } from '../lib/ai/client';
import { CARD_INFO, TALK_SPLIT, joinTalk, splitTalk, strongCrisis, type Card, type ChatMemo } from '../lib/ai/chat';
import MemorySheet from '../components/MemorySheet';
import { hasMemoryOf, rememberRoom } from '../lib/memory-client';
import { getSettings } from '../lib/settings-client';
import { requestLogin, setAccount, useAccount, type Account } from '../lib/auth-client';
import { LOGIN_ACTIONS, LOGIN_LINES, TURNS_LOGIN_LINE } from '../data/pricing';
import HandoffConfirmSheet from '../components/HandoffConfirmSheet';
import { HANDOFF_NOTE, handoffByTarget, handoffClosedLine } from '../data/handoff';
import { ADVICE, ADVICE_BUTTON, PRACTICE, PRACTICE_TRIAL, isPracticeCounselor, noteFromDraft, practiceHeader, practiceTitle, type NoteFields } from '../data/practice';
import NoteSheet from '../components/NoteSheet';
import { usePracticeUsage } from '../lib/practice-client';
import type { TalismanState, TalismanSuggestRes } from '../components/TalismanOffer';
import CompatCard, { withLabel, type CompatCardData } from '../components/CompatCard';
import { claimMemorySheet, setMemory } from '../lib/settings-client';
import { useSessionStore } from '../lib/sessions/context';
import { dateTitle, type Session, type TurnInfo } from '../lib/sessions/store';
import ChatSidebar from '../components/ChatSidebar';
import SwitchSheet, { COUNSELOR_IDS } from '../components/SwitchSheet';
import { PERSONAS, genderOfHub, pick } from '../lib/ai/personas';
import { CrystalBall, TarotCardView, TarotPick } from '../components/Tarot';
import type { TarotDraw } from '../lib/tarot';
import { normalizeQuestion } from '../lib/tarot-normalize';
import { nameOf, type Character } from '../data/characters';
import { Avatar } from '../components/CharacterRow';
import type { Evidence } from '../lib/ai/saju-chat';
import type { SajuInput } from '../lib/saju';
import { counselChips } from '../data/counsel-chips';

const OPEN_NOTE_KEY = 'yeonae.openNote';

interface Msg {
  role: 'user' | 'assistant';
  content: string;
  card?: Card;
  /** 예전 기록의 고정 안전 문구 표시용 */
  safety?: boolean;
  /** 타로: 이 질문에 서버가 뽑아 준 카드 (카드 그림·이름·방향은 이 값으로만 그린다) */
  tarot?: TarotDraw;
  /** 화면이 넣은 고정 대사 (모델의 답이 아님). 예: 서화의 오방기 의사 확인 */
  fixed?: boolean;
  /** 보낸 시각(ms) */
  at?: number;
  handoff?: string;
  handoffDone?: boolean;
  handoffClosed?: string;
  practiceOffer?: boolean;
  practiceDone?: boolean;
  virtual?: boolean;
  advice?: boolean;
  suggestion?: string;
  realReply?: boolean;
  situation?: boolean;
  /** 서화: 채팅 안에서 본 궁합 결과 */
  compat?: CompatCardData;
  /** 타로: 질문이 아니거나 범위 밖이라 카드를 쓰지 않은 회차 */
  voided?: boolean;
  /** 답을 받지 않기로 한 사용자 메시지 ("답장하지 마") */
  noReply?: boolean;
  /** 서화: 이 답에 쓰인 사주 근거 카드 (서버 계산값) */
  evidence?: Evidence[];
}

const EL_CLASS: Record<string, string> = { 목: 'el-wood', 화: 'el-fire', 토: 'el-earth', 금: 'el-metal', 수: 'el-water' };

type TarotStatus = 'reading' | 'need_question' | 'out_of_scope' | 'safety';
type DrawRes = { status: 'draw'; token: string; question: string } | { status: 'need_question' | 'safety'; question: string; reply: string };
type ReadRes = { status: TarotStatus; reply: string; card?: TarotDraw };
/** 지난 회차 기록 — 서버가 다시 정규화하고, 카드는 "지난 카드" 한 줄로만 쓴다 */
const tarotHistory = (list: Msg[]) => list.map(({ role, content, tarot }) => ({ role, content, ...(tarot ? { tarot: { index: tarot.index, reversed: tarot.reversed } } : {}) }));

const CARD_SCREEN: Record<Exclude<Card, 'none'>, Screen> = { kakao: 'kakao', compat: 'compat', fortune: 'saju', personality: 'personality' };

export default function ChatPage({
  hub,
  age,
  character,
  session,
  onSwitchSession,
  onRepick,
  go,
  profile,
  birth = null,
  onOpenSaju,
  autoSend = null,
  onEvidence,
  greetLines,
  afterGreeting,
  beforeFirstReply,
  topicChips,
  headMenu,
  afterLastReply,
  injectDraft,
  fixedReply,
  asyncReply,
  onCompatHandoff,
  onHandoffOut,
  onSwitchCounselor,
  appendMsgs,
}: {
  hub: HubCharacter;
  /** 사용자 나이 (프로토타입 임시 입력, 없으면 null) */
  age: number | null;
  character: Character;
  session: Session;
  onSwitchSession: (s: Session) => void;
  /** 첫 말을 보내기 전 '다시 고르기' — 상담사 네 명이 펼쳐진 홈으로 */
  onRepick?: () => void;
  go: (s: Screen) => void;
  profile: { type: string | null; dayPillar: string | null };
  /** 서화 전용: 내 출생 정보. 서버가 이 값으로 사주를 계산해 풀이 근거로 쓴다 */
  birth?: SajuInput | null;
  /** 서화 전용: 근거 카드에서 「사주 한눈에 보기」로 */
  onOpenSaju?: () => void;
  /** 대화가 비어 있을 때 한 번 자동으로 보낼 첫 질문 */
  autoSend?: string | null;
  /** 서화 전용: 가장 최근 답의 근거가 바뀌면 알려 준다 */
  onEvidence?: (e: Evidence[]) => void;
  /** 방 맨 위의 고정 인사를 이 문장들로 바꾼다 (서화: 첫인사와 고민 질문. 모델을 부르지 않는다) */
  greetLines?: string[];
  /** 고정 인사 바로 아래에 넣을 것 (서화: 오방기 제안의 나무통과 선택지). 첫 말을 보내기 전에만 보인다 */
  afterGreeting?: ReactNode;
  /** 캐릭터의 첫 답 바로 위에 넣을 것 (서화: 원국) */
  beforeFirstReply?: ReactNode;
  /** 입력창 위에 늘 보이는 추천 주제 — 누르면 입력창에 문구만 채운다 */
  topicChips?: string[];
  /** 프로필 줄의 ☰ 메뉴 항목 (서화: 생년월일 변경) */
  headMenu?: { label: string; onClick: () => void };
  /** 마지막 답 아래에 붙일 선택지. 사용자가 마지막으로 보낸 문장을 받는다 (서화: 궁합 상대 정보 입력) */
  afterLastReply?: (lastUserText: string) => ReactNode;
  /** 밖에서 입력창에 문구를 채울 때 (서화: 글자 풀이의 '서화에게 더 물어보기'). n 이 바뀔 때마다 한 번 채운다. 보내지는 않는다 */
  injectDraft?: { text: string; n: number };
  /** 보낸 문장에 모델 대신 고정 대사로 답할 때 그 대사를 돌려준다 (서화: 오방기를 뽑겠다는 말). 아니면 null */
  fixedReply?: (text: string) => string | null;
  /** 보낸 말이 상담 답변이 아니라 따로 세는 결과(서화: 오늘의 연애운·연애 성향)면 그 결과를 돌려준다. 해당 없으면 null */
  asyncReply?: (text: string) => Promise<{ reply: string; evidence?: Evidence[]; notice?: boolean }> | null;
  /** 궁합 결과의 '기훈과 우리 둘의 차이 풀어보기' */
  onCompatHandoff?: (data: CompatCardData) => void;
  /** 같은 고민 4회 제안에서 '보내기'를 눌렀을 때: 확인한 내용만 연결 캐릭터로 넘긴다 */
  onHandoffOut?: (target: string, text: string) => void;
  /** 상담사 변경: 고른 상담사의 새 방을 연다. text 가 있으면 확인한 내용을 첫 메시지로 보낸다 (노션 최종기획안 1.2) */
  onSwitchCounselor?: (characterId: string, text: string | null) => void;
  /** 밖에서 만든 말풍선을 대화에 붙인다 (서화: 궁합 결과). n 이 바뀔 때마다 한 번 */
  appendMsgs?: { items: { role: 'assistant'; content: string; compat?: CompatCardData }[]; n: number };
}) {
  const [headMenuOpen, setHeadMenuOpen] = useState(false);
  const [switching, setSwitching] = useState(false);
  const store = useSessionStore();
  const persona = PERSONAS[character.persona ?? (hub === '언니' ? 'hub-f' : 'hub-m')];
  const gender = genderOfHub(hub);
  const greet = pick(persona.greeting, gender);
  const guidePrompts = pick(persona.prompts, gender);
  // 서버가 돌려준 대화 메모(사용자가 말한 사실). 다음 요청에 그대로 돌려보내 맥락을 유지한다.
  // 세션에서 복원하고, 바뀔 때마다 세션에 저장한다 (원문 보관은 store 가 상한 관리).
  const [memo, setMemo] = useState<ChatMemo>(session.memo);
  const [msgs, setMsgs] = useState<Msg[]>(session.messages as Msg[]);
  const [sidebar, setSidebar] = useState(false);
  const [guide, setGuide] = useState(false);
  // 타로: 서버가 질문을 정규화하고 카드를 뽑아 토큰으로 돌려준다 → 5장 중 하나를 고르면 공개 → 해석 요청
  const [pendingTarot, setPendingTarot] = useState<{ token: string; question: string } | null>(null);
  // 타로: 해석 요청이 실패했을 때 같은 카드로 다시 요청하기 위한 토큰
  const [retryToken, setRetryToken] = useState<string | null>(null);
  const isTarot = persona.id === 'tarot';
  // 입력창 가이드: 캐릭터별 예시를 돌아가며 보여준다 (피드백 11/11)
  const placeholder = session.kind === 'practice' ? '그 사람에게 보낼 말을 적어 보세요' : msgs.filter((m) => m.role === 'user').length === 0 ? `예) ${guidePrompts[0]}` : '고민을 적어 주세요';
  // 보내기 전 초안은 상담별로 이 기기에 남긴다. 같은 상담을 다시 열면 입력창에 돌아온다 (9차 리뷰 04)
  const [input, setInputState] = useState(() => store.getDraft(session.id));
  const setInput = (v: string) => {
    setInputState(v);
    store.setDraft(session.id, v);
  };
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // 일반 상담사 4명: 첫 말을 보내기 전에 고민 칩 3개를 보여 준다. 누르면 입력창에 문구만 채운다 (전송은 사용자가 한다).
  // 이 상담사와 예전에 이야기한 적이 있으면 재방문용 일반 칩을 쓴다 (맥락 맞춤 칩은 상담 기억 기능이 들어온 뒤)
  const [chips] = useState(() => {
    const others = store.listSessions(character.id).filter((s) => s.id !== session.id);
    // 맥락 맞춤 칩: 상담 기억이 켜져 있고 이 상담사의 기록이 있을 때만. 박소영은 이전 연습 기록이 있을 때만 (노션 박소영 2.1)
    const record = getSettings().memory.on && (persona.id === 'soeun' ? others.some((s) => s.kind === 'practice' && s.messages.some((m) => m.role === 'user')) : hasMemoryOf(character.id));
    return counselChips(persona.id, others.some((s) => s.messages.some((m) => m.role === 'user')), record);
  });
  const noUserYet = msgs.filter((m) => m.role === 'user').length === 0;
  const endRef = useRef<HTMLDivElement>(null);
  // 방금 도착한 타로 해석 — 말풍선을 하나씩 순서대로 보여 준다 (6차 리뷰). 기록에서 다시 열 때는 한 번에 보인다
  const [stagedAt, setStagedAt] = useState<number | null>(null);
  const toEnd = () => endRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
  // 순차 말풍선 중 지금까지 화면에 보인 개수 — 도중에 새 메시지를 보내면 아직 안 뜬 뒷말은 버린다
  const stagedShown = useRef(0);
  const onStaged = (n: number) => {
    stagedShown.current = n;
    toEnd();
  };
  // 상담 캐릭터 ver.2: 이 상담의 참고 사례 상태 (예고함·들려줌). 서버가 갱신해 돌려준다
  const [episodes, setEpisodes] = useState(session.episodes ?? null);

  useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
  }, [msgs, loading, pendingTarot]);

  // 상담 기억 시트 (노션 최종기획안 1.9.1): 누구에게든 처음 '보내기'를 누를 때 전송 전에 한 번만 연다
  const [memorySheet, setMemorySheet] = useState(false);
  const checking = useRef(false);
  const deliver = async (typed: string) => {
    setInput(''); // 보내면 입력창을 비운다 (실패 시 되돌림)
    if (isTarot) return void tarotDraw(typed);
    await submit(typed, typed);
  };
  const send = async () => {
    const typed = input.trim();
    if (!typed || loading || checking.current) return;
    // 위험 신호가 있는 말은 시트로 막지 않고 바로 보낸다 (안전 대화가 동의 시트보다 먼저다)
    if (!strongCrisis(typed)) {
      checking.current = true;
      const first = await claimMemorySheet(store).finally(() => (checking.current = false));
      if (first) return setMemorySheet(true); // 고르기 전에는 글을 보내지 않는다
    }
    await deliver(typed);
  };
  /** 시트에서 고른 뒤: 같은 글로 전송 절차를 한 번만 진행한다. 설정 저장에 실패해도 글은 보낸다 (기억은 꺼진 채) */
  const chooseMemory = async (remember: boolean) => {
    await setMemory(store, remember).catch(() => {});
    setMemorySheet(false);
    const typed = input.trim();
    if (typed) await deliver(typed);
  };

  const persist = (all: Msg[], _typed: string, userTurnsBefore: number, nextMemo: ChatMemo = memo, nextEpisodes = episodes) =>
    store.updateSession(session.id, {
      messages: all,
      memo: nextMemo,
      ...(nextEpisodes ? { episodes: nextEpisodes } : {}),
      ...(session.title === '새 상담' && userTurnsBefore === 0 ? { title: dateTitle(Date.now(), store.listSessions(character.id).filter((s) => s.id !== session.id).map((s) => s.title)) } : {}),
    });

  /** 타로 [1] 질문 → 서버가 정규화·추첨 (카드는 아직 안 온다). 질문이 아니면 카드 없이 바로 답 */
  const tarotDraw = async (typed: string) => {
    setLoading(true);
    setError(null);
    setRetryToken(null);
    try {
      const r = await postApi<DrawRes>('/api/tarot', { action: 'draw', question: typed });
      if (r.status === 'draw') {
        setPendingTarot({ token: r.token, question: r.question });
        return;
      }
      const all: Msg[] = [...msgs, { role: 'user', content: r.question, voided: true }, { role: 'assistant', content: r.reply }];
      setMsgs(all);
      persist(all, r.question, msgs.filter((m) => m.role === 'user').length);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      setInput(typed);
    } finally {
      setLoading(false);
    }
  };

  /** 타로 [3] 카드 공개 뒤 해석 요청. 실패하면 카드는 그대로 두고 같은 토큰으로 다시 요청할 수 있다 */
  const tarotRead = async (token: string, base: Msg[]) => {
    setLoading(true);
    setError(null);
    setRetryToken(null);
    try {
      const r = await postApi<ReadRes>('/api/tarot', { action: 'read', token, history: tarotHistory(base.slice(0, -1)) });
      const mine = base[base.length - 1];
      // reading 이 아니면 이 회차의 카드는 무효 — 말풍선에서 카드를 지운다
      const user: Msg = r.status === 'reading' ? mine : { role: 'user', content: mine.content, voided: true };
      const all: Msg[] = [...base.slice(0, -1), user, { role: 'assistant', content: r.reply }];
      if (r.status === 'reading') setStagedAt(all.length - 1);
      setMsgs(all);
      persist(all, mine.content, base.filter((m) => m.role === 'user').length - 1);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      setRetryToken(token);
    } finally {
      setLoading(false);
    }
  };

  const tarotPicked = (card: TarotDraw) => {
    if (!pendingTarot) return;
    const base: Msg[] = [...msgs, { role: 'user', content: pendingTarot.question, tarot: card }];
    setMsgs(base);
    setPendingTarot(null);
    void tarotRead(pendingTarot.token, base);
  };

  const submit = async (typed: string, text: string) => {
    const userTurnsBefore = msgs.filter((m) => m.role === 'user').length;
    if (store.getDraft(session.id)) store.setDraft(session.id, '');
    // 순차 말풍선이 다 뜨기 전에 보냈으면, 화면에 보인 대사까지만 남긴다 (노션 IA 2026-11-27)
    let base = msgs;
    if (stagedAt !== null && msgs[stagedAt]?.role === 'assistant') {
      const parts = splitTalk(msgs[stagedAt].content);
      const seen = Math.max(1, stagedShown.current);
      if (parts.length > 1 && seen < parts.length) base = msgs.map((m, i) => (i === stagedAt ? { ...m, content: parts.slice(0, seen).join(`\n${TALK_SPLIT}\n`) } : m));
    }
    // 서버에 저장되는 상담: 직전 답을 어디까지 봤는지 알려 주면 서버가 같은 자리에서 자른다
    const seenParts = base !== msgs ? Math.max(1, stagedShown.current) : undefined;
    setStagedAt(null);
    const next: Msg[] = [...base, { role: 'user', content: text, at: Date.now() }];
    setMsgs(next);
    // 보낸 메시지는 답을 기다리지 않고 바로 저장한다. 답이 오기 전에 새로고침해도 문장이 남고, 한 번만 남는다 (9차 리뷰 19)
    const canned = fixedReply?.(text) ?? null;
    if (canned) {
      const all: Msg[] = [...next, { role: 'assistant', content: canned, fixed: true }];
      setMsgs(all);
      persist(all, typed, userTurnsBefore);
      return;
    }
    persist(next, typed, userTurnsBefore);
    await requestReply(next, typed, userTurnsBefore, seenParts);
  };

  const talismanReq = useRef<string | null>(null);
  // 궁합 결과의 부적 제안 상태를 그 결과(말풍선)에 저장한다. 상담 턴과 무관하다
  const talismanFor = (i: number) => ({
    // 자동 제안은 방금 만든 결과(대화의 마지막 말풍선)에서만, 같은 상담에서 거절한 적이 없을 때만 한다
    auto: i === msgs.length - 1 && !msgs.some((m) => m.compat?.talisman?.state === 'dismissed'),
    suggest: () => postApi<TalismanSuggestRes>('/api/talisman', { partnerLabel: msgs[i].compat?.label, messages: msgs.slice(0, i + 1).map(({ role, content }) => ({ role, content })) }),
    // 발급: 로그인 확인 → (유료면 비용 확인) → 서버가 뜻풀이를 만들고 저장하면서 무료분 또는 크레딧을 한 번 쓴다
    issue: async (input: { talismanId: string; wish: string; concern: string; confirm: boolean }) => {
      if (!(await requestLogin(LOGIN_LINES.talisman))) return { cancelled: true as const };
      const f = (store as { feature?: <T>(m: 'POST', p: string, b: unknown) => Promise<T> | null }).feature;
      talismanReq.current ??= crypto.randomUUID();
      try {
        const r = await f?.call(store, 'POST', '/v1/seohwa/talismans', { ...input, requestId: talismanReq.current, compatRef: msgs[i].compat?.id });
        if (!r) return { error: '서버에 연결되지 않았어요.' };
        const out = r as { talisman: { id: string; meaning: string; action: string; paid: number }; account: Partial<Account> };
        talismanReq.current = null;
        setAccount(out.account);
        return { issued: { id: out.talisman.id, meaning: out.talisman.meaning, action: out.talisman.action, paid: out.talisman.paid } };
      } catch (e) {
        const err = e as { code?: string; data?: { price?: number; credits?: number }; message?: string };
        if (err.code === 'payment_required' || err.code === 'insufficient_credits') return { pay: { price: err.data?.price ?? 0, credits: err.data?.credits ?? 0 } };
        return { error: err.message ?? '발급하지 못했어요. 다시 시도해 주세요.' };
      }
    },
    onContinue: () => setInput(input || '이 부적에 담은 마음을 어떻게 지켜 가면 좋을까?'),
    onChange: (next: TalismanState) =>
      setMsgs((cur) => {
        const all = cur.map((m, k) => (k === i && m.compat ? { ...m, compat: { ...m.compat, talisman: next } } : m));
        store.updateSession(session.id, { messages: all });
        return all;
      }),
  });

  // ── 대화 연습 (박소영·이성현, 노션 3.1)
  const practice = session.kind === 'practice';
  const usage = usePracticeUsage();
  const trial = usage?.left ?? null;
  const practiceLock = useRef(false);
  const [ctxForm, setCtxForm] = useState<{ type: 'real_reply' | 'situation'; text: string } | null>(null);
  const [practiceLimit, setPracticeLimit] = useState(false);
  const [practiceBusy, setPracticeBusy] = useState(false);
  const [note, setNote] = useState<{ text: string | null; confirmed: boolean; paid: boolean; fields: NoteFields | null }>({ text: session.note ?? null, confirmed: !!session.noteConfirmed, paid: !!session.notePaid, fields: session.noteFields ?? null });
  const account = useAccount();
  // 회원은 노트를 유료로 확정해야 연습이 열린다. 비로그인은 초안을 확인하면 체험한다
  const practiceReady = account.member ? note.paid : note.confirmed;
  // 대화 목록의 '대화 노트 수정'으로 들어온 방이면 노트 창을 연 채로 시작한다 (열람·취소는 무료)
  const [noteSheet, setNoteSheet] = useState(() => {
    try {
      if (sessionStorage.getItem(OPEN_NOTE_KEY) !== session.id) return false;
      sessionStorage.removeItem(OPEN_NOTE_KEY);
      return true;
    } catch {
      return false;
    }
  });
  const [notePay, setNotePay] = useState<{ price: number; credits: number } | null>(null);
  // 일반 상담 턴 (노션 일반 연애상담 BM 2.1~2.3): 잔여량은 서버 값의 사본이다. 다 쓰면 비로그인은 로그인 안내, 회원은 1크레딧 확인
  const [turns, setTurns] = useState<TurnInfo | null>(null);
  const [turnPay, setTurnPay] = useState<{ price: number; credits: number; advice?: boolean; free?: boolean } | null>(null);
  const confirmTurn = useRef(false);
  // 일반 상담(서버 저장 방)과 서화 자유 상담이 턴을 센다. 서화는 일반 상담과 따로 최초 5턴이다
  const seohwaCounted = persona.id === 'seohwa' && typeof (store as { feature?: unknown }).feature === 'function';
  const counted = (!!session.remote && !isTarot) || seohwaCounted;
  useEffect(() => {
    if (!counted) return;
    void (store as { feature?: <T>(m: 'GET', p: string) => Promise<T> | null }).feature?.<TurnInfo>('GET', `/v1/turns?character=${character.id}`)?.then(setTurns).catch(() => {});
    // oxlint-disable-next-line react-hooks/exhaustive-deps -- 방을 열 때와 로그인 상태가 바뀔 때
  }, [account.member, counted]);
  const [noteError, setNoteError] = useState<string | null>(null);
  type PracticeStore = {
    saveNote?: (id: string, note: NoteFields, confirm: boolean) => Promise<{ session: Session | undefined; charged: number; account: { credits: number } }>;
    practiceContext?: (id: string, type: 'real_reply' | 'situation', content: string) => Promise<Msg>;
    practiceAdvice?: (id: string, requestId: string, confirm?: boolean) => Promise<Msg>;
    startPractice?: (parentId: string, title: string) => Promise<Session>; practiceNote?: (id: string, action: 'confirm' | 'retry') => Promise<Session | undefined>; feature?: (m: 'POST', p: string, b?: unknown) => Promise<unknown> | null };
  const ps = store as PracticeStore;
  const closePracticeOffer = (i: number) => {
    const all = msgs.map((m, k) => (k === i ? { ...m, practiceDone: true } : m));
    setMsgs(all);
    store.updateSession(session.id, { messages: all });
  };
  /** '새 대화창에서 연습하기' — 새 연습방을 무료로 만들고 그 방으로 간다. 누르는 동안 다시 눌러도 한 방만 만든다 */
  const startPractice = async (i: number) => {
    // 연달아 눌러도 한 방만 만든다 (상태 갱신을 기다리지 않고 바로 잠근다)
    if (practiceLock.current || !ps.startPractice) return;
    practiceLock.current = true;
    setPracticeBusy(true);
    setError(null);
    try {
      const made = await ps.startPractice(session.id, dateTitle(Date.now(), store.listSessions(character.id).map((x) => x.title)).replace('상담', '연습'));
      closePracticeOffer(i);
      onSwitchSession?.(made);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      practiceLock.current = false;
      setPracticeBusy(false);
    }
  };
  /** 회원의 노트 확정·수정: 비용을 먼저 확인받고, 다시 눌렀을 때 저장과 차감을 함께 확정한다 */
  const saveNote = async (fields: NoteFields, confirm: boolean) => {
    if (practiceLock.current || !ps.saveNote) return;
    practiceLock.current = true;
    setPracticeBusy(true);
    setNoteError(null);
    try {
      const r = await ps.saveNote(session.id, fields, confirm);
      setAccount({ credits: r.account.credits });
      if (r.session) setNote({ text: r.session.note ?? null, confirmed: true, paid: !!r.session.notePaid, fields: r.session.noteFields ?? null });
      setNotePay(null);
      setNoteSheet(false);
      setPracticeLimit(false);
    } catch (e) {
      const err = e as { code?: string; data?: { price?: number; credits?: number }; message?: string };
      if (err.code === 'payment_required' || err.code === 'insufficient_credits') setNotePay({ price: err.data?.price ?? 0, credits: err.data?.credits ?? 0 });
      else setNoteError(err.message ?? '저장하지 못했어요. 다시 시도해 주세요.');
    } finally {
      practiceLock.current = false;
      setPracticeBusy(false);
    }
  };
  /** 실제 답장 반영 / 새 상황으로 연습: 확인한 문장만 이 방의 맥락에 넣는다 (무료) */
  const addContext = async () => {
    if (!ctxForm?.text.trim() || practiceLock.current || !ps.practiceContext) return;
    practiceLock.current = true;
    setPracticeBusy(true);
    setError(null);
    try {
      const m = await ps.practiceContext(session.id, ctxForm.type, ctxForm.text.trim());
      setMsgs((cur) => [...cur, m]);
      setCtxForm(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      practiceLock.current = false;
      setPracticeBusy(false);
    }
  };
  /** 담당 상담사에게 물어보기. 조언만 받고, 추천 문장은 사용자가 눌러야 입력창에 들어간다 */
  const adviceId = useRef<string | null>(null);
  const askAdvice = async (confirmAdvice = false) => {
    if (practiceLock.current || !ps.practiceAdvice) return;
    practiceLock.current = true;
    setPracticeBusy(true);
    setError(null);
    adviceId.current ??= crypto.randomUUID();
    try {
      const m = await ps.practiceAdvice(session.id, adviceId.current, confirmAdvice);
      adviceId.current = null;
      setTurnPay(null);
      setMsgs((cur) => (cur.some((x) => x.advice && x.content === m.content) ? cur : [...cur, m]));
    } catch (e) {
      const x = e as { code?: string; data?: { price?: number; credits?: number; source?: string } };
      if (x.code !== 'processing') adviceId.current = null;
      // 무료 조언이 없다: 일반 상담 1턴을 쓸지 먼저 확인받는다
      if (x.code === 'advice_turn') setTurnPay({ price: x.data?.price ?? 0, credits: x.data?.credits ?? 0, advice: true, free: x.data?.source !== 'credit' });
      else if (x.code === 'turns_pay') setTurnPay({ price: x.data?.price ?? 1, credits: x.data?.credits ?? 0, advice: true });
      else if (x.code === 'turns_login') void requestLogin(TURNS_LOGIN_LINE);
      else setError(e instanceof Error ? e.message : String(e));
    } finally {
      practiceLock.current = false;
      setPracticeBusy(false);
    }
  };
  const noteAction = async (action: 'confirm' | 'retry') => {
    if (practiceBusy || !ps.practiceNote) return;
    setPracticeBusy(true);
    setError(null);
    try {
      const s2 = await ps.practiceNote(session.id, action);
      if (s2) setNote((n) => ({ ...n, text: s2.note ?? null, confirmed: !!s2.noteConfirmed }));
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setPracticeBusy(false);
    }
  };

  // 특수기능 제안에 답한다 (노션 1.3.1). 턴을 쓰지 않는다
  const [handoffAt, setHandoffAt] = useState<number | null>(null);
  const answerHandoff = (i: number, action: 'decline' | 'accept') => {
    const pair = handoffByTarget(msgs[i]?.handoff);
    const all = msgs.map((m, k) => (k === i ? { ...m, handoffDone: true, ...(action === 'decline' && pair ? { handoffClosed: pair.targetName } : {}) } : m));
    setMsgs(all);
    store.updateSession(session.id, { messages: all });
    void (store as { feature?: (m: 'POST', p: string, b: unknown) => Promise<unknown> | null }).feature?.('POST', `/v1/rooms/${session.id}/handoff`, { action })?.catch(() => {});
  };

  /** 마지막 사용자 메시지에 대한 답을 받는다. 다시 받을 때도 사용자 메시지는 늘지 않는다 */
  const requestReply = async (next: Msg[], typed: string, userTurnsBefore: number, seenParts?: number) => {
    setLoading(true);
    setError(null);
    try {
      const special = asyncReply?.(next[next.length - 1].content) ?? null;
      if (special) {
        const s = await special;
        const all: Msg[] = [...next, { role: 'assistant', content: s.reply, ...(s.notice ? { fixed: true } : {}), ...(s.evidence?.length ? { evidence: s.evidence } : {}) }];
        if (s.evidence?.length) onEvidence?.(s.evidence);
        setMsgs(all);
        persist(all, typed, userTurnsBefore);
        return;
      }
      const shownCards = next.flatMap((m) => (m.card && m.card !== 'none' ? [m.card] : []));
      type ChatRes = { turns?: TurnInfo; reply: string; silent?: boolean; card: Card; memo: ChatMemo; safety: { category: string } | null; evidence?: Evidence[]; episodes?: NonNullable<Session['episodes']>; handoff?: string; handoffClosed?: string; practiceOffer?: boolean; virtual?: boolean };
      // 서버에 저장되는 상담은 방 ID 와 새 말만 보낸다. 대화·메모는 서버가 갖고 있다
      const confirmNow = confirmTurn.current;
      confirmTurn.current = false;
      const remote = store.remoteReply?.(session.id, {
        content: next[next.length - 1].content,
        ...(session.topic && userTurnsBefore === 0 ? { topic: session.topic } : {}),
        ...(seenParts ? { seenParts } : {}),
        context: { hub, userAge: age, profile },
        ...(confirmNow ? { confirm: true } : {}),
      });
      // 서화의 자유 상담은 서버가 턴을 세는 주소로 보낸다 (서버에 닿지 않는 미리보기에서는 예전 주소)
      const viaSeohwa = !remote && seohwaCounted ? (store as { feature?: <T>(m: 'POST', p: string, b: unknown) => Promise<T> | null }).feature : undefined;
      const chatBody = (extra: Record<string, unknown>) => (viaSeohwa?.call(store, 'POST', '/v1/seohwa/chat', { ...extra, ...(confirmNow ? { confirm: true } : {}) }) as Promise<ChatRes> | null | undefined) ?? postApi<ChatRes>('/api/chat', extra);
      const r = remote ? ((await remote) as ChatRes) : await chatBody({
        hub,
        userAge: age,
        character: persona.id,
        profile,
        memo,
        shownCards,
        ...(birth ? { birth } : {}),
        ...(episodes ? { episodes } : {}),
        ...(session.topic && userTurnsBefore === 0 ? { topic: session.topic } : {}),
        messages: next.map(({ role, content }) => ({ role, content })),
      });
      if (r.episodes) setEpisodes(r.episodes);
      if (r.turns) {
        setTurns(r.turns);
        setAccount({ credits: r.turns.credits });
      }
      // "답장하지 마" — 서버가 아무 말도 보내지 않는다. 사용자 메시지만 남긴다
      if (r.silent || !r.reply) {
        const quiet = next.map((m, i) => (i === next.length - 1 ? { ...m, noReply: true } : m));
        setMsgs(quiet);
        persist(quiet, typed, userTurnsBefore, r.memo ?? memo, r.episodes ?? episodes);
        return;
      }
      // 선택지를 누르지 않고 보냈으면 앞의 제안은 닫힌다. 새 제안이 붙으면 이 답 아래에 보인다
      // 연습 제안 칩도 같다: 누르지 않고 다음 말을 보냈으면 닫힌다
      const prior = next.map((m) => ((r.handoffClosed || r.handoff) && m.handoff && !m.handoffDone ? { ...m, handoffDone: true } : m.practiceOffer && !m.practiceDone ? { ...m, practiceDone: true } : m));
      const all: Msg[] = [...prior, { role: 'assistant', content: r.reply, card: r.card, ...(r.evidence?.length ? { evidence: r.evidence } : {}), ...(r.handoff ? { handoff: r.handoff } : {}), ...(r.handoffClosed ? { handoffClosed: r.handoffClosed } : {}), ...(r.practiceOffer ? { practiceOffer: true } : {}), ...(r.virtual ? { virtual: true } : {}) }];
      // 연속 말풍선([[톡]])은 하나씩 순서대로 띄운다. 위기 응답은 한 번에 보여 준다
      if (!r.safety && splitTalk(r.reply).length > 1) {
        stagedShown.current = 1;
        setStagedAt(all.length - 1);
      }
      if (r.memo) setMemo(r.memo);
      // 상담 기억: 서버에 저장되는 방은 서버가 만든다. 이 기기에만 있는 방은 평소 답변일 때 여기서 갱신을 요청한다
      if (!remote && !r.safety && r.memo) rememberRoom(store, session.id, character.id, r.memo, next.find((m) => m.role === 'user')?.at);
      if (r.evidence?.length) onEvidence?.(r.evidence);
      setMsgs(all);
      persist(all, typed, userTurnsBefore, r.memo ?? memo, r.episodes ?? episodes);
    } catch (e) {
      // 연습 체험 한도: 만들기 전에 막힌 요청이다. 보낸 말을 입력창으로 되돌리고 대화에는 남기지 않는다 (보류한 말을 자동으로 보내지 않는다)
      const code = (e as { code?: string }).code;
      confirmTurn.current = false;
      if (code === 'turns_login' || code === 'turns_pay') {
        // 턴 한도: 만들기 전에 막힌 요청이다. 보낸 말을 입력창으로 되돌린다. 로그인·결제 확인 뒤에도 자동으로 보내지 않는다
        const kept = next.slice(0, -1);
        setMsgs(kept);
        store.updateSession(session.id, { messages: kept });
        setInput(next[next.length - 1].content);
        if (code === 'turns_login') {
          setTurns((t) => (t ? { ...t, left: 0 } : t));
          // 서화: 첫 답변 뒤 두 번째 전송의 안내 문구와 버튼 (노션 서화 4절 「로그인 요청과 복귀 화면」)
          void (persona.id === 'seohwa' ? requestLogin(LOGIN_LINES.seohwaChat, LOGIN_ACTIONS.seohwaChat) : requestLogin(TURNS_LOGIN_LINE));
        } else {
          const d = (e as { data?: { price?: number; credits?: number } }).data;
          setTurnPay({ price: d?.price ?? 1, credits: d?.credits ?? 0 });
        }
        return;
      }
      if (code === 'login_required' || code === 'note_unpaid') {
        const kept = next.slice(0, -1);
        setMsgs(kept);
        store.updateSession(session.id, { messages: kept });
        setInput(next[next.length - 1].content);
        setPracticeLimit(true);
        // 로그인하면 같은 방·초안으로 돌아와 노트 확정을 따로 확인받는다. 자동으로 결제하거나 보류한 말을 보내지 않는다
        if (code === 'note_unpaid' || (await requestLogin(PRACTICE.login))) {
          setNotePay(null);
          setNoteSheet(true);
        }
        return;
      }
      // 보낸 메시지는 이미 저장돼 있다. 입력창으로 되돌리지 않고 '답변 다시 받기'로 이어 간다
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setLoading(false);
    }
  };
  // 답을 받지 못한 채 남은 사용자 메시지 (전송 직후 새로고침, 네트워크 오류)
  const lastMsg = msgs[msgs.length - 1];
  const awaiting = !isTarot && !loading && lastMsg?.role === 'user' && !lastMsg.noReply;

  // 「서화에게 내 사주 풀어보기」로 들어오면 첫 질문을 대신 보내 준다 (빈 대화에서 한 번만)
  const autoSent = useRef(false);
  useEffect(() => {
    if (!autoSend || autoSent.current || msgs.length > 0) return;
    autoSent.current = true;
    void (isTarot ? tarotDraw(autoSend) : submit(autoSend, autoSend));
    // oxlint-disable-next-line react-hooks/exhaustive-deps -- autoSend 가 들어온 순간에만 실행
  }, [autoSend]);

  useEffect(() => {
    if (!appendMsgs?.items.length) return;
    const all: Msg[] = [...msgs, ...appendMsgs.items.map((m) => ({ ...m, fixed: true }))];
    setMsgs(all);
    persist(all, '', msgs.filter((m) => m.role === 'user').length);
    // oxlint-disable-next-line react-hooks/exhaustive-deps -- n 이 바뀐 순간에만
  }, [appendMsgs?.n]);
  useEffect(() => {
    if (injectDraft?.text) setInput(injectDraft.text);
    // oxlint-disable-next-line react-hooks/exhaustive-deps -- n 이 바뀐 순간에만
  }, [injectDraft?.n]);

  const who = nameOf(character, hub);
  const canSwitch = !!onSwitchCounselor && !practice && (COUNSELOR_IDS as readonly string[]).includes(character.id);
  const firstReplyAt = msgs.findIndex((m) => m.role !== 'user' && !m.fixed);

  return (
    <div className={`chat${pendingTarot ? ' tarot-dark' : ''}`}>
      <div className="chat-head">
        <Avatar c={character} size={44} />
        <div>
          <strong>{who}</strong>
          <span>{session.title === '새 상담' ? character.tagline : session.title}</span>
        </div>
        {/* 첫 말을 보내기 전에는 상담사를 다시 고를 수 있다 (노션 최종기획안 4.2) */}
        {!practice && chips.length > 0 && noUserYet && onRepick && (
          <button className="btn-text repick" onClick={onRepick}>
            다시 고르기
          </button>
        )}
        {/* 상담 중에는 현재 방을 유지한 채 다른 상담사와 남은 횟수를 볼 수 있다 (노션 최종기획안 1.2) */}
        {canSwitch && !noUserYet && (
          <button className="btn-text repick" onClick={() => setSwitching(true)}>
            다른 관점도 듣기
          </button>
        )}
        {headMenu && (
          <span className="head-menu">
            <button className="icon-btn" aria-label="프로필 메뉴" aria-expanded={headMenuOpen} onClick={() => setHeadMenuOpen((o) => !o)}>
              ☰
            </button>
            {headMenuOpen && (
              <span className="drawer-menu" role="menu">
                <button
                  role="menuitem"
                  onClick={() => {
                    setHeadMenuOpen(false);
                    headMenu.onClick();
                  }}
                >
                  {headMenu.label}
                </button>
              </span>
            )}
          </span>
        )}
        <button className="icon-btn" onClick={() => setSidebar(true)} aria-label="더보기 · 대화방 목록">
          <span className="more-dots" aria-hidden>
            ⋯
          </span>
        </button>
      </div>
      {session.origin !== 'new' && msgs.length === 0 && (
        <p className="hint center">
          {session.origin === 'continue' ? '이전 상담의 요약을 가지고 시작해요.' : session.origin === 'partner' ? `${memo.partner || '그 사람'}에 대한 새 고민이에요.` : '다른 캐릭터에서 넘어온 상담이에요.'}
        </p>
      )}
      <p className="hint center">{birth ? 'AI가 내 사주 정보를 바탕으로 작성한 풀이예요.' : 'AI가 만든 의견이며 전문 상담을 대신하지 않아요.'}</p>
      {/* 보관 안내 — 회원·비로그인 같은 문구 (노션 최종기획안의 신규 회원 안내, 2026-12-13 결정). 고정 30일 문구는 쓰지 않는다 */}
      <p className="hint center">대화방을 삭제하면 대화가 지워져요. 보관함에 따로 저장한 결과는 보관함에서 삭제할 수 있어요.</p>
      <div className="chat-list">
        {practice ? (
          <div className="practice-head">
            <strong>{account.member ? practiceTitle(who, session.title, turns?.left ?? null) : practiceHeader(who, trial ?? PRACTICE_TRIAL)}</strong>
            {typeof usage?.advice === 'number' && <p className="hint">{ADVICE.free(usage.advice)}</p>}
            <p className="hint">{PRACTICE.notice}</p>
            <div className="practice-note">
              <span>{PRACTICE.noteTitle}</span>
              {note.text ? <p>{note.text}</p> : <p className="hint">초안을 만들지 못했어요. 다시 만들어 볼게요.</p>}
              {account.member && (
                <button className="btn-secondary" onClick={() => (setNotePay(null), setNoteError(null), setNoteSheet(true))}>
                  {note.paid ? '상대 노트 수정하기' : '상대 노트 설정하기'}
                </button>
              )}
              {!account.member &&
                !note.confirmed &&
                (note.text ? (
                  <>
                    <p className="hint">이 상담에서 내가 한 말로 만든 초안이에요. 서버에 임시로 저장했어요. 확인하면 연습을 시작해요.</p>
                    <button className="btn-secondary" disabled={practiceBusy} onClick={() => void noteAction('confirm')}>
                      이 초안으로 연습 시작
                    </button>
                  </>
                ) : (
                  <button className="btn-secondary" disabled={practiceBusy} onClick={() => void noteAction('retry')}>
                    초안 다시 만들기
                  </button>
                ))}
            </div>
          </div>
        ) : greetLines ? (
          greetLines.map((t) => <Bubble key={t} who={who} text={t} />)
        ) : (
          <Bubble who={who} text={greet} />
        )}
        {afterGreeting && noUserYet && afterGreeting}
        {msgs.map((m, i) =>
          m.role === 'user' ? (
            <div key={i} className="chat-row me">
              {/* 타로: 예전 기록에 남은 [카드: …] 표기는 화면에 보이지 않게 정규화해서 그린다 */}
              <div className="chat-bubble me">{isTarot ? normalizeQuestion(m.content).text || m.content : m.content}</div>
              {m.tarot && !m.voided && <TarotCardView card={m.tarot} />}
            </div>
          ) : (
            <div key={i}>
              {beforeFirstReply && i === firstReplyAt && beforeFirstReply}
              {m.compat ? <CompatCard data={m.compat} talisman={m.compat.id && persona.id === 'seohwa' ? talismanFor(i) : undefined} onAsk={() => setInput(`${withLabel(m.compat!.label)} 궁합에서 제일 조심할 점이 뭐야?`)} onHandoff={onCompatHandoff ? () => onCompatHandoff(m.compat!) : undefined} /> : m.situation ? (
                <p className="hint center practice-situation">새 상황 · {m.content}</p>
              ) : (
                <Bubble who={m.virtual ? '가상 상대' : m.realReply ? '실제 답장' : who} badge={m.realReply ? '내가 옮김' : undefined} text={m.content} safety={m.safety} staged={stagedAt === i} onStep={onStaged} />
              )}
              {m.advice && m.suggestion && (
                <div className="advice-suggestion">
                  <span>{ADVICE.suggestion}</span>
                  <p>{m.suggestion}</p>
                  <button className="btn-secondary" onClick={() => setInput(m.suggestion!)}>
                    {ADVICE.use}
                  </button>
                </div>
              )}
              {m.evidence && m.evidence.length > 0 && <EvidenceCards items={m.evidence} onOpenSaju={onOpenSaju} />}
              {m.practiceOffer && !m.practiceDone && (
                <div className="practice-offer">
                  <div className="chip-row">
                    <button disabled={practiceBusy} onClick={() => void startPractice(i)}>
                      {PRACTICE.chip}
                    </button>
                    <button
                      onClick={() => {
                        closePracticeOffer(i);
                        void ps.feature?.('POST', `/v1/rooms/${session.id}/practice/decline`)?.catch(() => {});
                      }}
                    >
                      {PRACTICE.stay}
                    </button>
                  </div>
                  <p className="hint">
                    {/* 비로그인: 초안 임시 저장과 체험 한도. 회원: 새 방은 무료, 노트 확정·변경 저장은 유료 (노션 최종기획안 3.1) */}
                    {account.member ? PRACTICE.memberNote : `${PRACTICE.anonNote} 남은 체험 ${trial ?? PRACTICE_TRIAL}턴.`}
                  </p>
                  {store.listSessions(character.id).some((x) => x.kind === 'practice') && <p className="hint">{PRACTICE.existing}</p>}
                </div>
              )}
              {m.handoff &&
                !m.handoffDone &&
                (() => {
                  const pair = handoffByTarget(m.handoff);
                  return pair ? (
                    <div className="handoff-offer">
                      <p className="hint center">{HANDOFF_NOTE}</p>
                      <Bubble who={who} text={pair.intro} />
                      <div className="handoff-choices">
                        <button className="handoff-main" onClick={() => setHandoffAt(i)}>
                          <strong>{pair.main}</strong>
                          <small>
                            {pair.targetName} · {pair.condition}
                          </small>
                        </button>
                        <button className="btn-text" onClick={() => answerHandoff(i, 'decline')}>
                          {pair.stay}
                        </button>
                      </div>
                    </div>
                  ) : null;
                })()}
              {m.handoffClosed && <p className="hint center handoff-closed">{handoffClosedLine(m.handoffClosed)}</p>}
              {m.card && m.card !== 'none' && (
                <div className="intro-card">
                  <div className="intro-who">{CARD_INFO[m.card].who} 소개</div>
                  <strong>{CARD_INFO[m.card].title}</strong>
                  <p>{CARD_INFO[m.card].desc}</p>
                  <button className="btn-secondary" onClick={() => go(CARD_SCREEN[m.card as Exclude<Card, 'none'>])}>
                    소개받기
                  </button>
                </div>
              )}
            </div>
          ),
        )}
        {pendingTarot && (
          <>
            <div className="chat-row me">
              <div className="chat-bubble me">{pendingTarot.question}</div>
            </div>
            <TarotPick
              key={pendingTarot.token}
              reveal={async () => (await postApi<{ card: TarotDraw }>('/api/tarot', { action: 'reveal', token: pendingTarot.token })).card}
              onPick={tarotPicked}
            />
          </>
        )}
        {afterLastReply && !loading && msgs.length > 0 && msgs[msgs.length - 1].role !== 'user' && afterLastReply([...msgs].reverse().find((m) => m.role === 'user')?.content ?? '')}
        {loading && (isTarot && msgs[msgs.length - 1]?.tarot ? <CrystalBall /> : <TypingBubble who={who} />)}
        {awaiting && (
          <div className="guide-row">
            <button className="btn-secondary" onClick={() => void requestReply(msgs, lastMsg.content, msgs.filter((m) => m.role === 'user').length - 1)}>
              답변 다시 받기
            </button>
          </div>
        )}
        {retryToken && !loading && (
          <div className="guide-row">
            <button className="btn-secondary" onClick={() => void tarotRead(retryToken, msgs)}>
              같은 카드로 다시 해석 받기
            </button>
          </div>
        )}
        <div ref={endRef} />
      </div>
      {error && <p className="error">{error}</p>}
      {!practice && chips.length > 0 && noUserYet && !loading && (
        <div className="chip-row" aria-label="이런 고민으로 시작해 보세요">
          {chips.map((t) => (
            <button key={t} onClick={() => setInput(t)}>
              {t}
            </button>
          ))}
        </div>
      )}
      {topicChips && !loading && (
        <div className="chip-row scroll" aria-label="추천 주제">
          {topicChips.map((t) => (
            <button key={t} onClick={() => setInput(t)}>
              {t}
            </button>
          ))}
        </div>
      )}
      {!practice && chips.length === 0 && !topicChips && noUserYet && !pendingTarot && (
        <div className="guide-row">
          <button className="btn-text" onClick={() => setGuide(true)}>
            이런 고민을 얘기해 보세요
          </button>
        </div>
      )}
      {guide && (
        <div className="sheet-backdrop" onClick={() => setGuide(false)}>
          <div className="sheet" onClick={(e) => e.stopPropagation()} role="dialog" aria-label="고민 예시">
            <div className="sheet-handle" />
            <h3>{who}에게 이렇게 말해 보세요</h3>
            <p className="hint">탭하면 입력창에 들어가요. 상황·상대·내가 걸리는 점을 함께 적으면 더 정확해져요.</p>
            {guidePrompts.map((t) => (
              <button
                key={t}
                className="sheet-row"
                onClick={() => {
                  setInput(t);
                  setGuide(false);
                }}
              >
                <strong>{t}</strong>
              </button>
            ))}
          </div>
        </div>
      )}
      {noteSheet && (
        <NoteSheet first={!note.paid} initial={note.fields ?? noteFromDraft(note.text)} busy={practiceBusy} pay={notePay} error={noteError} onSave={(f, confirm) => void saveNote(f, confirm)} onClose={() => setNoteSheet(false)} />
      )}
      {practice && practiceReady && isPracticeCounselor(persona.id) && (
        <div className="practice-tools">
          {ctxForm ? (
            <div className="practice-form">
              <span>{ctxForm.type === 'real_reply' ? '실제로 받은 답장을 그대로 옮겨 적어 주세요. 가상 대사와 구분해 이 방에만 반영해요.' : '같은 상대와 연습할 새 상황을 적어 주세요. 예: 약속을 잡은 뒤 / 답장이 하루 늦게 온 날'}</span>
              <textarea className="text-input" rows={2} maxLength={500} value={ctxForm.text} onChange={(e) => setCtxForm({ ...ctxForm, text: e.target.value })} />
              <div className="chip-row">
                <button disabled={!ctxForm.text.trim() || practiceBusy} onClick={() => void addContext()}>
                  반영하기
                </button>
                <button onClick={() => setCtxForm(null)}>취소</button>
              </div>
            </div>
          ) : (
            <div className="chip-row">
              <button disabled={practiceBusy || !msgs.some((m) => m.virtual)} onClick={() => void askAdvice()}>
                {ADVICE_BUTTON[persona.id]}
                <small> · {usage?.advice === 0 ? '1턴' : ADVICE.free(usage?.advice ?? 1)}</small>
              </button>
              <button onClick={() => setCtxForm({ type: 'real_reply', text: '' })}>실제 답장 반영</button>
              <button onClick={() => setCtxForm({ type: 'situation', text: '' })}>새 상황으로 연습</button>
              {session.parentId && store.getSession(session.parentId) && <button onClick={() => onSwitchSession(store.getSession(session.parentId!)!)}>연습 끝내고 상담방으로</button>}
            </div>
          )}
        </div>
      )}
      {practice && practiceLimit && (
        <div className="practice-limit">
          <p>{PRACTICE.limit}</p>
          <p className="hint">{account.member ? '상대 노트를 확정하면 이 방에서 연습을 이어갈 수 있어요.' : PRACTICE.login}</p>
        </div>
      )}
      {counted && turns && !loading && (
        <p className="chat-turns">
          {turns.left > 0 ? (
            `무료 ${turns.left}턴 남았어요`
          ) : turns.member ? (
            `무료 턴을 모두 썼어요 · 1턴 1크레딧 (보유 ${turns.credits}크레딧)`
          ) : (
            <>
              {TURNS_LOGIN_LINE}{' '}
              <button className="btn-text" onClick={() => void requestLogin(TURNS_LOGIN_LINE)}>
                로그인
              </button>
            </>
          )}
        </p>
      )}
      {turnPay && (
        <div className="sheet-backdrop" onClick={() => setTurnPay(null)}>
          <div className="sheet login-sheet" role="dialog" aria-modal="true" aria-label="이용 조건 확인" onClick={(e) => e.stopPropagation()}>
            <p className="login-message">
              {turnPay.advice && turnPay.free
                ? `무료 조언을 모두 썼어요. 이번 조언은 남은 상담 1턴을 써요.${turns?.left === 1 ? ` ${ADVICE.lastTurn}` : ''}`
                : turnPay.credits < turnPay.price
                  ? `크레딧이 부족해요. 보유 ${turnPay.credits}크레딧 · 필요 ${turnPay.price}크레딧. 충전은 준비 중이에요.`
                  : `${turnPay.advice ? '무료 조언과 무료 턴을 모두 썼어요.' : '무료 턴을 모두 썼어요.'} 1턴에 ${turnPay.price}크레딧을 써요. 보유 ${turnPay.credits} → ${turnPay.credits - turnPay.price}크레딧`}
            </p>
            {(turnPay.free || turnPay.credits >= turnPay.price) && (
              <button
                className="btn-primary"
                onClick={() => {
                  if (turnPay.advice) return void askAdvice(true);
                  setTurnPay(null);
                  confirmTurn.current = true;
                  void send();
                }}
              >
                {turnPay.advice && turnPay.free ? '1턴 쓰고 조언 받기' : `${turnPay.price}크레딧으로 이어가기`}
              </button>
            )}
            {/* 회원이 연습방에서 한도에 닿았을 때 (노션 박소영 3.2 · 최종기획안 1.8) */}
            {practice && account.member && !turnPay.advice && (
              <>
                <p className="hint">{PRACTICE.memberLimit}</p>
                <button className="btn-secondary" onClick={() => setTurnPay(null)}>
                  {PRACTICE.later}
                </button>
              </>
            )}
            {/* 모두 소진: 다음 지급량과 시점을 흐린 글씨로 안내한다 (노션 최종기획안 「일반 상담」 한도 안내의 예시 문구) */}
            {canSwitch && !turnPay.advice && account.member && <p className="hint">내일 무료 상담 3턴이 다시 제공돼요</p>}
            {/* 한도 도달: 무료분이 남은 다른 상담사, 내일 이어가기 (노션 일반 연애상담 BM 2.3) */}
            {canSwitch && !turnPay.advice && (
              <button
                className="btn-secondary"
                onClick={() => {
                  setTurnPay(null);
                  setSwitching(true);
                }}
              >
                무료분 남은 다른 상담사 보기
              </button>
            )}
            {canSwitch && !turnPay.advice && (
              <button className="btn-text" onClick={() => setTurnPay(null)}>
                내일 이어서 하기
              </button>
            )}
            <button className="btn-text" onClick={() => setTurnPay(null)}>
              나중에
            </button>
          </div>
        </div>
      )}
      {switching && onSwitchCounselor && (
        <SwitchSheet
          store={store}
          current={character}
          currentLeft={turns?.left ?? null}
          member={account.member}
          draft={msgs
            .filter((m) => m.role === 'user')
            .slice(-2)
            .map((m) => m.content)
            .join('\n')
            .slice(0, 500)}
          onClose={() => setSwitching(false)}
          onPick={(id, text) => {
            setSwitching(false);
            onSwitchCounselor(id, text);
          }}
        />
      )}
      <div className="chat-input">
        <textarea
          rows={1}
          maxLength={500}
          placeholder={placeholder}
          value={input}
          onChange={(e) => setInput(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
              e.preventDefault();
              void send();
            }
          }}
        />
        <button className="btn-primary" disabled={!input.trim() || loading || !!pendingTarot || (practice && !practiceReady && !(account.member && !note.paid))} onClick={send}>
          보내기
        </button>
      </div>
      {handoffAt !== null &&
        (() => {
          const pair = handoffByTarget(msgs[handoffAt]?.handoff);
          return pair ? (
            <HandoffConfirmSheet
              pair={pair}
              concern={memo.concern}
              facts={memo.facts.filter((f) => !f.startsWith('[')).slice(0, 4)}
              transcript={msgs.filter((m) => m.role === 'user').map((m) => m.content)}
              ask={pair.target === 'seohwa' ? '우리 인연의 흐름과 재회운이 궁금해요.' : ''}
              onCancel={() => setHandoffAt(null)}
              onSend={(text) => {
                answerHandoff(handoffAt, 'accept');
                setHandoffAt(null);
                onHandoffOut?.(pair.target, text);
              }}
            />
          ) : null;
        })()}
      {memorySheet && <MemorySheet onChoose={(r) => void chooseMemory(r)} onClose={() => setMemorySheet(false)} />}
      {sidebar && (
        <ChatSidebar
          c={character}
          name={who}
          current={session}
          onClose={() => setSidebar(false)}
          onExit={() => go('home')}
          onEditNote={!account.member ? undefined : (s) => {
            setSidebar(false);
            if (s.id === session.id) return void (setNotePay(null), setNoteError(null), setNoteSheet(true));
            try {
              sessionStorage.setItem(OPEN_NOTE_KEY, s.id);
            } catch {
              /* 저장이 막힌 환경: 방만 연다 */
            }
            onSwitchSession(s);
          }}
          onSwitch={(s) => {
            setSidebar(false);
            onSwitchSession(s);
          }}
        />
      )}
    </div>
  );
}

/** 서화: 풀이 근거 — 글자·숫자는 서버가 계산한 값만 그린다 */
function EvidenceCards({ items, onOpenSaju }: { items: Evidence[]; onOpenSaju?: () => void }) {
  return (
    <div className="evidence" role="note" aria-label="풀이 근거">
      <div className="evidence-head">
        <strong>풀이 근거</strong>
        {onOpenSaju && (
          <button className="btn-text" onClick={onOpenSaju}>
            사주 한눈에 보기
          </button>
        )}
      </div>
      <div className="evidence-list">
        {items.map((e) => (
          <div key={e.key} className="evidence-card">
            {e.glyph && <span className={`evidence-glyph ${EL_CLASS[e.glyph.element] ?? ''}`}>{e.glyph.hanja}</span>}
            <div className="evidence-body">
              <span className="evidence-title">{e.title}</span>
              <span className="evidence-text">{e.text}</span>
              {e.elements && (
                <div className="evidence-bars">
                  {Object.entries(e.elements).map(([el, n]) => (
                    <span key={el} className="evidence-bar">
                      <i className={EL_CLASS[el] ?? ''} style={{ height: `${Math.min(n, 5) * 6 + 2}px` }} />
                      <small>
                        {el}
                        {n}
                      </small>
                    </span>
                  ))}
                </div>
              )}
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

/** 답변 대기 표시 — "타자 치는 중..." 글자가 차례로 위아래로 움직인다 (6차 리뷰 2026-11-23). 움직임 줄이기 설정에서는 멈춘 글자만 */
const TYPING_TEXT = '타자 치는 중...';
function TypingWave() {
  return (
    <div className="chat-bubble typing" role="status" aria-label="타자 치는 중">
      <span className="wave-text" aria-hidden>
        {[...TYPING_TEXT].map((ch, i) => (
          <i key={i} className={ch === ' ' ? 'space' : undefined} style={ch === ' ' ? undefined : { animationDelay: `${[...TYPING_TEXT.slice(0, i)].filter((c) => c !== ' ').length * 0.07}s` }}>
            {ch === ' ' ? '\u00a0' : ch}
          </i>
        ))}
      </span>
    </div>
  );
}
function TypingBubble({ who }: { who: string }) {
  return (
    <div className="chat-row">
      <div className="chat-who">
        {who} <span className="ai-badge">AI</span>
      </div>
      <TypingWave />
    </div>
  );
}

const STAGE_GAP_MS = 950; // 말풍선 사이 간격 (첫 말풍선은 바로)
const TALK_GAP_MS = 650; // [[톡]] 연속 말풍선 간격 (노션 시안 기본값)
const reducedMotion = () => typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

/** 답변의 빈 줄은 말풍선 구분 (캐릭터별 답변 형식). staged 면 말풍선을 하나씩 순서대로 보여 준다 */
function Bubble({ who, text, safety, staged = false, onStep, badge }: { who: string; text: string; safety?: boolean; staged?: boolean; onStep?: (shown: number) => void; /** 'AI' 대신 붙일 표시 (실제 답장은 AI 가 쓴 말이 아니다) */ badge?: string }) {
  // [[톡]] 이 있으면 그 줄에서만 나눈다(줄바꿈·문장부호로는 나누지 않는다). 없으면 빈 줄 구분
  const talk = text.includes(TALK_SPLIT);
  const split = safety ? [talk ? joinTalk(text) : text] : talk ? splitTalk(text).slice(0, 6) : text.split(/\n\s*\n/).map((t) => t.trim()).filter(Boolean).slice(0, 6);
  const parts = split.length ? split : [text];
  const [shown, setShown] = useState(() => (staged && parts.length > 1 && !reducedMotion() ? 1 : parts.length));
  useEffect(() => {
    if (shown >= parts.length) return;
    const t = setTimeout(() => setShown((n) => n + 1), talk ? TALK_GAP_MS : STAGE_GAP_MS);
    return () => clearTimeout(t);
  }, [shown, parts.length, talk]);
  useEffect(() => {
    if (staged) onStep?.(shown);
    // oxlint-disable-next-line react-hooks/exhaustive-deps -- 말풍선이 하나 늘 때마다 아래로 스크롤
  }, [shown]);
  return (
    <div className="chat-row">
      <div className="chat-who">
        {who} <span className="ai-badge">{safety ? '안내' : (badge ?? 'AI')}</span>
      </div>
      {parts.slice(0, shown).map((t, i) => (
        <div key={i} className={`chat-bubble ${safety ? 'safety' : ''}${i > 0 ? ' cont' : ''}${staged ? ' appear' : ''}`}>
          {t}
        </div>
      ))}
      {shown < parts.length && <TypingWave />}
    </div>
  );
}
