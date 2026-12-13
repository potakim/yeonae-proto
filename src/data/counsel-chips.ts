/**
 * 일반 상담방의 고민 칩 (노션 최종기획안 4.2 · 상담사별 문서). 한 번에 3개.
 * 누르면 입력창에 문구만 채운다. 보내기는 사용자가 누른다.
 * 맥락 맞춤 재방문 칩(예: "지난번에 정한 걸 해봤어요")은 상담 기억이 켜져 있고 관련 기록이 있을 때만 쓰므로,
 * 상담 기억 기능이 들어오기 전까지는 재방문에 일반형 3개를 보여 준다.
 */
export const FIRST_CHIPS: Record<string, string[]> = {
  'hub-f': ['내 마음을 잘 모르겠어', '아직도 그 사람이 생각나', '그냥 내 얘기 좀 들어줘'],
  'hub-m': ['반복되는 문제를 해결하고 싶어', '헤어지는 게 맞을까요?', '어떻게 화해해야 할까요?'],
  soeun: ['뭐라고 말을 꺼낼까요?', '먼저 연락해도 될까요?', '답장을 도와줘'],
  seonghyun: ['그 사람 행동이 이해가 안 돼요', '나만 애쓰는 것 같아요', '이 말이 무슨 뜻일까요?'],
};
export const REVISIT_CHIPS = ['다른 고민이 생겼어요', '마음을 정리하고 싶어요', '어떻게 말할까요?'];

/** revisit: 이 상담사와 예전에 이야기한 적이 있는가 */
export function counselChips(personaId: string, revisit: boolean): string[] {
  const first = FIRST_CHIPS[personaId];
  if (!first) return [];
  return revisit ? REVISIT_CHIPS : first;
}
