import { describe, expect, it } from 'vitest';
import { EMPTY_WORRY, HANDOFFS, HANDOFF_NOTE, handoffClosedLine, handoffOf, nextWorry } from '../../data/handoff';

describe('같은 고민 4회 → 특수기능 제안 (노션 최종기획안 1.3.1)', () => {
  it('짝과 문구는 노션 표 그대로다', () => {
    expect(HANDOFFS.map((h) => [h.from, h.target, h.main])).toEqual([
      ['hub-f', 'seohwa', '서화에게 재회운 물어보기'],
      ['seonghyun', 'detective', '진실우 탐정에게 카톡 분석 맡기기'],
      ['hub-m', 'mbti', '해인 선생님과 성향 차이 살펴보기'],
      ['soeun', 'arca', '아르카에게 타로 한 장 보기'],
    ]);
    expect(handoffOf('hub-f')).toMatchObject({ condition: '서화 첫 상담 5턴 무료 · 첫 답변은 로그인 없이', stay: '고은이랑 계속 이야기하기' });
    expect(handoffOf('hub-f')!.intro).toBe('같은 마음이 계속 맴도는 거 보니까, 둘 인연의 흐름 자체가 궁금한 것 같아. 사주로 인연을 봐주는 서화라는 분이 있는데, 한번 물어볼래?');
    expect(HANDOFF_NOTE).toBe('다른 관점도 살펴볼까요? · 제안은 차감 없음');
    expect(handoffClosedLine('무당 서화')).toBe('무당 서화 제안을 닫았어요 · 이 고민으로는 다시 제안하지 않아요');
  });

  it('위험 신호에는 제안하지 않고, 첫 메시지는 1부터 센다', () => {
    const base = { fit: true, requested: false, first: false, ready: true };
    expect(nextWorry(EMPTY_WORRY, { ...base, kind: 'same_worry', first: true }).state.count).toBe(1);
    expect(nextWorry({ ...EMPTY_WORRY, count: 9 }, { ...base, kind: 'safety' })).toMatchObject({ offer: false, state: { count: 9 } });
    expect(nextWorry({ ...EMPTY_WORRY, count: 3 }, { ...base, kind: 'same_worry' })).toMatchObject({ offer: true, state: { count: 4, shown: true } });
    expect(nextWorry({ ...EMPTY_WORRY, count: 3 }, { ...base, kind: 'same_worry', fit: false }).offer).toBe(false);
  });
});
