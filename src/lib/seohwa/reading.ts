/**
 * 서화의 결과형 풀이 (노션 서화 1.5 「풀이별 요청과 결과」, 4절 「별도 집계」).
 *  - 오늘의 연애운: 매일 1회. 같은 날 다시 요청하면 그날의 결과를 다시 보여 준다.
 *  - 연애 성향 기본 분석: 최초 1회. 다시 요청하면 그 결과를 다시 보여 준다.
 * 둘 다 서화 상담 턴과 따로 센다. 추천 주제를 눌러 입력창에 채운 것만으로는 아무것도 쓰지 않고, 실제로 보낸 문장으로 판단한다.
 */
export type ReadingKind = 'daily' | 'profile';
export const READING_KINDS: readonly ReadingKind[] = ['daily', 'profile'];

/** 두 사람의 사주를 같이 봐 달라는 말이면 궁합이 먼저다 */
const COMPAT = /궁합|둘의 사주|두 사람.{0,8}(사주|같이 봐|맞는지)|우리 둘.{0,8}(사주|맞)/;
/** 기간을 정한 연애운(올해·이번 달 등)은 상담이다. '오늘'만 당일 콘텐츠다 */
const DAILY = /오늘(의)?\s*(연애\s*)?(운세|연애운)/;
const PROFILE = /연애\s*성향|연애\s*(스타일|타입)|성향\s*(분석|풀이|봐)/;

export function readingKindOf(text: string): ReadingKind | null {
  if (COMPAT.test(text)) return null;
  if (DAILY.test(text)) return 'daily';
  if (PROFILE.test(text)) return 'profile';
  return null;
}
/** 무료분을 쓴 뒤 바뀐 원국으로 다시 요청했을 때의 안내 (추가 이용은 로그인·결제가 붙은 뒤 연다) */
export const READING_FREE_USED: Record<ReadingKind, string> = {
  daily: '오늘의 무료 연애운은 이미 봤어요. 바뀐 생년월일로 다시 보는 추가 이용은 준비 중이에요. 내일은 바뀐 생년월일로 볼 수 있어요.',
  profile: '연애 성향 기본 분석의 무료 1회는 이미 썼어요. 바뀐 생년월일로 다시 보는 추가 이용은 준비 중이에요.',
};
export const READING_ASK: Record<ReadingKind, string> = { daily: '오늘의 연애운 봐줘', profile: '내 연애 성향 봐줘' };
