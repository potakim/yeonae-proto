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

/**
 * 아르카 타로 (노션 아르카 3절): 오늘의 연애운은 매일 1장 무료, 자유 질문은 계정 최초 1장 무료·추가 1장 2크레딧,
 * 3장 6크레딧, 5장 10크레딧, 같은 질문 확장 4크레딧. 후속 채팅은 최초 5턴 무료, 이후 1턴 1크레딧 (서화와 따로 센다).
 * 멤버십(실버·골드) 이용권은 구독이 붙은 뒤에 더한다.
 */
export const TAROT_PRICE = { daily: 0, question: 2, heart: 6, contact: 6, choice: 6, three: 6, five: 10, extend: 4 } as const;
export const TAROT_FOLLOW_FREE = 5;
export const TAROT_FOLLOW_PRICE = 1;

/** 로그인 안내 시트의 자리별 문구 (노션 서화 4절 「로그인 안내와 버튼」 등) */
export const LOGIN_LINES = {
  reading: '로그인하면 사주 풀이를 무료로 볼 수 있어요.',
  compat: '로그인하면 첫 궁합 풀이를 무료로 볼 수 있어요.',
  talisman: '부적을 발급하려면 로그인이 필요해요. 첫 부적은 무료예요.',
  /** 노션 아르카 1.1 「로그인(07-3)」 */
  tarot: '질문을 보내려면 토스 로그인이 필요해요',
  /** 노션 서화 4절: 첫 답변 이후 두 번째 상담 전송 */
  seohwaChat: '로그인하면 서화와 계속 이야기할 수 있어요. 남은 4번의 상담은 무료예요.',
} as const;
export const LOGIN_ACTIONS = { reading: '토스로 로그인하기', compat: '무료로 궁합 보기', seohwaChat: '무료 상담 이어가기' } as const;

/**
 * 일반 상담 턴 (노션 일반 연애상담 BM 2.1): 비로그인 공용 5턴·상담사 변경 1회, 회원 상담사별 전용 4턴 + 최초 공용 3턴,
 * 가입 다음 날부터 매일 공용 3턴, 소진 뒤 1턴 1크레딧. 보상 광고와 멤버십 턴은 광고·구독 연동 뒤에 더한다.
 */
export const TURNS = { anon: 5, dedicated: 4, shared: 3, daily: 3, price: 1 } as const;
/** 서화 자유 상담: 일반 상담과 별도로 최초 5턴 (비로그인 첫 답변 포함), 이후 1턴 1크레딧 */
export const SEOHWA_TURNS = 5;
/** 노션 최종기획안 1.3 「비로그인 5번째 답변 후」 */
export const TURNS_LOGIN_LINE = '로그인하면 더 많은 채팅을 나눌 수 있어요';

/** 이해인 선생님 자유 상담: 계정 최초 3턴, 이후 1턴 1크레딧 (일반 상담과 따로). 성향 비교(6크레딧)와 멤버십 턴은 연동 뒤 */
export const HAEIN_TURNS = 3;
/** 자유 상담을 보낼 때의 로그인 안내 (노션에 문구가 없어 임시) */
export const HAEIN_LOGIN_LINE = '선생님께 질문을 보내려면 토스 로그인이 필요해요';
export const HAEIN_SAVE_LOGIN_LINE = '결과를 저장하려면 토스 로그인이 필요해요';
