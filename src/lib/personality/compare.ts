/**
 * 이해인 선생님 · 두 사람의 성향 비교 (노션 유료 상품 BM 4절).
 * 제공 범위: 연락 빈도 · 애정 표현 · 갈등 대처 방식의 차이와 대화 예시. 6크레딧.
 * 상대는 검사하지 않는다: 사용자가 적은 관찰로만 다루고 상대의 유형을 확정하지 않는다.
 */
export const COMPARE_ITEMS = [
  { id: 'contact', title: '연락 빈도', ask: '상대는 연락을 얼마나, 어떻게 하는 편인가요?' },
  { id: 'affection', title: '애정 표현', ask: '상대는 좋아하는 마음을 어떻게 표현하나요?' },
  { id: 'conflict', title: '갈등 대처 방식', ask: '다투거나 서운할 때 상대는 어떻게 하나요?' },
] as const;
export type CompareItemId = (typeof COMPARE_ITEMS)[number]['id'];
export const isCompareItem = (v: unknown): v is CompareItemId => COMPARE_ITEMS.some((i) => i.id === v);
export const COMPARE_PRICE = 6;
export const COMPARE_MAX = 200;
export const COMPARE_LINES = {
  /** 노션의 결과 예시 대사 */
  example: '한 분은 연락을 자주 주고받을 때, 다른 한 분은 함께 있는 시간에 집중할 때 애정을 느끼는 편이에요. 이런 차이가 다툼으로 이어질 때 어떤 말을 건네면 좋을지 살펴볼까요?',
  /** 노션의 선택지 */
  buy: '두 사람의 성향 비교하기',
  back: '기본 결과 다시 보기',
  login: '성향 비교를 보려면 로그인이 필요해요',
} as const;
export interface CompareEntry {
  id: CompareItemId;
  /** 두 사람의 차이 */
  difference: string;
  /** 건넬 수 있는 말 예시 */
  example: string;
}
export interface CompareResult {
  id: string;
  /** type: 내 검사 결과와 상대 관찰을 비교 · behavior: 유형이 뚜렷하지 않아 적어 준 행동 중심으로 */
  mode: 'type' | 'behavior';
  items: CompareEntry[];
  closing: string;
  charged: number;
}
