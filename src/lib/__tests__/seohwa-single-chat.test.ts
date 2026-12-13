/** 서화 채팅 하나 (노션 서화 IA·1.2·1.3, 2026-12-13) — 화면은 브라우저에서 확인하고 여기서는 규칙만 고정한다 */
import { describe, expect, it } from 'vitest';
import { SEOHWA_LINES, SEOHWA_TOPICS, asksCompat } from '../../pages/SeohwaPage';
import { byId } from '../../data/characters';

describe('서화 고정 대사와 추천 주제', () => {
  it('첫인사·재방문·생년월일·고민 질문 문구는 노션 그대로', () => {
    expect(SEOHWA_LINES.first).toBe('그래, 올 줄 알았어.');
    expect(SEOHWA_LINES.again).toBe('또 왔구나.');
    expect(SEOHWA_LINES.birth).toBe('신령님께서 자네 생년월일을 물어보시네.');
    expect(SEOHWA_LINES.ask).toBe('고민이 많지? 우선 가장 괴로운 것부터 말해봐.');
  });
  it('추천 주제 7개', () => {
    expect([...SEOHWA_TOPICS]).toEqual(['재회운', '새 인연운', '도화·매력', '결혼운 보기', '오늘의 연애운', '내 사주 다시 보기', '궁합 보기']);
  });
  it('궁합은 전송한 문장으로 판단한다', () => {
    for (const t of ['궁합 보기', '그 사람과 궁합을 보고 싶어요', '둘의 사주도 같이 봐줘', '우리 둘 사주가 맞는지 궁금해']) expect(asksCompat(t)).toBe(true);
    for (const t of ['재회운', '요즘 연애운이 궁금해요', '그 사람 마음이 궁금해']) expect(asksCompat(t)).toBe(false);
  });
  it('프로필에 궁합 화면으로 바로 가는 버튼이 없다', () => {
    expect(byId('saju-master')!.extra).toBeUndefined();
  });
});
