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

describe('진실우: 노션 전체 대조 보정 (2026-12-14)', () => {
  it('지표의 뜻·세는 기준을 묻는 말은 정해 둔 설명으로 답한다 (무료). 기록을 해석해 달라는 말은 아니다', async () => {
    const { definitionOf } = await import('../kakao/silwoo');
    expect(definitionOf('중앙값이 뭐예요?')).toContain('가운데 값');
    expect(definitionOf('선톡은 어떻게 세요?')).toContain('6시간');
    expect(definitionOf('물음표 메시지는 무슨 뜻이에요')).toContain('물음표');
    expect(definitionOf('상대방 답장이 늦은 편인가요?')).toBeNull();
    expect(definitionOf('선톡은 왜 제가 더 많아요?')).toBeNull();
    expect(definitionOf('요즘 연락이 줄었을까요?')).toBeNull();
  });
  it('기간 비교: 최근 7일과 직전 7일, 두 구간 모두 기준을 채운 지표만', async () => {
    const { recentOf, pct1 } = await import('../kakao/silwoo');
    const span = (from: string, to: string, s: [number, number], n: [number, number]) => ({ from, to, messages: { me: 40, them: 40 }, initiations: { me: s[0], them: s[1] }, replies: { me: { n: n[0], medianMin: 5 }, them: { n: n[1], medianMin: 12 } } });
    const both = recentOf({ recent: { last: span('2026-11-24', '2026-11-30', [3, 2], [12, 11]), prev: span('2026-11-17', '2026-11-23', [4, 4], [10, 9]) } });
    expect(both?.metrics).toEqual(['starts']); // 직전 구간의 답장 표본이 9건이라 답장은 견주지 않는다
    expect(both?.prev.replies.them.medianMin).toBeNull();
    expect(recentOf({ recent: { last: span('2026-11-24', '2026-11-30', [1, 1], [3, 3]), prev: span('2026-11-17', '2026-11-23', [4, 4], [10, 10]) } })).toBeNull();
    expect(recentOf({ recent: null })).toBeNull();
    expect(pct1(7, 44)).toBe(15.9);
    const base = { period: { from: '2026-11-01', to: '2026-11-30', days: 30 }, valid: 400, excluded: { others: 0, deleted: 0, noTime: 0 }, messages: { me: 200, them: 200 }, starts: { me: 12, them: 9 }, replies: { me: { n: 60, medianMin: 4 }, them: { n: 55, medianMin: 20 } }, questions: { me: 30, them: 10 }, lastMessage: { me: 5, them: 6 } };
    const sp = (from: string, to: string) => ({ from, to, messages: { me: 40, them: 40 }, starts: { me: 3, them: 3 }, replies: { me: { n: 12, medianMin: 5 }, them: { n: 11, medianMin: 30 } } });
    const ok = parseStats({ ...base, recent: { last: sp('2026-11-24', '2026-11-30'), prev: sp('2026-11-17', '2026-11-23'), metrics: ['starts', 'reply'] } });
    expect(ok?.recent?.metrics).toEqual(['starts', 'reply']);
    const ctx = reportContext('id', ok!, null);
    expect(ctx.comparison_verified).toBe(true);
    expect(ctx.comparison_periods.map((p) => p.label)).toEqual(['직전 7일', '최근 7일']);
    // 분석 기간 밖의 구간이나 전체보다 큰 숫자는 비교만 버린다
    expect(parseStats({ ...base, recent: { last: sp('2026-11-24', '2026-12-05'), prev: sp('2026-11-17', '2026-11-23') } })?.recent).toBeNull();
    expect(reportContext('id', parseStats(base)!, null).comparison_verified).toBe(false);
  });
  it('기기 집계: 분석 기간이 14일 이상일 때만 두 구간을 만든다', async () => {
    const { buildReport } = await import('../kakao/report');
    const msgs = Array.from({ length: 20 }, (_, d) => [
      { date: `2026-11-${String(d + 1).padStart(2, '0')}`, time: '09:00', speaker: 'A', text: '좋은 아침' },
      { date: `2026-11-${String(d + 1).padStart(2, '0')}`, time: '09:05', speaker: 'B', text: '응 잘 잤어?' },
    ]).flat();
    const r = buildReport(msgs as never, { me: 'A', them: 'B', gapHours: 6 });
    expect(r?.recent?.last).toMatchObject({ from: '2026-11-14', to: '2026-11-20', messages: { me: 7, them: 7 } });
    expect(r?.recent?.prev).toMatchObject({ from: '2026-11-07', to: '2026-11-13' });
    const short = buildReport(msgs.slice(0, 20) as never, { me: 'A', them: 'B', gapHours: 6 });
    expect(short?.recent).toBeNull();
  });
});
