/**
 * 이용 조건의 숫자와 로그인 안내 문구 (노션 서화 4절, 기능 연애상담 BM). 화면과 서버가 같은 값을 쓴다.
 * 금액은 서버가 확정한다. 화면의 숫자는 안내용이다.
 */
/** 기본 궁합: 계정 최초 1회 무료, 이후 5크레딧 */
export const COMPAT_PRICE = 5;
/** 디지털 부적: 계정 최초 1회 무료, 이후 신규 발급당 2크레딧 */
export const TALISMAN_PRICE = 2;
/** 연습방 상대 노트: 방별 최초 확정 2크레딧, 변경 저장 1크레딧 */
export const NOTE_CONFIRM_PRICE = 2;
export const NOTE_EDIT_PRICE = 1;

/** 로그인 안내 시트의 자리별 문구 (노션 서화 4절 「로그인 안내와 버튼」 등) */
export const LOGIN_LINES = {
  reading: '로그인하면 사주 풀이를 무료로 볼 수 있어요.',
  compat: '로그인하면 첫 궁합 풀이를 무료로 볼 수 있어요.',
  talisman: '부적을 발급하려면 로그인이 필요해요. 첫 부적은 무료예요.',
} as const;
export const LOGIN_ACTIONS = { reading: '토스로 로그인하기', compat: '무료로 궁합 보기' } as const;
