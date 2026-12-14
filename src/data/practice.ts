/**
 * 박소영·이성현 대화 연습의 고정 문구와 한도 (노션 최종기획안 3.1, 일반 연애상담 07·09, 각 상담사 문서 3.1).
 * 문구는 노션 원문이다.
 */
import { NOTE_CONFIRM_PRICE, NOTE_EDIT_PRICE } from './pricing';

export const PRACTICE_COUNSELORS = ['soeun', 'seonghyun'] as const;
export type PracticeCounselor = (typeof PRACTICE_COUNSELORS)[number];
export const isPracticeCounselor = (v: unknown): v is PracticeCounselor => PRACTICE_COUNSELORS.includes(v as PracticeCounselor);

/** 비로그인 체험: 두 상담사의 모든 연습방을 합쳐 정상 저장된 가상 답변 최대 2회 */
export const PRACTICE_TRIAL = 2;
/** 상대 노트 초안: 공백·문장부호 포함 최대 100자 */
export const MAX_NOTE = 100;

export const PRACTICE = {
  chip: '새 대화창에서 연습하기',
  stay: '여기서 계속 이야기하기',
  /** 비로그인에게 칩 옆에 보이는 안내 */
  anonNote: '이 대화로 상대 노트 초안을 만들어 서버에 임시 저장해요. 남은 무료 대화 안에서 최대 2턴까지 연습할 수 있어요. 이후에는 로그인과 노트 유료 확정이 필요해요.',
  /** 회원에게 칩 옆에 보이는 안내: 새 방은 무료, 노트 최초 확정·변경 저장은 유료 (노션 최종기획안 3.1. 문장은 임시) */
  memberNote: `새 연습방을 여는 것은 무료예요. 상대 노트는 처음 확정할 때 ${NOTE_CONFIRM_PRICE}크레딧, 고쳐서 저장할 때마다 ${NOTE_EDIT_PRICE}크레딧을 써요.`,
  /** 기존 연습방이 있을 때 수락 전 안내 */
  existing: '새 연습방이 만들어져요. 기존 방은 대화 목록에서 이어갈 수 있어요',
  /** 연습방 안내: 실제 발송·정확한 예측이 아님 */
  notice: '실제 상대에게 보내지지 않아요. 상대의 반응을 정확히 예측하는 기능이 아니에요.',
  noteTitle: '상대 노트',
  /** 체험 한도 안내 */
  limit: '여기까지 연습한 내용은 저장해 뒀어요. 실제 답장이 오면 이 방에서 이어갈 수 있어요.',
  /** 회원이 연습방에서 상담 한도에 닿았을 때 (노션 박소영 3.2) */
  memberLimit: '여기까지 연습한 내용은 저장했어요. 내일 이 대화부터 다시 연습할 수 있어요.',
  later: '실제 답장이 오면 이어서 하기',
  login: '로그인하면 연습을 이어갈 수 있어요. 로그인 뒤에는 상대 노트를 확정(2크레딧)한 다음 계속해요.',
} as const;
/** 제안 대사 예시 (모델에게 말투와 길이의 본보기로 준다) */
export const PRACTICE_OFFER_EXAMPLES: Record<PracticeCounselor, string[]> = {
  soeun: ['먼저 연락하고 싶은데 뭐라고 답장이 올지 걱정되는 거죠? 진짜 보내기 전에 저랑 한 번 연습해 볼래요?', '“잘 지내?”까지는 적었는데, 그다음에 뭐라고 해야 할지 걱정되는 거죠? 제가 상대역 해 볼게요. 보내기 전에 저랑 연습해 볼래요?'],
  seonghyun: ['답장이 늦어진 이유를 직접 물어보고 싶은 거죠? 제가 상대역을 맡을게요. 어떻게 물어볼지 먼저 연습해 봐요.'],
};
/** 제안 시점 */
export const PRACTICE_WHEN: Record<PracticeCounselor, string> = {
  soeun: '사용자가 실제로 보낼 첫 연락·사과·약속 제안·답장을 어떻게 이어 갈지 망설일 때. 한 줄만 원하거나 하소연·거절·위험 상황이면 제안하지 않는다.',
  seonghyun: '사용자가 실제로 보낼 말이나 예상 답장을 고민할 때. 한 줄만 요청하면 문장부터 주고, 경청·거절·위험 상황에서는 제안하지 않는다.',
};
/** 조언: 익명·계정 통합 최초 1회 무료, 두 상담사의 모든 연습방에서 정상 가상 답변 3건마다 1회 추가 */
export const ADVICE_EVERY = 3;
export const freeAdviceLeft = (practiceReplies: number, adviceUsed: number): number => Math.max(0, 1 + Math.floor(practiceReplies / ADVICE_EVERY) - adviceUsed);
export const ADVICE_BUTTON: Record<PracticeCounselor, string> = { soeun: '소영이한테 물어보기', seonghyun: '성현이한테 물어보기' };
export const ADVICE = {
  free: (n: number) => `무료 조언 ${n}회 남음`,
  paid: '이번 조언은 일반 상담 1턴 사용',
  use: '이 문장 사용하기',
  /** 조언으로 마지막 상담 턴을 쓰게 될 때 미리 알린다 (노션 상담사 3.2) */
  lastTurn: '이 조언에 마지막 상담 턴을 쓰면 다음 연습 답변부터는 추가 이용이 필요해요.',
  suggestion: '추천 문장',
  /** 삭제 확인창 보조 문구 */
  keep: '남은 무료 조언과 적립 횟수는 유지돼요.',
} as const;
/** 조언의 방향 (노션 3.1 「역할」)과 본보기 (일반 연애상담 09) */
export const ADVICE_STYLE: Record<PracticeCounselor, { how: string; example: { advice: string; suggestion: string } }> = {
  soeun: { how: '보낼 문장의 표현을 다듬는다.', example: { advice: '갑작스러웠다는 건 먼저 인정해 주면 어때요? 연락한 이유도 짧게 덧붙여 봐요.', suggestion: '갑자기 연락해서 미안해. 그냥 잘 지내는지 궁금했어.' } },
  seonghyun: { how: '확인한 사실과 추측을 나눠 다음 질문을 제안한다.', example: { advice: '지금 확인된 건 갑작스러웠다는 말까지예요. 거절이라고 단정하지 말고, 지금 얘기해도 괜찮은지 물어봐요.', suggestion: '갑자기 연락해서 놀랐겠다. 지금 잠깐 얘기해도 괜찮아?' } },
};
/** 회원의 상대 노트 항목 (노션 일반 연애상담 07의 표). 앞의 셋은 필수, 뒤의 둘은 선택. 실명·연락처·사진은 받지 않는다 */
export interface NoteFields {
  alias: string;
  relation: string;
  goal: string;
  tone: string;
  recent: string;
}
export const NOTE_LABELS: Record<keyof NoteFields, { label: string; hint: string; required: boolean }> = {
  alias: { label: '상대 호칭', hint: '별칭으로 적어 주세요. 예: 그 사람', required: true },
  relation: { label: '현재 관계', hint: '예: 헤어진 지 한 달', required: true },
  goal: { label: '대화 목적', hint: '예: 먼저 안부 묻기', required: true },
  tone: { label: '평소 성격·말투', hint: '선택. 예: 표현이 적고 단답형, 이모티콘은 거의 안 씀', required: false },
  recent: { label: '최근 상황·말투 예시', hint: '선택. 예: 마지막에 크게 다툼 / “응 알겠어. 잘 지내.”', required: false },
};
export const NOTE_KEYS = ['alias', 'relation', 'goal', 'tone', 'recent'] as const;
export const MAX_NOTE_FIELD = 60;
export const cleanNote = (v: unknown): NoteFields | null => {
  if (!v || typeof v !== 'object') return null;
  const o = v as Record<string, unknown>;
  const f = Object.fromEntries(NOTE_KEYS.map((k) => [k, typeof o[k] === 'string' ? (o[k] as string).replace(/\s+/g, ' ').trim().slice(0, MAX_NOTE_FIELD) : ''])) as unknown as NoteFields;
  return f.alias && f.relation && f.goal ? f : null;
};
/** 가상 상대·조언에 넘기는 한 줄 */
export const noteLine = (f: NoteFields): string => NOTE_KEYS.map((k) => f[k]).filter(Boolean).join(' / ');
/** 비로그인 초안(한 줄)을 항목으로 나눠 회원 노트의 처음 값으로 쓴다. 사용자가 고쳐서 저장한다 */
export const noteFromDraft = (draft: string | null): NoteFields => {
  const parts = (draft ?? '').split(' / ').map((x) => x.trim()).filter(Boolean);
  return { alias: parts[0] ?? '그 사람', relation: parts[1] ?? '', goal: parts[2] ?? '', tone: parts.slice(3).join(', ').slice(0, MAX_NOTE_FIELD), recent: '' };
};
export const practiceHeader = (counselorName: string, left: number) => `${counselorName} · AI 가상 대화 · 남은 체험 ${left}턴`;
/**
 * 회원 연습방 상단 (노션 일반 연애상담 BM 5절 예: '이성현 · 전남친과 대화 연습 · AI 가상 대화 · 남은 상담 6턴').
 * 방 이름은 사용자가 정한 대화방 이름이다. 노트의 별칭을 가져오지 않는다. 남은 턴을 모르면 그 부분은 뺀다.
 */
export const practiceTitle = (counselorName: string, roomName: string, left: number | null) =>
  [counselorName, roomName.trim(), 'AI 가상 대화', ...(left === null ? [] : [`남은 상담 ${left}턴`])].filter(Boolean).join(' · ');
