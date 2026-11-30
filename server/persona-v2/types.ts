/** 상담 캐릭터 ver.2 를 쓰는 페르소나 (기훈·고은·성현·소영) */
export const V2_IDS = ['hub-m', 'hub-f', 'seonghyun', 'soeun'] as const;
export type V2Id = (typeof V2_IDS)[number];
export const isV2Id = (v: unknown): v is V2Id => (V2_IDS as readonly unknown[]).includes(v);

/** 참고 원고 한 건 (노션 「참고 원고 · 서버 보관용 JSON」의 항목 그대로) */
export interface Episode {
  id: string;
  stage: string;
  situation: string;
  example_input: string;
  experience_owner: string;
  scene: string;
  reply_example: string;
}

/** 상담별 사례 상태. 프로토타입은 브라우저가 들고 있다가 매번 보낸다 (실서비스: 상담 세션 테이블) */
export interface EpisodeState {
  /** 예고만 한 사례 */
  teased: string[];
  /** 실제로 들려준 사례 */
  told: string[];
  /** 직전에 골랐지만 쓰지 않은 사례 (감사·작별 때 예고 후보) */
  pending: string | null;
}
export const EMPTY_EPISODE_STATE: EpisodeState = { teased: [], told: [], pending: null };
