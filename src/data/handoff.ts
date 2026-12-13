/**
 * 같은 고민 4회 이상일 때 일반 상담사가 소개하는 특수기능 캐릭터 (노션 최종기획안 1.3.1).
 * 짝·소개 말풍선·선택지 문구는 노션 표의 원문이다. 소개 말풍선은 고정 문구이고 모델이 만들지 않으며 상담 턴을 쓰지 않는다.
 * ready: 연결 캐릭터의 넘겨받는 화면이 구현된 짝만 제안한다 (나머지는 그 기능을 만들 때 연다).
 */
export interface Handoff {
  /** 일반 상담사 (캐릭터 ID) */
  from: string;
  /** handoff_offer.target */
  target: 'seohwa' | 'detective' | 'mbti' | 'arca';
  targetCharacter: string;
  /** 추천 캐릭터의 표시 이름 */
  targetName: string;
  /** 연결 이유 — 모델이 '연결 필요가 있나'를 볼 때의 기준 */
  reason: string;
  /** 추천 가능 시점 */
  fit: string;
  intro: string;
  main: string;
  condition: string;
  stay: string;
  /** 보낼 내용 확인 시트의 버튼 */
  send: string;
  cancel: string;
  ready: boolean;
}
export const HANDOFFS: readonly Handoff[] = [
  {
    from: 'hub-f',
    target: 'seohwa',
    targetCharacter: 'saju-master',
    targetName: '무당 서화',
    reason: '같은 마음이 맴돌 때 인연·재회의 흐름을 사주로 풀이',
    fit: '감정을 정리한 뒤 인연이나 미래(재회운)가 궁금할 때',
    intro: '같은 마음이 계속 맴도는 거 보니까, 둘 인연의 흐름 자체가 궁금한 것 같아. 사주로 인연을 봐주는 서화라는 분이 있는데, 한번 물어볼래?',
    main: '서화에게 재회운 물어보기',
    condition: '서화 첫 상담 5턴 무료 · 첫 답변은 로그인 없이',
    stay: '고은이랑 계속 이야기하기',
    send: '서화에게 보내기',
    cancel: '취소하고 고은과 계속하기',
    ready: true,
  },
  {
    from: 'seonghyun',
    target: 'detective',
    targetCharacter: 'detective',
    targetName: '진실우 탐정',
    reason: '느낌으로 반복되는 연락 고민을 실제 카톡 기록으로 확인',
    fit: '행동을 짚은 뒤 실제 카톡 근거가 필요할 때',
    intro: '같은 얘기가 계속 나오는 거 보면, 느낌보다 실제 기록을 보는 게 빠를 수도 있어요. 카톡에서 누가 먼저 연락했는지 세어 주는 진실우 탐정님이 있는데, 연결해 드릴까요?',
    main: '진실우 탐정에게 카톡 분석 맡기기',
    condition: '첫 분석 1회 무료 · 카톡 자료는 로그인 후 올려요',
    stay: '성현이랑 계속 이야기하기',
    send: '진실우 탐정에게 보내기',
    cancel: '취소하고 성현과 계속하기',
    ready: false,
  },
  {
    from: 'hub-m',
    target: 'mbti',
    targetCharacter: 'teacher',
    targetName: '이해인 선생님',
    reason: '같은 문제로 반복되는 다툼을 두 사람의 성향 차이로 정리',
    fit: '해결책을 정리한 뒤 성향 차이가 궁금할 때',
    intro: '두 분이 같은 일을 다르게 받아들이는 이유도 궁금하신가요? 연애 성향을 짚어 주는 해인 선생님이 있는데, 거기서 한번 얘기해 볼래요?',
    main: '해인 선생님과 성향 차이 살펴보기',
    condition: '기본 검사 무료 · 보낼 내용은 이동 전에 확인',
    stay: '기훈이랑 계속 이야기하기',
    send: '해인 선생님에게 보내기',
    cancel: '취소하고 기훈과 계속하기',
    ready: false,
  },
  {
    from: 'soeun',
    target: 'arca',
    targetCharacter: 'tarot',
    targetName: '타로마스터 아르카',
    reason: '같은 지점에서 망설일 때 카드 한 장으로 지금 마음을 정리',
    fit: '연습을 마치고 상담방으로 돌아와 선택을 망설일 때',
    intro: '계속 같은 데서 멈추는 거 보면, 카드 한 장으로 지금 내 마음부터 정리해 봐도 좋을 것 같아요! 아르카라는 타로마스터가 있는데, 같이 가 볼래요?',
    main: '아르카에게 타로 한 장 보기',
    condition: '자유 질문 최초 1장 무료 · 질문은 로그인 후 보내요',
    stay: '소영이랑 계속 이야기하기',
    send: '아르카에게 보내기',
    cancel: '취소하고 소영과 계속하기',
    ready: false,
  },
];
export const handoffOf = (from: string): Handoff | undefined => HANDOFFS.find((h) => h.from === from);
export const handoffByTarget = (target: unknown): Handoff | undefined => HANDOFFS.find((h) => h.target === target);
export const HANDOFF_NOTE = '다른 관점도 살펴볼까요? · 제안은 차감 없음';
export const handoffClosedLine = (targetName: string) => `${targetName} 제안을 닫았어요 · 이 고민으로는 다시 제안하지 않아요`;

/** 같은 고민 분류 (서버가 사용자 메시지마다 판단) */
export const WORRY_KINDS = ['same_worry', 'new_worry', 'small_talk', 'safety'] as const;
export type WorryKind = (typeof WORRY_KINDS)[number];
export interface WorryState {
  count: number;
  shown: boolean;
  declined: boolean;
  accepted: boolean;
  /** 대화 연습 제안: offered = 칩이 열려 있음, declined = 이 고민에서는 원하지 않음 (새 고민이면 지운다) */
  practice?: 'offered' | 'declined';
}
export const EMPTY_WORRY: WorryState = { count: 0, shown: false, declined: false, accepted: false };
export const HANDOFF_MIN_COUNT = 4;

/**
 * 이번 답변 뒤의 상태를 계산한다 (1.3.1 도식).
 *  - new_worry: 1로 초기화하고 제안 이력도 새 고민 기준으로 비운다 / same_worry: +1 / small_talk: 유지 / safety: 유지, 제안 중단
 *  - 열린 제안을 누르지 않고 메시지를 보냈으면 닫힌 것으로 기록한다 (closed)
 *  - 제안: 준비된 짝이 있고, (4회 이상 + 맥락이 맞음) 또는 직접 요청. 이 고민에서 이미 보였거나 닫았으면 다시 하지 않는다(직접 요청은 예외)
 */
export function nextWorry(prev: WorryState, input: { kind: WorryKind; fit: boolean; requested: boolean; first: boolean; ready: boolean }): { state: WorryState; offer: boolean; closed: boolean } {
  const closed = prev.shown && !prev.declined && !prev.accepted;
  let s: WorryState = closed ? { ...prev, declined: true } : { ...prev };
  if (input.first || input.kind === 'new_worry') s = { count: 1, shown: false, declined: false, accepted: false };
  else if (input.kind === 'same_worry') s = { ...s, count: s.count + 1 };
  if (input.kind === 'safety' || !input.ready) return { state: s, offer: false, closed };
  const offer = input.requested ? true : !s.shown && !s.declined && s.count >= HANDOFF_MIN_COUNT && input.fit;
  if (offer) s = { ...s, shown: true, declined: false, accepted: false };
  return { state: s, offer, closed: closed && !offer };
}
