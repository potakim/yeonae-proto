/**
 * 고민 버튼 → 참고 사례 id (노션 ver.2 「고민 버튼에는 원고의 ID를 미리 연결한다」).
 *
 * 프로필 화면의 고민 카드 문구가 첫 메시지로 그대로 들어오면 연결된 사례를 고른다.
 * 노션에는 버튼별 id 가 아직 없어서, 문구와 상황 제목이 분명히 겹치는 것만 임시로 연결했다 (기획 확인 필요).
 * 연결이 없는 버튼은 자유 입력과 같은 방식으로 고른다.
 */
import type { V2Id } from './types.js';

export const PINS: Record<V2Id, Record<string, string>> = {
  'hub-m': {
    '서운한 걸 어떻게 말하죠?': 'kh-25', // ⑱ 서운한 걸 말하면 상대가 비난으로 받아들인다
  },
  'hub-f': {
    '나만 먼저 연락하는 것 같아요': 'ge-08', // 늘 먼저 보내던 안부
    '싸우지 않고 마음을 전하고 싶어요': 'ge-24', // 작은 서운함을 말할 용기
  },
  seonghyun: {
    '연락이 줄었는데 마음이 식었을까요?': 'sh-04', // 연락 빈도와 답장 속도를 두고 호감의 크기를 판단함
  },
  soeun: {},
};

export const pinFor = (id: V2Id, firstUserText: string): string | null => PINS[id][firstUserText.trim()] ?? null;
