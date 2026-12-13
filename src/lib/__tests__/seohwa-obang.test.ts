import { describe, expect, it } from 'vitest';
import { OBANG, OBANG_COLORS, OBANG_LINES, asksObang, kstDate } from '../seohwa/obang';

describe('오방기 문구와 판정 (노션 서화 1.2.1)', () => {
  it('다섯 색의 제목·풀이·질문이 노션 그대로 있다', () => {
    expect(OBANG_COLORS).toHaveLength(5);
    expect(OBANG.blue.title).toBe('청기 · 동쪽');
    expect(OBANG.black.reading).toContain('이거 하나로 자네 앞날에 탈이 난다고 누가 그래');
    expect(OBANG.white.question).toBe('자네, 마음속으로 잘되길 빌면서도 여태 입 밖에 못 낸 일이 뭐야?');
    for (const c of OBANG_COLORS) expect(`${OBANG[c].reading}${OBANG[c].question}`).not.toMatch(/죽|사고|이별|부적|다시 뽑/);
    expect(OBANG_LINES.confirmTitle).toBe('정말 이 깃발로 할까요?');
  });
  it('뽑겠다는 말만 뽑기 요청이다. 뜻을 묻거나 거절하는 말은 아니다', () => {
    for (const t of ['오방기 뽑기도 돼?', '나도 깃발 뽑아 보고 싶어', '오방기 한번 해볼래']) expect(asksObang(t)).toBe(true);
    for (const t of ['어제 뽑은 청기는 무슨 뜻이야?', '오방기 뽑고 싶지 않아', '깃발은 무슨 뜻이야', '재회운', '뽑아볼래요']) expect(asksObang(t)).toBe(false);
  });
  it('하루의 기준은 한국 날짜', () => {
    expect(kstDate(Date.UTC(2026, 11, 13, 14, 59))).toBe('2026-12-13');
    expect(kstDate(Date.UTC(2026, 11, 13, 15, 0))).toBe('2026-12-14');
  });
});
