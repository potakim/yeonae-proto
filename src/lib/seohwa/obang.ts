/**
 * 서화 오방기 (노션 서화 1.2.1). 대사는 모두 고정 문구다 — 모델을 부르지 않는다.
 * 색은 서버가 확정한다. 화면은 다섯 깃대의 자리만 고르게 하고, 색은 확정 전에 알 수 없다.
 */
export const OBANG_COLORS = ['blue', 'red', 'yellow', 'white', 'black'] as const;
export type ObangColor = (typeof OBANG_COLORS)[number];
export const isObangColor = (v: unknown): v is ObangColor => OBANG_COLORS.includes(v as ObangColor);

export const OBANG: Record<ObangColor, { title: string; reading: string; question: string; image: string }> = {
  blue: {
    title: '청기 · 동쪽',
    reading: '동쪽 청기가 나왔구나. 예부터 우환을 뜻하는 기라 해서 조심스레 보던 빛깔이지. 아직 오지도 않은 일로 겁부터 먹진 말게.',
    question: '자네, 무슨 일이 생길까 봐 제일 마음을 졸이고 있니?',
    image: '/seohwa/flag-blue.webp',
  },
  red: {
    title: '적기 · 남쪽',
    reading: '오냐, 남쪽 붉은 기가 나왔어. 재수굿에선 살림에 복이 든다 해서 이 기를 퍽 반겼지.',
    question: '자네한테 지금 반가운 소식 하나가 온다면, 어떤 소식이면 좋겠어?',
    image: '/seohwa/flag-red.webp',
  },
  yellow: {
    title: '황기 · 중앙',
    reading: '한가운데 황기를 뽑았구나. 집안 어른들, 그 윗대의 보살핌을 떠올리는 기야.',
    question: '자네가 집안 어른들한테 받은 정 중에, 자네 짝한테도 나눠주고 싶은 게 있니?',
    image: '/seohwa/flag-yellow.webp',
  },
  white: {
    title: '백기 · 서쪽',
    reading: '서쪽 흰 기로구나. 천신을 상징하는 기라, 예부터 이 기가 나오면 길하다 여겼지.',
    question: '자네, 마음속으로 잘되길 빌면서도 여태 입 밖에 못 낸 일이 뭐야?',
    image: '/seohwa/flag-white.webp',
  },
  black: {
    title: '흑기 · 북쪽',
    reading: '북쪽 검은 기가 나왔네. 옛날엔 꺼리던 기라지만, 이거 하나로 자네 앞날에 탈이 난다고 누가 그래. 오늘은 무리해서 밀어붙이는 일이 없는지 보자꾸나.',
    question: '자네가 잠시 멈추고 싶은데도 억지로 애쓰는 일이 있니?',
    image: '/seohwa/flag-black.webp',
  },
};

/**
 * 고민이 이미 확인된 경우 색의 뜻은 그대로 두고 두 번째 말풍선만 바꾼다 (노션 서화 1.2.1의 표).
 * 노션에 적힌 다섯 조합 가운데 상담 기억의 주제 코드로 가릴 수 있는 세 가지만 쓴다.
 * 적기·결혼 준비, 황기·양가와의 관계는 맞는 주제 코드가 없어 기본 질문을 쓴다. 표에 없는 조합도 기본 질문이다.
 */
export const OBANG_CONCERN_QUESTION: Partial<Record<ObangColor, Record<string, string>>> = {
  blue: { contact: '연락이 뜸해진 뒤로 자네 마음에 제일 걸렸던 일이 뭐였어?' },
  white: { reunion: '다시 인연이 닿는다면, 이번엔 둘 사이에 꼭 달라졌으면 하는 게 뭐야?' },
  black: { conflict: '싸움이 길어질 때 자네가 혼자 떠안고 있는 몫이 있니?' },
};
export const obangQuestion = (color: ObangColor, topic: string | null | undefined): string => (topic && OBANG_CONCERN_QUESTION[color]?.[topic]) || OBANG[color].question;

export const OBANG_LINES = {
  /** 02-A 자동 제안 */
  offer: '자네, 마음에 걸리는 일 하나만 속으로 짚어봐. 됐다 싶거든 이 다섯 자루 중 하나를 뽑아보게.',
  /** 02-B 나무통 */
  pick: '손이 가는 대로 하나 골라보게.',
  pickGuide: '마음이 가는 깃대 하나를 골라요',
  confirmTitle: '정말 이 깃발로 할까요?',
  confirmBody: '하루에 한 번만 뽑을 수 있어요. 뽑고 나면 다른 깃발로 바꿀 수 없어요.',
  /** 대화 중 직접 요청 */
  askToday: '오늘 오방기를 한 자루 뽑아보겠니?',
  already: '오늘은 이미 한 자루 뽑았구나. 내일 다시 뽑을 수 있어. 오늘 뽑은 기를 다시 볼까?',
} as const;
export const POLE_NAMES = ['첫 번째 깃대', '두 번째 깃대', '세 번째 깃대', '네 번째 깃대', '다섯 번째 깃대'] as const;

/** 한국 날짜 (yyyy-mm-dd). 하루 한 번의 기준 */
export const kstDate = (now: number | Date): string => new Date((typeof now === 'number' ? now : now.getTime()) + 9 * 3600_000).toISOString().slice(0, 10);

/** 보낸 문장이 오방기를 뽑겠다는 말인지. 뜻을 묻거나("무슨 뜻이야") 거절하는 말("뽑고 싶지 않아")은 아니다 */
export function asksObang(text: string): boolean {
  if (!/오방기|깃발|깃대/.test(text)) return false;
  if (/(뽑|하)(고|기)\s*싫|뽑고\s*싶지\s*않|안\s*뽑|뽑지\s*않|됐어|괜찮아요?$/.test(text)) return false;
  if (/무슨\s*뜻|뜻이\s*뭐|의미/.test(text)) return false;
  return /뽑|골라|해\s*보|볼래|돼\?|되나|할래/.test(text);
}

export interface ObangResult {
  color: ObangColor;
  slot: number;
  date: string;
}
export interface ObangStatus {
  /** 오늘 뽑은 결과 (없으면 null) */
  today: ObangResult | null;
  /** 이 방의 첫 질문 자리에 오방기를 제안할지 (오늘 안 뽑았고 배정값이 0~29) */
  offer: boolean;
}
