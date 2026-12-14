/**
 * 서화 결혼운 상세 풀이 (노션 서화 1.5.2 · 4절 「결혼운 이용량」).
 * 요약(시기·배우자 특징)은 일반 상담 1턴이다. 여기는 따로 고르는 상세 상품이다:
 * 상세 시기 5크레딧, 배우자 성격·직업·만남 장소·가족관계·갈등 각 4크레딧, 종합 저장형 리포트 15크레딧(이미 산 단품은 뺀다).
 */
export type MarriageItemId = 'timing' | 'personality' | 'job' | 'place' | 'family' | 'conflict' | 'money' | 'check';
export interface MarriageItem {
  id: MarriageItemId;
  no: string;
  group: (typeof MARRIAGE_GROUPS)[number];
  title: string;
  /** 단품 가격. null 이면 종합 리포트에서만 본다 */
  price: number | null;
}
export const MARRIAGE_GROUPS = ['결혼 시기', '배우자와의 만남', '결혼생활'] as const;
/** 항목 제목은 노션 1.5.2 표의 문구다. 세 묶음에 어느 항목이 들어가는지는 노션에 없어 앱이 나눴다 (기획 확인) */
export const MARRIAGE_ITEMS: readonly MarriageItem[] = [
  { id: 'timing', no: '①', group: '결혼 시기', title: '몇 년에 결혼할까?', price: 5 },
  { id: 'personality', no: '②', group: '배우자와의 만남', title: '배우자는 어떤 성격일까?', price: 4 },
  { id: 'job', no: '③', group: '배우자와의 만남', title: '배우자는 무슨 일을 할까?', price: 4 },
  { id: 'place', no: '④', group: '배우자와의 만남', title: '어디에서 만날까?', price: 4 },
  { id: 'family', no: '⑤', group: '결혼생활', title: '배우자 가족과 나는 어떨까?', price: 4 },
  { id: 'conflict', no: '⑥', group: '결혼생활', title: '배우자와 가장 안 맞는 부분은?', price: 4 },
  { id: 'money', no: '⑦', group: '결혼생활', title: '살림과 돈 관리는 어떻게 맞출까?', price: null },
  { id: 'check', no: '⑧', group: '결혼생활', title: '결혼 전에 무엇을 확인할까?', price: null },
];
export const MARRIAGE_FULL_PRICE = 15;
export const MARRIAGE_YEARS = 5;
export const isMarriageItem = (v: unknown): v is MarriageItemId => MARRIAGE_ITEMS.some((i) => i.id === v);
/** 종합 리포트 가격: 같은 조건으로 이미 산 단품 값을 뺀다 */
export const fullPriceAfter = (owned: readonly string[]): number => Math.max(0, MARRIAGE_FULL_PRICE - MARRIAGE_ITEMS.filter((i) => i.price !== null && owned.includes(i.id)).reduce((n, i) => n + (i.price ?? 0), 0));
/** 보낸 문장이 본인의 결혼운을 묻는가 (상세 풀이 안내를 붙일지) */
export const asksMarriage = (text: string): boolean => /결혼|혼인|배우자|시집|장가/.test(text);
/** 보낸 문장에서 먼저 펼칠 항목 */
export function marriageFocus(text: string): MarriageItemId {
  if (/성격|어떤 사람/.test(text)) return 'personality';
  if (/무슨 일|직업|일을 할/.test(text)) return 'job';
  if (/어디|만날|만나게/.test(text)) return 'place';
  if (/시댁|처가|가족|양가|명절/.test(text)) return 'family';
  if (/안 맞|갈등|싸우|다투/.test(text)) return 'conflict';
  if (/돈|살림|가사|저축/.test(text)) return 'money';
  if (/확인|결혼 전/.test(text)) return 'check';
  return 'timing';
}
export const MARRIAGE_LINES = {
  /** 노션 1.5.2 「연도 선정 기준」 4 */
  noYear: '지금 풀이로는 몇 년이라고 콕 집긴 어렵구나. 대신 자네가 어떤 사람과 살림을 꾸릴 때 편할지부터 보자.',
  login: '결혼운 상세 풀이를 보려면 로그인이 필요해요',
  /** 노션 유료 상품 BM 2절의 안내 대사 (원문 그대로. 호칭이 '네가'인 점은 기획 확인) */
  offer: '네가 궁금한 게 혼인할 때뿐이더냐? 어떤 사람과 인연이 닿을지, 함께 살면 무엇으로 부딪힐지도 궁금한 게지?',
  follow: ['이 해가 눈에 띄는 이유', '배우자와 갈등을 풀려면?'],
  counsel: '기훈과 결혼 준비 이야기하기',
} as const;

export interface MarriageEntry {
  text: string;
  /** 이 항목에 쓴 근거 (서버가 계산한 값에서 고른 것) */
  basis: string[];
}
export interface MarriageReport {
  period: string;
  baseDate: string;
  hourKnown: boolean;
  /** 혼인 논의의 근거가 있는 해 (최대 2개). 없으면 빈 배열 = 해를 좁히기 어려움 */
  years: number[];
  spouseLine: string;
  owned: MarriageItemId[];
  full: boolean;
  items: Partial<Record<MarriageItemId, MarriageEntry>>;
  paid: number;
}
