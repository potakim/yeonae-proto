import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import wrapped from '../../../server/knowledge/silwoo/system_prompt_v4.json';
import { SILWOO_SYSTEM, reportContext } from '../../../server/silwoo/prompt';
import { parseStats } from '../../../server/v1/silwoo';
import { KAKAO_TIER, SILWOO_LINES, comparableOf, fmtMinutes, tierOf } from '../kakao/silwoo';

describe('진실우 조사 기준 (노션 진실우 0.2·2.1)', () => {
  it('구간과 가격, 비교 가능 지표', () => {
    expect([tierOf(1), tierOf(2000), tierOf(2001), tierOf(10000), tierOf(10001), tierOf(30000), tierOf(30001)]).toEqual(['small', 'small', 'normal', 'normal', 'deep', 'deep', 'oversized']);
    expect([KAKAO_TIER.small.price, KAKAO_TIER.normal.price, KAKAO_TIER.deep.price]).toEqual([2, 4, 8]);
    const r = (a: number, b: number) => ({ me: { n: a, medianMin: 1 }, them: { n: b, medianMin: 1 } });
    expect(comparableOf({ starts: { me: 3, them: 2 }, replies: r(10, 10) })).toEqual(['starts', 'reply']);
    expect(comparableOf({ starts: { me: 2, them: 2 }, replies: r(10, 9) })).toEqual([]);
    expect([fmtMinutes(null), fmtMinutes(21), fmtMinutes(125)]).toEqual(['자료 부족', '21분', '2시간 5분']);
  });
  it('고정 대사는 노션 0.4 의 문장이다', () => {
    expect(SILWOO_LINES.greeting).toBe('흠, 고객님. 탐정 진실우입니다. 누가 먼저 연락했는지, 답장은 얼마나 걸렸는지 카톡에 남은 단서로 살펴드릴게요.');
    expect(SILWOO_LINES.found(6200)).toBe('흠, 고객님. 자료가 제법 묵직한데요? 확인해 보니 메시지가 6,200개나 있네요.');
    expect(SILWOO_LINES.price(4)).toBe('고객님, 상시가 4크레딧이면 조사부터 분석 리포트까지 싹 다 해드릴게요. 바로 조사 들어갈까요?');
    expect(SILWOO_LINES.done).toBe('고객님, 조사 결과가 나왔습니다. 먼저 연락한 횟수부터 같이 살펴볼까요?');
  });
  it('프롬프트는 내려받은 원문 그대로이고, report_context 는 표본이 부족한 지표에 비율 대신 이유를 넣는다', () => {
    expect(wrapped.text).toBe(readFileSync('server/knowledge/silwoo/system_prompt_v4.txt', 'utf8'));
    expect(SILWOO_SYSTEM.startsWith(wrapped.text)).toBe(true);
    const s = parseStats({ period: { from: '2026-11-01', to: '2026-11-30', days: 30 }, valid: 300, excluded: {}, messages: { me: 150, them: 140 }, starts: { me: 2, them: 1 }, replies: { me: { n: 30, medianMin: 4 }, them: { n: 30, medianMin: 20 } }, questions: { me: 10, them: 5 }, lastMessage: { me: 1, them: 1 } })!;
    const ctx = reportContext('id', s, null);
    const starts = ctx.metrics.find((m) => m.id === 'starts') as Record<string, unknown>;
    expect(starts.customer_pct).toBeUndefined();
    expect(String(starts.note)).toContain('자료 부족');
    expect(ctx.metrics.find((m) => m.id === 'reply')).toMatchObject({ customer_median_min: 4, partner_median_min: 20 });
  });
});
