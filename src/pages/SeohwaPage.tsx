/**
 * 무당 서화 — 채팅 하나 (노션 서화 문서 IA·1.1·1.2, 2026-12-13 개편).
 *  별도 기능 메뉴·탭이 없다. 신당 입장 → 첫인사 → (없으면) 출생정보 → 고민 질문 → 채팅 안의 원국과 답.
 *  「사주 한눈에 보기」는 채팅에서 여는 화면이고, 생년월일 변경은 프로필 줄의 ☰ 에서 한다.
 *  아직 없는 것: 달 인사·오방기·글자 풀이 시트(다음 묶음), 로그인·턴(서버 단계).
 */
import { useEffect, useRef, useState } from 'react';
import type { HubCharacter, Screen } from '../App';
import SajuPage from './SajuPage';
import ChatPage from './ChatPage';
import BirthForm from '../components/BirthForm';
import { Avatar } from '../components/CharacterRow';
import type { Character } from '../data/characters';
import type { StoredBirth } from '../lib/birth-store';
import { defaultBirth } from '../lib/birth-defaults';
import { placeOfLongitude, type BirthPlace } from '../data/regions';
import { PILLAR_KEYS, PILLAR_LABEL, calculateSaju, type SajuInput, type SajuResult } from '../lib/saju';
import { useSessionStore } from '../lib/sessions/context';
import { memoForNew, type Session } from '../lib/sessions/store';
import ObangDraw from '../components/ObangDraw';
import { OBANG, OBANG_LINES, asksObang, kstDate, obangQuestion, type ObangResult, type ObangStatus } from '../lib/seohwa/obang';
import { obangConfirm, obangStatus } from '../lib/seohwa/obang-client';
import { fetchOpening, saveOpening, savedOpening } from '../lib/seohwa/opening-client';
import CharReadingSheet, { cellFromTag, type ChartCell } from '../components/CharReadingSheet';
import SeohwaGate from '../components/SeohwaGate';
import CompatSheet from '../components/CompatSheet';
import BirthDateSheet from '../components/BirthDateSheet';
import type { CompatCardData } from '../components/CompatCard';
import HandoffSheet from '../components/HandoffSheet';
import { handoffDraftOf, withLabel } from '../components/CompatCard';
import { READING_FREE_USED } from '../lib/seohwa/reading';
import { postApi } from '../lib/ai/client';
import { getAccount, requestLogin, setAccount, type Account } from '../lib/auth-client';
import { LOGIN_ACTIONS, LOGIN_LINES } from '../data/pricing';
import { readingKindOf } from '../lib/seohwa/reading';
import { asksMarriage } from '../lib/seohwa/marriage';
import MarriageCard from '../components/MarriageCard';
import { seohwaReading } from '../lib/seohwa/reading-client';

/** 고정 대사 (모델을 부르지 않는다 — 노션 서화 1.2) */
export const SEOHWA_LINES = {
  first: '그래, 올 줄 알았어.',
  again: '또 왔구나.',
  birth: '신령님께서 자네 생년월일을 물어보시네.',
  ask: '고민이 많지? 우선 가장 괴로운 것부터 말해봐.',
} as const;
/**
 * 다른 캐릭터에게서 넘어왔을 때의 전용 첫인사 (노션 서화 6.4.1 「진입 방법별 첫마디」).
 * 이미 보낸 고민이 있으므로 달 문구와 오방기 추첨, 고민 질문을 생략한다.
 */
export const SEOHWA_HANDOFF_LINES: Record<string, string[]> = {
  detective: ['그래, 어서 와. 그 사람과의 인연이 마음에 걸려서 왔구나.', '탐정님이 기록을 살펴봤다면, 나는 인연의 흐름을 함께 이야기해보겠네. 자네 이야기부터 들어보자.'],
  'hub-f': ['고은이가 마음을 들어줬다면, 나는 두 사람 인연의 흐름을 함께 보겠네.'],
};
/** 입장 화면의 안내: 비로그인과 신규 회원 (노션 서화 1.2의 01) */
export const SEOHWA_GATE_NOTE = { anon: '로그인 없이도 첫 질문을 할 수 있어요', member: '서화와의 첫 상담 5회 무료' } as const;
/** 지금 만나는 사람과의 결혼을 물었는가 — 본인 기준으로 답한 뒤 두 사람의 결혼 궁합을 선택지로 둔다 (노션 서화 1.5.2 「관계 상태에 따른 차이」) */
export const asksMarriageWithPartner = (text: string): boolean => /(만나는|사귀는)\s*(사람|분|남자|여자)|남자\s*친구|여자\s*친구|남친|여친|애인|연인|그 사람(이랑|과|하고)/.test(text) && /결혼|혼인/.test(text);
export const MARRIAGE_COMPAT = { label: '두 사람의 결혼 궁합 보기', draft: '우리 두 사람의 결혼 궁합이 궁금해요.' } as const;
/** 상담방의 추천 주제 — 누르면 입력창에 문구만 채운다 (노션 서화 1.3) */
export const SEOHWA_TOPICS = ['재회운', '새 인연운', '도화·매력', '결혼운 보기', '오늘의 연애운', '내 사주 다시 보기', '궁합 보기'] as const;
/** 첫 화면(아직 고민을 보내기 전)의 추천 주제 (노션 서화 1.5.1) */
export const SEOHWA_FIRST_TOPICS = ['다시 만날 수 있을까?', '새 인연은 언제 올까?', '내 사주에 도화가 있을까?', '결혼운 보기', '둘의 궁합 보기', '오늘의 연애운'] as const;
/** 보낸 고민의 주제 (서버의 topicOf 와 같은 기준) */
export const followTopicOf = (text: string): 'reunion' | 'dohwa' | 'love_outlook' | null =>
  /재회|다시\s*만[나날났]|헤어진|전\s*(남친|여친|애인|연인)/.test(text) ? 'reunion' : /도화|매력/.test(text) ? 'dohwa' : /연애운|새\s*인연|인연이\s*언제|언제\s*(생|만나)|좋은\s*사람/.test(text) ? 'love_outlook' : null;
/** 답변 아래 후속 질문 초안 (노션 서화 1.5.1 표의 버튼 이름). 누르면 입력창에 채우는 문장은 노션에 없어 앱이 정했다 (기획 확인) */
export const SEOHWA_FOLLOWUPS: Record<string, [label: string, draft: string][]> = {
  reunion: [
    ['연락해도 될지 묻기', '그 사람한테 먼저 연락해도 될까?'],
    ['새 인연운 보기', '새 인연은 언제 올까?'],
  ],
  love_outlook: [['내 매력 알아보기', '내 사주에 도화가 있을까?']],
  dohwa: [
    ['내 연애 성향 보기', '내 연애 성향 봐줘'],
    ['새 인연운 묻기', '새 인연은 언제 올까?'],
  ],
};
/** '결혼운 보기'만 보냈을 때 서화가 먼저 묻는 말 (노션 서화 1.5.2 「서화의 도입」). 고정 대사 */
export const MARRIAGE_INTRO = '자네가 궁금한 건 언제 혼인하느냐는 거야, 아니면 어떤 사람하고 한집에서 살게 될지야?';
export const isBareMarriageAsk = (text: string): boolean => /^(전체\s*)?결혼운(\s*(보기|봐\s*줘|보여\s*줘|볼래))?[.!?~]*$/.test(text.trim());
/** 두 사람을 같이 봐 달라는 말인지 (전송한 문장으로 판단) */
export const asksCompat = (text: string): boolean => /궁합|둘의 사주|두 사람.{0,8}(사주|같이 봐|맞는지)|우리 둘.{0,8}(사주|맞)/.test(text);

const ENTERED_KEY = 'yeonae.seohwa.entered';
/** 오늘 오방기를 뽑은 방 — 그 방의 첫 질문 자리에 색 풀이와 질문을 보여 준다 */
const OBANG_ROOM_KEY = 'yeonae.obang.room';
const readObangRoom = (): string | null => {
  try {
    const v = JSON.parse(localStorage.getItem(OBANG_ROOM_KEY) ?? 'null') as { date?: string; room?: string } | null;
    return v && v.date === kstDate(Date.now()) && typeof v.room === 'string' ? v.room : null;
  } catch {
    return null;
  }
};
const readEntered = () => {
  try {
    return localStorage.getItem(ENTERED_KEY) === '1';
  } catch {
    return false;
  }
};
const calc = (input: SajuInput | undefined): SajuResult | null => {
  if (!input) return null;
  try {
    return calculateSaju(input);
  } catch {
    return null;
  }
};

/** 채팅 안의 원국 — 왼쪽부터 시주·일주·월주·연주, 위 천간·아래 지지. 일간에 '나' 배지 (노션 서화 1.2의 04, 2절) */
export function ChartCard({ result, onOpen, selected = null, onCell }: { result: SajuResult; onOpen?: () => void; selected?: ChartCell | null; onCell?: (c: ChartCell) => void }) {
  const d = result.detail;
  const EL: Record<string, string> = { 목: 'wood', 화: 'fire', 토: 'earth', 금: 'metal', 수: 'water' };
  const cellOf = (key: (typeof PILLAR_KEYS)[number], row: 'stem' | 'branch') => {
    const el = d[`${key}Element` as const];
    const han = d[`${key}Hanja` as const][row === 'stem' ? 0 : 1];
    const ko = row === 'stem' ? d[key].heavenlyStem : d[key].earthlyBranch;
    const on = selected?.pillar === key && selected.row === row;
    const inner = (
      <>
        {key === 'day' && row === 'stem' && <em className="chart-me">나</em>}
        <b>{han}</b>
        <small>{ko}</small>
      </>
    );
    const cls = `chart-cell ${EL[row === 'stem' ? el.stem : el.branch] ?? ''}${on ? ' on' : ''}`;
    return onCell ? (
      <button className={cls} aria-pressed={on} aria-label={`${PILLAR_LABEL[key]} ${row === 'stem' ? '천간' : '지지'} ${ko}`} onClick={() => onCell({ pillar: key, row, hanja: han })}>
        {inner}
      </button>
    ) : (
      <span className={cls}>{inner}</span>
    );
  };
  return (
    <div className="chart-card" aria-label="내 사주 원국">
      {onCell && <p className="chart-hint">궁금한 글자를 눌러봐. 그 자리에선 어떤 뜻인지 알려줄게.</p>}
      <div className="chart-grid">
        {PILLAR_KEYS.map((key) => (
          <div key={key} className="chart-col">
            <span className="chart-label">{PILLAR_LABEL[key]}</span>
            {key === 'hour' && !result.hourKnown ? (
              <span className="chart-unknown">시간 모름</span>
            ) : (
              <>
                {cellOf(key, 'stem')}
                {cellOf(key, 'branch')}
              </>
            )}
          </div>
        ))}
      </div>
      {onOpen && (
        <button className="btn-text" onClick={onOpen}>
          사주 한눈에 보기
        </button>
      )}
    </div>
  );
}

export default function SeohwaPage({
  hub,
  age,
  character,
  birth,
  onBirth,
  onClearBirth,
  session,
  onSession,
  initialStarter = null,
  go,
  onHandoff,
  backTo,
  profile,
}: {
  hub: HubCharacter;
  age: number | null;
  character: Character;
  birth: StoredBirth | null;
  onBirth: (input: SajuInput, place: BirthPlace) => void;
  onClearBirth: () => void;
  /** 지금 열린 서화 대화 (없으면 최근 대화를 잇거나 새로 만든다) */
  session: Session | null;
  onSession: (s: Session) => void;
  /** 프로필·홈에서 고른 질문 — 보내지 않고 입력창에 채워 둔다 */
  initialStarter?: string | null;
  go: (s: Screen) => void;
  /** 연애상담으로 이어가기: 고른 상담사의 새 상담을 열고 확인한 문장을 보낸다 */
  onHandoff?: (characterId: string, text: string) => void;
  /** 다른 상담사가 소개해 넘어온 방: 원래 상담방으로 돌아가는 칩 */
  backTo?: { label: string; onClick: () => void };
  profile: { type: string | null; dayPillar: string | null };
}) {
  const store = useSessionStore();
  const sessions = store.listSessions(character.id);
  // 처음 온 사람만 신당 입장 화면을 본다 (본인 정보도 대화도 없을 때). 한 번 입장하면 다시 보이지 않는다
  const [entered, setEntered] = useState(() => readEntered() || !!birth || sessions.length > 0);
  const [view, setView] = useState<'chat' | 'saju'>('chat');
  const [birthEdit, setBirthEdit] = useState(false);
  // 궁합: 요청 문장을 보낸 뒤 '상대방 정보 입력하기'를 눌러야 입력폼이 열린다. 결과는 같은 방의 말풍선으로 남는다
  const [compatOpen, setCompatOpen] = useState(false);
  const [compatBusy, setCompatBusy] = useState(false);
  const [compatError, setCompatError] = useState<string | null>(null);
  const [compatPay, setCompatPay] = useState<{ price: number; credits: number } | null>(null);
  const [handoff, setHandoff] = useState<CompatCardData | null>(null);
  // 결과 없이 대화 중에 연애상담으로 이어가기: 방금 보낸 고민을 초안으로 확인받는다 (노션 서화 1.6)
  const [plainHandoff, setPlainHandoff] = useState<string | null>(null);
  const [append, setAppend] = useState<{ items: { role: 'assistant'; content: string; compat?: CompatCardData }[]; n: number }>({ items: [], n: 0 });
  // 글자 풀이는 로그인 후 무료다 (노션 서화 1.4). 취소하면 원국과 화면 위치를 그대로 둔다. 성공하면 누른 칸을 바로 연다
  const openCell = async (c: ChartCell) => {
    if (await requestLogin(LOGIN_LINES.reading, LOGIN_ACTIONS.reading)) setCell(c);
  };
  const runCompat = async (partner: SajuInput, label: string) => {
    if (!birth) return;
    const name = label || '그 사람';
    setCompatBusy(true);
    setCompatError(null);
    try {
      // 서화의 궁합 단계로 답을 받는다. 본인 정보는 저장된 값을 그대로 쓰고 상대 정보만 새로 보낸다
      const history = ((session ? store.getSession(session.id) : undefined)?.messages ?? []).map(({ role, content }) => ({ role, content }));
      type Res = { reply: string; safety: unknown; compat?: { label: string; score: number; grade: string } };
      const payload = { character: 'seohwa', birth: birth.input, partner: { birth: partner, label: name }, messages: [...history, { role: 'user', content: `${withLabel(name)} 궁합을 봐줘.` }] };
      let r: Res;
      if (getAccount().devLogin || getAccount().member) {
        // 결과를 요청할 때 로그인한다. 취소하면 입력값을 그대로 둔다. 계정 최초 1회 무료, 이후에는 비용을 확인한 뒤에만 실행한다
        if (!(await requestLogin(LOGIN_LINES.compat, LOGIN_ACTIONS.compat))) return;
        const f = (store as { feature?: <T>(m: 'POST', p: string, b: unknown) => Promise<T> | null }).feature;
        try {
          const out = (await f?.call(store, 'POST', '/v1/seohwa/compat', { ...payload, confirm: !!compatPay })) as (Res & { account?: Partial<Account> }) | null | undefined;
          if (!out) throw new Error('서버에 연결되지 않았어요.');
          if (out.account) setAccount(out.account);
          r = out;
        } catch (e) {
          const err = e as { code?: string; data?: { price?: number; credits?: number } };
          if (err.code === 'payment_required' || err.code === 'insufficient_credits') {
            setCompatPay({ price: err.data?.price ?? 0, credits: err.data?.credits ?? 0 });
            return;
          }
          throw e;
        }
      } else r = await postApi<Res>('/api/chat', payload);
      setCompatPay(null);
      const item = r.compat && !r.safety ? { role: 'assistant' as const, content: r.reply, compat: { ...r.compat, text: r.reply, id: crypto.randomUUID() } } : { role: 'assistant' as const, content: r.reply };
      setAppend((v) => ({ items: [item], n: v.n + 1 }));
      setCompatOpen(false);
      setCompatDone(userTurns());
    } catch (e) {
      setCompatError(e instanceof RangeError ? '날짜와 시간을 다시 확인해 주세요.' : e instanceof Error ? e.message : '궁합을 불러오지 못했어요. 다시 시도해 주세요.');
    } finally {
      setCompatBusy(false);
    }
  };
  // 날짜는 비워 두고 시작한다 (예시 날짜가 그대로 제출되지 않게)
  const [form, setForm] = useState<SajuInput>(() => ({ ...defaultBirth('female'), year: 0, month: 0, day: 0 }));
  const [formError, setFormError] = useState<string | null>(null);
  // 궁합 선택지를 닫은 시점(그때까지 보낸 말의 수). 그 뒤에 궁합을 다시 청하면 선택지를 다시 보인다
  const [compatDone, setCompatDone] = useState(-1);
  const userTurns = () => (session ? (store.getSession(session.id)?.messages.filter((m) => m.role === 'user').length ?? 0) : 0);
  // 오방기: 방마다 상태를 서버에서 받는다. 조회에 실패해도 상담은 그대로 된다 (고민 질문으로)
  const [obang, setObang] = useState<ObangStatus | null>(null);
  const [draw, setDraw] = useState<'pick' | 'view' | null>(null);
  const [obangSkip, setObangSkip] = useState(false); // 첫 질문 자리의 제안을 건너뛰었거나 이미 뽑았다
  const [obangAskDone, setObangAskDone] = useState(-1); // 대화 중 요청에 답한 시점(메시지 수). 그 뒤 다시 요청하면 선택지가 또 나온다
  // 답이 끝난 방에 다시 들어오면 '지난 이야기'와 '새 고민' 중에 고른다 (노션 서화 「진입 경로별 첫 화면」)
  const [resumeChoice, setResumeChoice] = useState(true);
  // 생년월일을 받기 전에 보여 준 인사 — 방이 만들어지면 그 방의 인사로 넘긴다
  const [preOpening, setPreOpening] = useState<string[] | null>(null);
  // 방을 연 순간의 메시지 수 — 그 뒤로 말이 오가면 '지난 이야기 / 새 고민' 선택지는 사라진다
  const opened = useRef(-1);
  const [obangRoom, setObangRoom] = useState<string | null>(readObangRoom);
  // 글자 풀이: 누른 칸과, '서화에게 더 물어보기'로 입력창에 채울 질문
  const [cell, setCell] = useState<ChartCell | null>(null);
  const [inject, setInject] = useState({ text: '', n: 0 });
  // 첫마디와 달 인사: 방마다 처음 한 번 서버에서 받아 기억한다. 못 받으면 첫마디만 쓴다
  const [opening, setOpening] = useState<string[] | null>(null);
  // 재방문의 고민 질문: 상담 기억으로 확인된 주제가 있으면 그 질문, 없으면 기본 질문 (방마다 처음 정한 것을 유지)
  const [askLine, setAskLine] = useState<string | null>(null);
  // 상담 기억으로 확인된 주제 코드 — 오방기의 두 번째 말풍선을 고를 때 쓴다
  const [askTopic, setAskTopic] = useState<string | null>(null);
  const roomId = session?.id ?? null;
  useEffect(() => {
    if (!roomId || !birth) return;
    let alive = true;
    setObang(null);
    setObangSkip(false);
    setObangAskDone(-1);
    setResumeChoice(true);
    setCell(null);
    opened.current = store.getSession(roomId)?.messages.length ?? -1;
    const saved = savedOpening(roomId);
    setOpening(saved);
    setAskLine(savedOpening(`${roomId}#q`)?.[0] ?? null);
    setAskTopic(savedOpening(`${roomId}#t`)?.[0] ?? null);
    const room = store.getSession(roomId);
    // 이미 이야기를 시작한 방에는 새 달 인사를 붙이지 않는다 (복원에서는 인사를 반복하지 않는다)
    if (!saved && room && room.messages.every((m) => m.role !== 'user')) {
      const all = store.listSessions(character.id);
      const first = all.length <= 1 || [...all].sort((a, b) => a.createdAt - b.createdAt)[0].id === roomId;
      const branch = calc(birth.input)?.detail.dayHanja[1] ?? null;
      void fetchOpening(store, first ? 'first' : 'return', branch, roomId, !!savedOpening(`${roomId}#fresh`)).then((r) => {
        if (!alive || !r) return;
        saveOpening(roomId, r.lines);
        setOpening(r.lines);
        if (r.question) {
          saveOpening(`${roomId}#q`, [r.question]);
          setAskLine(r.question);
        }
        if (r.topic) {
          saveOpening(`${roomId}#t`, [r.topic]);
          setAskTopic(r.topic);
        }
      });
    }
    obangStatus(store, roomId).then(
      (s) => alive && setObang(s),
      () => alive && setObang({ today: null, offer: false }),
    );
    return () => {
      alive = false;
    };
    // oxlint-disable-next-line react-hooks/exhaustive-deps -- 방이 바뀔 때만 다시 묻는다
  }, [roomId, !!birth]);
  const result = calc(birth?.input);

  const ensureSession = (): Session => {
    const s = session ?? sessions[0] ?? store.createSession({ character: character.id, title: '새 상담', origin: 'new', memo: memoForNew(store.listAnalyses()) });
    // 넘어온 고민(handoff)은 사용자가 이미 확인하고 보낸 것이라 초안으로 두지 않고 바로 보낸다 (아래 autoSend)
    if (initialStarter && s.origin !== 'handoff' && s.messages.length === 0 && !store.getDraft(s.id)) store.setDraft(s.id, initialStarter);
    if (!session) onSession(s);
    return s;
  };
  // 출생정보가 있는데 열린 방이 없으면(주소로 바로 들어온 경우 등) 최근 방을 잇거나 새로 만든다
  useEffect(() => {
    if (entered && birth && !session) ensureSession();
    // oxlint-disable-next-line react-hooks/exhaustive-deps -- 조건이 맞는 순간 한 번
  }, [entered, !!birth, !!session]);

  // 02 첫인사: 생년월일을 받기 전에 첫마디와 달 문구를 먼저 보여 준다 (일지를 아직 몰라 위상의 기본 달 문구)
  useEffect(() => {
    if (!entered || birth) return;
    let alive = true;
    void fetchOpening(store, sessions.length > 0 ? 'return' : 'first', null).then((r) => alive && r && setPreOpening(r.lines));
    return () => {
      alive = false;
    };
    // oxlint-disable-next-line react-hooks/exhaustive-deps -- 입장한 순간 한 번
  }, [entered, !!birth]);

  const enter = () => {
    try {
      localStorage.setItem(ENTERED_KEY, '1');
    } catch {
      /* 저장이 막힌 환경: 이번에만 다시 보인다 */
    }
    setEntered(true);
    window.scrollTo(0, 0);
  };
  const submitBirth = () => {
    setFormError(null);
    const input: SajuInput = form;
    if (!input.year || !input.month || !input.day) {
      setFormError('생년월일을 입력해 주세요.');
      return;
    }
    try {
      calculateSaju(input);
    } catch (e) {
      setFormError(e instanceof RangeError ? '날짜와 시간을 다시 확인해 주세요.' : e instanceof Error ? e.message : '입력한 값을 다시 확인해 주세요.');
      return;
    }
    onBirth(input, placeOfLongitude(input.longitude));
    const made = ensureSession();
    // 이미 보여 준 인사를 그 방의 인사로 남긴다 (같은 인사를 달 문구만 바꿔 다시 하지 않는다)
    if (preOpening && made.messages.length === 0 && !savedOpening(made.id)) saveOpening(made.id, preOpening);
    window.scrollTo(0, 0);
  };

  // ── 01 신당 입장
  if (!entered) return <SeohwaGate note={getAccount().member ? SEOHWA_GATE_NOTE.member : SEOHWA_GATE_NOTE.anon} onEntered={enter} />;

  // ── 사주 한눈에 보기 / 생년월일 변경 (채팅에서 열고 채팅으로 돌아온다)
  if (view === 'saju' && birth) {
    return (
      <div className="seohwa">
        <button className="btn-text seohwa-back" onClick={() => setView('chat')}>
          ← 서화와 채팅으로
        </button>
        {result && <ChartCard result={result} selected={cell} onCell={openCell} />}
        {cell && (
          <CharReadingSheet
            cell={cell}
            onClose={() => setCell(null)}
            onAsk={(text) => {
              setCell(null);
              setInject((v) => ({ text, n: v.n + 1 }));
              setView('chat');
            }}
          />
        )}
        <SajuPage
          initial={birth}
          onSaved={(input, place) => {
            onBirth(input, place);
            setCell(null); // 원국이 바뀌면 이전에 누른 글자를 다시 쓰지 않는다
          }}
          onClear={() => {
            onClearBirth();
            setView('chat');
          }}
          onAskSeohwa={() => setView('chat')}
        />
      </div>
    );
  }

  // ── 02 첫인사 → 03 출생정보 (없을 때만)
  if (!birth) {
    return (
      <div className="chat seohwa-intake">
        <div className="chat-head">
          <Avatar c={character} size={44} />
          <div>
            <strong>무당 서화</strong>
            <span>{character.tagline}</span>
          </div>
        </div>
        <div className="chat-list">
          {(preOpening ?? [sessions.length > 0 ? SEOHWA_LINES.again : SEOHWA_LINES.first]).map((t) => (
            <div key={t} className="chat-row">
              <div className="chat-bubble">{t}</div>
            </div>
          ))}
          <div className="chat-row">
            <div className="chat-bubble">{SEOHWA_LINES.birth}</div>
          </div>
          <section className="card intake-card" aria-label="생년월일 입력">
            <p className="hint">사주를 계산해 풀이하는 데만 써요. 원국 보기는 무료예요.</p>
            <BirthForm value={form} onChange={setForm} idPrefix="내" />
            {formError && <p className="error">{formError}</p>}
            <button className="btn-primary" onClick={submitBirth}>
              제출하기
            </button>
          </section>
        </div>
      </div>
    );
  }

  // ── 고민 질문 → 04 원국과 첫 답변 → 05 궁합 분기
  if (!session || !result) return null;
  const live = store.getSession(session.id) ?? session;
  const noUserYet = live.messages.every((m) => m.role !== 'user');

  // ── 오방기 뽑기 / 오늘 결과 보기
  if (draw) {
    return (
      <ObangDraw
        result={draw === 'view' ? (obang?.today ?? null) : null}
        confirm={async (slot) => {
          const { result: r } = await obangConfirm(store, slot);
          setObang({ today: r, offer: false });
          return r;
        }}
        onDone={(r: ObangResult) => {
          // 첫 질문 자리에서 뽑았으면 그 방의 질문을 색 풀이와 연결 질문으로 바꾼다
          if (draw === 'pick' && noUserYet) {
            try {
              localStorage.setItem(OBANG_ROOM_KEY, JSON.stringify({ date: r.date, room: session.id }));
            } catch {
              /* 저장이 막힌 환경 */
            }
            setObangRoom(session.id);
          }
          setObangSkip(true);
          setObangAskDone(live.messages.length);
          setDraw(null);
          window.scrollTo(0, 0);
        }}
        onSkip={() => {
          setObangSkip(true);
          setObangAskDone(live.messages.length);
          setDraw(null);
        }}
      />
    );
  }
  // 다른 상담사에게서 넘어온 방: 이미 보낸 고민을 다시 묻지 않고 오방기 추첨도 생략한다 (노션 1.3.1 「특수기능 첫 화면」)
  const handed = live.origin === 'handoff';
  // 넘어온 곳에 따른 전용 첫인사. 정해진 문구가 없는 곳에서 왔으면 첫마디만 쓴다 (달 문구 생략)
  const handLines = handed && live.parentId ? (SEOHWA_HANDOFF_LINES[store.getSession(live.parentId)?.character ?? ''] ?? null) : null;
  const offering = !handed && noUserYet && !obangSkip && !!obang?.offer && !obang.today;
  const drewHere = !!obang?.today && obangRoom === session.id;
  const oldest = [...sessions].sort((a, b) => a.createdAt - b.createdAt)[0];
  const firstRoom = !oldest || oldest.id === session.id;
  return (
    <div className="seohwa">
      {birthEdit && (
        <BirthDateSheet
          value={birth.input}
          onClose={() => setBirthEdit(false)}
          onSave={(next) => {
            onBirth(next, birth.place);
            setCell(null); // 원국이 바뀌면 이전에 누른 글자를 다시 쓰지 않는다
            setBirthEdit(false); // 같은 방, 쓰던 글 그대로
          }}
        />
      )}
      {(handoff || plainHandoff !== null) && onHandoff && (
        <HandoffSheet
          draft={handoff ? handoffDraftOf(handoff) : (plainHandoff ?? '')}
          targets={[
            { id: 'hub-m', name: '최기훈', note: '오래 만나는 사이와 결혼 생활에서 차이를 어떻게 조율할지 함께 짚어요' },
            { id: 'hub-f', name: '김고은', note: '내 마음부터 정리하고 싶을 때' },
            { id: 'seonghyun', name: '이성현', note: '상대의 행동을 차분히 짚어 보고 싶을 때' },
            { id: 'soeun', name: '박소영', note: '어떤 말을 꺼낼지 정하고 싶을 때' },
          ]}
          onClose={() => (setHandoff(null), setPlainHandoff(null))}
          onSend={(id, text) => {
            setHandoff(null);
            setPlainHandoff(null);
            onHandoff(id, text);
          }}
        />
      )}
      {compatOpen && (
        <CompatSheet
          myGender={birth.input.gender}
          busy={compatBusy}
          pay={compatPay}
          error={compatError}
          onSubmit={(partner, label) => void runCompat(partner, label)}
          onUnknown={() => {
            setCompatOpen(false);
            setCompatDone(userTurns()); // 궁합을 계산하지 않고 본인 상담을 이어 간다
          }}
          onClose={() => setCompatOpen(false)}
        />
      )}
      {backTo && (
        <button className="btn-text seohwa-back" onClick={backTo.onClick}>
          ← {backTo.label}
        </button>
      )}
      {cell && (
        <CharReadingSheet
          cell={cell}
          onClose={() => setCell(null)}
          onAsk={(text) => {
            setCell(null);
            setInject((v) => ({ text, n: v.n + 1 }));
          }}
        />
      )}
      <ChatPage
        key={session.id}
        hub={hub}
        age={age}
        character={character}
        session={session}
        onSwitchSession={(s) => {
          setCompatDone(-1);
          onSession(s);
        }}
        go={go}
        profile={profile}
        birth={birth.input}
        onOpenSaju={() => setView('saju')}
        greetLines={[
          ...(handed ? (handLines ?? [firstRoom ? SEOHWA_LINES.first : SEOHWA_LINES.again]) : (opening ?? [firstRoom ? SEOHWA_LINES.first : SEOHWA_LINES.again])),
          ...(offering ? [OBANG_LINES.offer] : drewHere && obang?.today ? [OBANG[obang.today.color].reading, obangQuestion(obang.today.color, askTopic)] : handed ? [] : [askLine ?? SEOHWA_LINES.ask]),
        ]}
        afterGreeting={
          offering ? (
            <div className="obang-offer">
              <button className="obang-thumb" onClick={() => setDraw('pick')} aria-label="오방기 나무통 열기">
                <img src="/seohwa/flag-barrel.webp" alt="" />
              </button>
              <div className="chip-row">
                <button onClick={() => setObangSkip(true)}>그냥 이야기할래요</button>
              </div>
            </div>
          ) : null
        }
        beforeFirstReply={<ChartCard result={result} onOpen={() => setView('saju')} selected={cell} onCell={openCell} />}
        injectDraft={inject}
        topicChips={offering ? undefined : noUserYet ? [...SEOHWA_FIRST_TOPICS] : [...SEOHWA_TOPICS]}
        headMenu={{ label: '생년월일 변경', onClick: () => setBirthEdit(true) }}
        autoSend={handed && noUserYet ? initialStarter : null}
        appendMsgs={append}
        onCompatHandoff={onHandoff ? setHandoff : undefined}
        asyncReply={(text) => {
          const kind = readingKindOf(text);
          const pending = kind ? seohwaReading(store, kind, birth.input, text) : null;
          return pending && kind ? pending.then((r) => (r.blocked || !r.reply ? { reply: READING_FREE_USED[kind], notice: true } : { reply: r.reply, evidence: r.evidence })) : null;
        }}
        fixedReply={(text) => (asksObang(text) ? (obang?.today ? OBANG_LINES.already : OBANG_LINES.askToday) : isBareMarriageAsk(text) ? MARRIAGE_INTRO : null)}
        afterLastReply={(lastUser) =>
          asksObang(lastUser) && obangAskDone !== live.messages.length ? (
            // 대화 중 직접 요청: 언급만으로 뽑기 화면을 열지 않는다. 서화의 확인 대사는 고정 문구로 이미 말풍선에 들어갔다 (fixedReply)
            <div className="obang-ask">
              <div className="chip-row">
                {obang?.today ? (
                  <>
                    <button onClick={() => setDraw('view')}>오늘 결과 보기</button>
                    <button onClick={() => setObangAskDone(live.messages.length)}>대화 계속하기</button>
                  </>
                ) : (
                  <>
                    <button onClick={() => setDraw('pick')}>뽑아볼래요</button>
                    <button onClick={() => setObangAskDone(live.messages.length)}>그냥 이야기할래요</button>
                  </>
                )}
              </div>
            </div>
          ) : resumeChoice && opened.current === live.messages.length ? (
            <div className="chip-row" aria-label="이어서 할 이야기">
              <button onClick={() => setResumeChoice(false)}>지난 이야기 계속하기</button>
              <button
                onClick={() => {
                  setResumeChoice(false);
                  const fresh = store.createSession({ character: character.id, title: '새 상담', origin: 'new', memo: memoForNew(store.listAnalyses()) });
                  saveOpening(`${fresh.id}#fresh`, ['1']); // 새 고민: 이전 사연으로 묻지 않는다
                  onSession(fresh);
                }}
              >
                새로운 고민 이야기하기
              </button>
            </div>
          ) : compatDone !== userTurns() && asksCompat(lastUser) ? (
            <div className="chip-row" aria-label="궁합">
              <button onClick={() => (setCompatError(null), setCompatPay(null), setCompatOpen(true))}>상대방 정보 입력하기</button>
              <button onClick={() => setCompatDone(userTurns())}>생일을 몰라요</button>
              <button onClick={() => setCompatDone(userTurns())}>내 이야기 계속하기</button>
            </div>
          ) : asksMarriage(lastUser) && !asksCompat(lastUser) ? (
            // 본인의 결혼운을 물었다: 요약 답 아래에 상세 풀이의 항목과 가격을 안내한다 (고르기 전에는 로그인·차감 없음)
            <>
              <MarriageCard store={store} birth={birth.input} question={lastUser} onDraft={(text) => setInject((v) => ({ text, n: v.n + 1 }))} onCounsel={onHandoff ? (text) => onHandoff('hub-m', text) : undefined} />
              {asksMarriageWithPartner(lastUser) && (
                <div className="chip-row" aria-label="두 사람의 궁합">
                  <button onClick={() => setInject((v) => ({ text: MARRIAGE_COMPAT.draft, n: v.n + 1 }))}>{MARRIAGE_COMPAT.label}</button>
                </div>
              )}
            </>
          ) : lastUser ? (
            // 재회·연애운·도화 답변 아래의 후속 질문 초안 (노션 서화 1.5.1 표)과, 결과 없이도 고를 수 있는 연애상담으로 이어가기 (1.6)
            <div className="chip-row" aria-label="이어서 물어볼 것">
              {(SEOHWA_FOLLOWUPS[followTopicOf(lastUser) ?? 'none'] ?? []).map(([label, draft]) => (
                <button key={label} onClick={() => setInject((v) => ({ text: draft, n: v.n + 1 }))}>
                  {label}
                </button>
              ))}
              {/* 글자 풀이에서 보낸 질문의 답: 그 칸의 풀이를 다시 연다 (노션 서화 1.4 「풀이 근거 보기」). 원국이 바뀌었으면 보이지 않는다 */}
              {(() => {
                const c = cellFromTag(lastUser);
                const now = c && result ? result.detail[`${c.pillar}Hanja` as const]?.[c.row === 'stem' ? 0 : 1] : null;
                return c && now === c.hanja ? <button onClick={() => void openCell(c)}>풀이 근거 보기</button> : null;
              })()}
              {onHandoff && <button onClick={() => setPlainHandoff(lastUser)}>연애상담으로 이어가기</button>}
            </div>
          ) : null
        }
      />
    </div>
  );
}
