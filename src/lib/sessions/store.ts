/**
 * 세션·저장된 분석 저장소 (화면설계서 v0.3 §7).
 *
 * 프로토타입은 localStorage(LocalSessionStore). 실서비스는 같은 SessionStore 인터페이스로
 * Supabase 등 서버 구현(chat_sessions / chat_messages / saved_analyses / partners, 암호화·30일 파기)으로 교체한다.
 *
 * 데이터 분리 원칙:
 *  - 사용자 공통 데이터(성향·사주 원국)는 App 상태/프로필에, 세션엔 넣지 않는다
 *  - 상대방(partner)은 별칭으로만 저장, 세션은 partnerId 로 연결
 *  - 저장된 분석은 캐릭터에 종속되지 않는 공통 자산 (sourceCharacter 는 라벨)
 *  - 다른 상대의 세션 원문은 절대 섞지 않는다 — 새 세션에 넘기는 건 memo·요약뿐
 */
import type { ChatMemo } from '../ai/chat';

export type SessionOrigin = 'new' | 'partner' | 'continue' | 'handoff';

export interface StoredMsg {
  role: 'user' | 'assistant';
  content: string;
  card?: string;
  safety?: boolean;
  /** "답장하지 마"처럼 답을 받지 않기로 한 사용자 메시지 (다시 열어도 '답변 다시 받기'를 띄우지 않는다) */
  noReply?: boolean;
  /** 화면이 넣은 고정 대사 (모델의 답이 아님) */
  fixed?: boolean;
  /** 대화 연습 제안이 붙은 답 (박소영·이성현). practiceDone 이면 칩을 닫았다 */
  practiceOffer?: boolean;
  practiceDone?: boolean;
  /** 연습방: 가상 상대의 답 */
  virtual?: boolean;
  /** 연습방: 담당 상담사의 조언과 추천 문장 */
  advice?: boolean;
  suggestion?: string;
  /** 연습방: 사용자가 옮겨 적은 실제 답장 / 새 상황 */
  realReply?: boolean;
  situation?: boolean;
  /** 특수기능 제안이 붙은 답 (노션 1.3.1): 대상(seohwa 등). handoffDone 이면 닫았거나 보낸 제안이다 */
  handoff?: string;
  handoffDone?: boolean;
  /** 선택지를 누르지 않고 다음 말을 보내 닫힌 제안의 캐릭터 이름 */
  handoffClosed?: string;
  /** 보낸 시각(ms) — 상담 기억을 켠 뒤에 시작한 상담인지 볼 때 쓴다 */
  at?: number;
  /** 서화: 채팅 안에서 본 궁합 결과 (components/CompatCard 의 CompatCardData) */
  compat?: unknown;
  tarot?: { index: number; name: string; reversed: boolean };
  /** 아르카: 이 말풍선의 역할과 회차 (pages/ArcaPage) */
  arca?: ArcaMeta;
  /** 이해인: 이 말풍선의 역할 (pages/HaeinPage) */
  haein?: HaeinMeta;
  /** 진실우: 이 말풍선의 역할 (pages/SilwooPage). 카톡 원문은 저장하지 않는다 — 집계값과 해설만 */
  silwoo?: SilwooMeta;
}
export interface SilwooMeta {
  kind: 'greet' | 'sample' | 'question' | 'guide' | 'preview' | 'quote' | 'note' | 'report' | 'ask' | 'reply';
  /** preview·quote·report: 기기에서 집계한 숫자 */
  stats?: unknown;
  quote?: unknown;
  /** report: 저장된 조사 */
  caseId?: string;
  report?: unknown;
  question?: string | null;
  charged?: number;
  benefit?: string;
  tier?: string;
  /** reply: 추천(seohwa·counselor)과 집계 */
  offer?: string;
  offerDone?: boolean;
  counted?: string | null;
  /** reply: 짚은 단서(기록·추측)와 다음 대화 주제 초안 (노션 진실우 3.3.1) */
  clues?: { kind: 'record' | 'guess'; text: string }[];
  topics?: string[];
}
export interface HaeinMeta {
  /** greet 첫인사 · test 검사 요청 · result 검사 결과 · ask 내가 보낸 고민 · reply 선생님 답 · pick 설문에서 고른 보기 · skip 설문 건너뛰기 · invite 편지 초대 · note 화면 안내 */
  kind: 'greet' | 'test' | 'result' | 'ask' | 'reply' | 'pick' | 'skip' | 'invite' | 'note' | 'compare';
  /** compare: 두 사람의 성향 비교 결과 (서버에도 저장된다) */
  compare?: { id: string; mode: string; items: { id: string; difference: string; example: string }[]; closing: string; charged: number };
  /** result: 16문항 응답 (문항 ID → 1~5) */
  answers?: Record<string, number>;
  saved?: boolean;
  /** ask: 함께 전달한 검사 문항·답 또는 결과 */
  selected?: string;
  /** reply: 내 마음 한 문장 · 건넬 말 한 문장, 한 장 설문의 보기, 설문 응답을 반영한 답인지 */
  myLine?: string;
  sayLine?: string;
  survey?: string[];
  surveyDone?: boolean;
  latest?: boolean;
  /** reply: 유료 성향 비교 결과의 설명 1회로 답했다 (상담 턴을 쓰지 않았다) */
  explained?: boolean;
  /** invite: 편지 본문과 평가 */
  letter?: string;
  rating?: 'up' | 'down';
}
export interface ArcaCardView {
  id: number;
  name: string;
  reversed: boolean;
  orientation: string;
  position: string;
  meaning: string;
}
export interface ArcaMeta {
  /** greet 고정 인사 · question 내가 보낸 고민 · reveal 카드 공개 · ask 고민을 묻는 고정 대사 · reading 해석 · reply 보완 요청·범위 밖·안전 안내 · close 마무리 안내 */
  kind: 'greet' | 'question' | 'reveal' | 'ask' | 'reading' | 'reply' | 'close' | 'follow';
  roundId?: string;
  product?: string;
  cards?: ArcaCardView[];
  /** question: 카드 없이 보낸 질문이 확인을 통과했다 */
  checked?: boolean;
  status?: 'need_question' | 'out_of_scope' | 'safety';
  charged?: number | null;
  benefit?: string;
  /** follow: 후속 답의 화면 동작(none·birthday·more_reading·counsel·compat·end)과 턴 집계(explain·free·credit) */
  action?: string;
  counted?: string | null;
  freeLeft?: number;
  /** 이 답이 별자리를 함께 읽었다 */
  zodiac?: string | null;
  /** 이 대화에서 직접 알려 준 생일 (다른 방의 생년월일은 쓰지 않는다) / 생일 입력을 거절했다 */
  birth?: { year: number; month: number; day: number; isLunar: boolean; isLeapMonth: boolean };
  birthDeclined?: boolean;
}

export interface Session {
  id: string;
  character: string; // characters.ts id
  title: string;
  origin: SessionOrigin;
  partnerId?: string;
  parentId?: string;
  memo: ChatMemo;
  messages: StoredMsg[];
  /** 상담 캐릭터 ver.2: 이 상담에서 예고했거나 들려준 참고 사례 (서버가 갱신해 돌려준 값을 그대로 보관) */
  episodes?: { teased: string[]; told: string[]; pending: string | null };
  /** 홈·프로필에서 고른 고민 문장 (입력창에 채워 준 원문). 고쳐 보내도 연결된 참고 사례를 찾는 데 쓴다 */
  topic?: string;
  pinned?: boolean;
  createdAt: number;
  updatedAt: number;
  /** 서버에 저장되는 상담 (sessions/remote.ts). 이 기기의 값은 화면용 사본이다 */
  remote?: boolean;
  /** 서버에 방을 아직 만들지 못했다 (오프라인 등). 다음 전송 때 다시 만든다 */
  remoteSync?: 'pending';
  /** 이 사본이 반영한 서버 쪽 마지막 변경 시각. 서버 값과 다르면 다시 받아 온다 */
  remoteUpdatedAt?: string;
  /** 연습방 (박소영·이성현의 대화 연습). note 는 이 방 전용 상대 노트 */
  kind?: 'practice';
  note?: string | null;
  noteConfirmed?: boolean;
  /** 회원이 저장한 노트 항목과 유료 확정 여부 */
  noteFields?: { alias: string; relation: string; goal: string; tone: string; recent: string } | null;
  notePaid?: boolean;
}

/** 서버 저장 방식으로 답을 받을 때 넘기는 값 */
export interface RemoteReplyArgs {
  content: string;
  topic?: string;
  /** 직전 답의 연속 말풍선 중 화면에 보인 개수 (다 뜨기 전에 보냈을 때만) */
  seenParts?: number;
  /** 성별·나이·말투. 토스 로그인 전까지만 화면이 보낸다 */
  context: Record<string, unknown>;
  /** 무료 턴을 다 써서 1크레딧 사용을 확인하고 보내는 요청 */
  confirm?: boolean;
}
/** 이 상담사 방에서 지금 쓸 수 있는 턴 (서버 값의 사본) */
export interface TurnInfo {
  member: boolean;
  left: number;
  dedicated?: number;
  daily?: number;
  shared?: number;
  canSwitch?: boolean;
  counselor?: string | null;
  credits: number;
}
/** /api/chat 응답과 같은 모양 */
export interface RemoteReply {
  reply: string;
  silent?: boolean;
  card: string;
  memo: ChatMemo | null;
  safety: { category: string } | null;
  episodes?: NonNullable<Session['episodes']>;
  handoff?: string;
  handoffClosed?: string;
  practiceOffer?: boolean;
  virtual?: boolean;
  trialLeft?: number;
  turns?: TurnInfo;
}

export interface Partner {
  id: string;
  alias: string; // 실명 대신 별칭
  note?: string; // 관계·만난 기간 등 사용자가 적은 것
  createdAt: number;
}

export type AnalysisType = 'trait' | 'match' | 'fortune' | 'saju' | 'kakao';

export interface SavedAnalysis {
  id: string;
  type: AnalysisType;
  sourceCharacter: string; // 생성한 캐릭터 id
  partnerId?: string;
  title: string; // 예: 궁합 결과 — 지훈
  summary: string; // 다른 세션에 주입되는 한두 줄 (원문 아님)
  data?: unknown; // 화면 재표시용 (선택)
  createdAt: number;
}

export interface SessionStore {
  listSessions(character?: string): Session[];
  getSession(id: string): Session | undefined;
  createSession(input: Omit<Session, 'id' | 'createdAt' | 'updatedAt' | 'messages'> & { messages?: StoredMsg[] }): Session;
  updateSession(id: string, patch: Partial<Pick<Session, 'title' | 'memo' | 'messages' | 'pinned' | 'episodes'>>): Session | undefined;
  deleteSession(id: string): void;

  /** 보내기 전 초안 — 상담별로 보관하고, 그 메시지가 저장되면 비운다 (9차 리뷰 04) */
  getDraft(sessionId: string): string;
  setDraft(sessionId: string, text: string): void;

  listPartners(): Partner[];
  upsertPartner(alias: string, note?: string): Partner;

  listAnalyses(filter?: { partnerId?: string; type?: AnalysisType }): SavedAnalysis[];
  saveAnalysis(input: Omit<SavedAnalysis, 'id' | 'createdAt'>): SavedAnalysis;
  deleteAnalysis(id: string): void;

  clearAll(): void;
  subscribe(fn: () => void): () => void;

  /** 서버에 저장되는 상담이면 서버 저장 방식으로 답을 받는다. 이 기기에만 있는 상담이면 null (기존 /api/chat 사용) */
  remoteReply?(sessionId: string, args: RemoteReplyArgs): Promise<RemoteReply> | null;
}

export const ANALYSIS_LABEL: Record<AnalysisType, string> = {
  trait: '연애 성향',
  match: '궁합 결과',
  fortune: '연애운',
  saju: '사주 원국',
  kakao: '카톡 분석',
};

const KEY = 'yeonae.sessions.v1';
const MAX_MESSAGES = 60; // 세션당 보관 원문 상한 (실서비스는 30일 파기)

interface Blob {
  /** 상담 id → 보내기 전 초안 */
  drafts: Record<string, string>;
  sessions: Session[];
  partners: Partner[];
  analyses: SavedAnalysis[];
}

export const uid = () => (typeof globalThis.crypto?.randomUUID === 'function' ? crypto.randomUUID() : `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`);

export type StorageLike = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;

export class LocalSessionStore implements SessionStore {
  protected blob: Blob;
  protected subs = new Set<() => void>();
  protected storage: StorageLike | null;
  constructor(storage: StorageLike | null = typeof localStorage === 'undefined' ? null : localStorage) {
    this.storage = storage;
    this.blob = this.read();
  }
  private read(): Blob {
    try {
      const v = JSON.parse(this.storage?.getItem(KEY) ?? 'null');
      if (v && Array.isArray(v.sessions)) return { sessions: v.sessions, partners: v.partners ?? [], analyses: v.analyses ?? [], drafts: v.drafts && typeof v.drafts === 'object' ? v.drafts : {} };
    } catch {
      /* ignore */
    }
    return { sessions: [], partners: [], analyses: [], drafts: {} };
  }
  protected write(notify = true) {
    try {
      this.storage?.setItem(KEY, JSON.stringify(this.blob));
    } catch {
      /* 용량 초과 등은 무시 — 메모리 상태는 유지 */
    }
    if (notify) this.subs.forEach((f) => f());
  }

  listSessions(character?: string) {
    return this.blob.sessions
      .filter((s) => !character || s.character === character)
      .sort((a, b) => Number(!!b.pinned) - Number(!!a.pinned) || b.updatedAt - a.updatedAt);
  }
  getSession(id: string) {
    return this.blob.sessions.find((s) => s.id === id);
  }
  createSession(input: Omit<Session, 'id' | 'createdAt' | 'updatedAt' | 'messages'> & { messages?: StoredMsg[] }) {
    const now = Date.now();
    const s: Session = { ...input, messages: input.messages ?? [], id: uid(), createdAt: now, updatedAt: now };
    this.blob.sessions.push(s);
    this.write();
    return s;
  }
  updateSession(id: string, patch: Partial<Pick<Session, 'title' | 'memo' | 'messages' | 'pinned' | 'episodes'>>) {
    const s = this.getSession(id);
    if (!s) return undefined;
    Object.assign(s, patch, { updatedAt: Date.now() });
    if (s.messages.length > MAX_MESSAGES) s.messages = s.messages.slice(-MAX_MESSAGES);
    this.write();
    return s;
  }
  deleteSession(id: string) {
    this.blob.sessions = this.blob.sessions.filter((s) => s.id !== id);
    delete this.blob.drafts[id];
    this.write();
  }

  getDraft(sessionId: string) {
    return this.blob.drafts[sessionId] ?? '';
  }
  /** 글자를 칠 때마다 불리므로 화면을 다시 그리게 하지 않는다. 없는 상담의 초안은 받지 않는다 */
  setDraft(sessionId: string, text: string) {
    const t = text.slice(0, 500);
    if ((this.blob.drafts[sessionId] ?? '') === t) return;
    if (t.trim() && this.getSession(sessionId)) this.blob.drafts[sessionId] = t;
    else delete this.blob.drafts[sessionId];
    this.write(false);
  }

  listPartners() {
    return [...this.blob.partners].sort((a, b) => b.createdAt - a.createdAt);
  }
  upsertPartner(alias: string, note?: string) {
    const a = alias.trim().slice(0, 20);
    let p = this.blob.partners.find((x) => x.alias === a);
    if (!p) {
      p = { id: uid(), alias: a, note, createdAt: Date.now() };
      this.blob.partners.push(p);
    } else if (note) p.note = note;
    this.write();
    return p;
  }

  listAnalyses(filter?: { partnerId?: string; type?: AnalysisType }) {
    return this.blob.analyses
      .filter((a) => (!filter?.partnerId || a.partnerId === filter.partnerId) && (!filter?.type || a.type === filter.type))
      .sort((a, b) => b.createdAt - a.createdAt);
  }
  saveAnalysis(input: Omit<SavedAnalysis, 'id' | 'createdAt'>) {
    const a: SavedAnalysis = { ...input, id: uid(), createdAt: Date.now() };
    this.blob.analyses.unshift(a);
    if (this.blob.analyses.length > 50) this.blob.analyses.length = 50;
    this.write();
    return a;
  }
  deleteAnalysis(id: string) {
    this.blob.analyses = this.blob.analyses.filter((a) => a.id !== id);
    this.write();
  }

  clearAll() {
    this.blob = { sessions: [], partners: [], analyses: [], drafts: {} };
    try {
      this.storage?.removeItem(KEY);
    } catch {
      /* ignore */
    }
    this.subs.forEach((f) => f());
  }
  subscribe(fn: () => void) {
    this.subs.add(fn);
    return () => this.subs.delete(fn);
  }
}

/** 세션 제목: 첫 사용자 발화에서 (LLM 미사용 — 프롬프트 검토 대상이 늘지 않게) */
export function titleFrom(text: string): string {
  const t = text.replace(/\s+/g, ' ').replace(/\n?\[카드:.*?\]/g, '').trim();
  return (t.length > 22 ? `${t.slice(0, 22)}…` : t) || '새 상담';
}

/**
 * 대화방 기본 이름: 첫 말을 보낸 날짜 (한국 시간). 예: "12월 13일 상담", 같은 날 두 번째부터 "12월 13일 상담 2".
 * 첫 말에서 이름을 따면 대화방 목록에 고민이 드러나서 날짜로 바꿨다 (2026-12-13). 사용자는 '이름 수정'으로 바꿀 수 있다.
 */
export function dateTitle(now: number, taken: string[] = []): string {
  const k = new Date(now + 9 * 3600_000);
  const base = `${k.getUTCMonth() + 1}월 ${k.getUTCDate()}일 상담`;
  if (!taken.includes(base)) return base;
  for (let i = 2; ; i++) if (!taken.includes(`${base} ${i}`)) return `${base} ${i}`;
}

export function formatWhen(ts: number, now = Date.now()): string {
  const d = now - ts;
  if (d < 60_000) return '방금';
  if (d < 3_600_000) return `${Math.floor(d / 60_000)}분 전`;
  if (d < 86_400_000) return `${Math.floor(d / 3_600_000)}시간 전`;
  if (d < 7 * 86_400_000) return `${Math.floor(d / 86_400_000)}일 전`;
  const dt = new Date(ts);
  return `${dt.getMonth() + 1}/${dt.getDate()}`;
}

/* ───── 새 세션에 넘길 맥락 조립 (§7.3) ───── */

const EMPTY: ChatMemo = { situation: '모름', concern: '', partner: '', facts: [], pref: '' };

/** 이전 상담에서 이어서: 부모 세션의 memo + "이전 상담 요약" 사실 한 줄 */
export function memoForContinue(parent: Session): ChatMemo {
  const facts = [...parent.memo.facts];
  const line = `이전 상담(${parent.title}): ${parent.memo.concern || '고민 이어서'}`.slice(0, 60);
  if (!facts.includes(line)) facts.push(line);
  return { ...parent.memo, facts: facts.slice(-6) };
}

/** 이전 상대에 대한 새로운 고민: 상대 프로필 + 그 상대 관련 저장 분석 요약만 (다른 세션 원문·고민은 넣지 않음) */
export function memoForPartner(partner: Partner, analyses: SavedAnalysis[]): ChatMemo {
  const facts = analyses
    .filter((a) => a.partnerId === partner.id)
    .slice(0, 3)
    .map((a) => `[${ANALYSIS_LABEL[a.type]}] ${a.summary}`.slice(0, 60));
  return { ...EMPTY, partner: [partner.alias, partner.note].filter(Boolean).join(' · ').slice(0, 120), facts };
}

/** 완전히 새로운 고민: 공통 데이터만. 사용자 본인 분석(성향·사주)은 요약으로 */
export function memoForNew(analyses: SavedAnalysis[]): ChatMemo {
  const facts = analyses
    .filter((a) => !a.partnerId && (a.type === 'trait' || a.type === 'saju'))
    .slice(0, 2)
    .map((a) => `[내 ${ANALYSIS_LABEL[a.type]}] ${a.summary}`.slice(0, 60));
  return { ...EMPTY, facts };
}
