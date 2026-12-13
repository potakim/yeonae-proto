import { describe, expect, it } from 'vitest';
import { PHASE_IDS, moonAge, phaseAt, phaseOfKstDay } from '../seohwa/moon';
import { BRANCHES, fixTone, seohwaOpening } from '../../../server/seohwa/opening';
import rules from '../../../server/knowledge/seohwa/lunar_phase_rules.json';
import readings from '../../data/seohwa/char-readings.json';

describe('달 위상 (평균 삭망월 근사)', () => {
  it('일식이 있던 날은 삭, 월식이 있던 날은 망이다', () => {
    expect(phaseAt(Date.UTC(2024, 3, 8, 18))).toBe('new_moon'); // 2024-04-08 개기일식
    expect(phaseAt(Date.UTC(2026, 7, 12, 18))).toBe('new_moon'); // 2026-08-12 개기일식
    expect(phaseAt(Date.UTC(2000, 0, 21, 5))).toBe('full_moon'); // 2000-01-21 개기월식
    expect(phaseAt(Date.UTC(2025, 8, 7, 18))).toBe('full_moon'); // 2025-09-07 개기월식
  });
  it('한 주기 동안 여덟 단계를 순서대로 지난다', () => {
    const start = Date.UTC(2026, 7, 12, 18);
    const seen: string[] = [];
    for (let d = 0; d < 30; d++) {
      const p = phaseAt(start + d * 86_400_000);
      if (seen[seen.length - 1] !== p) seen.push(p);
    }
    expect(seen.slice(0, 8)).toEqual([...PHASE_IDS]);
    const age = moonAge(start);
    expect(Math.min(age, 29.530588853 - age)).toBeLessThan(1.5); // 평균값이라 실제 삭과 반나절쯤 어긋난다
  });
  it('한국 날짜 하루 동안은 같은 위상이다', () => {
    const day = Date.UTC(2026, 11, 13, 15, 0); // 한국 12-14 00:00
    expect(phaseOfKstDay(day)).toBe(phaseOfKstDay(day + 23.9 * 3600_000));
  });
});

describe('서화 첫마디와 달 인사 (노션 서화 6.4)', () => {
  const at = Date.UTC(2026, 11, 13, 3);
  it('규칙 파일: 위상 8개 × 일지 12개 = 96개 조합이 모두 있다', () => {
    expect(rules.phases.map((p) => p.phase_id)).toEqual([...PHASE_IDS]);
    for (const p of rules.phases) for (const b of BRANCHES) expect((p.day_branches as Record<string, { moon_line: string }>)[b].moon_line.length).toBeGreaterThan(8);
  });
  it('첫 방문은 "그래, 올 줄 알았어." + 일지에 맞는 달 문구', () => {
    const r = seohwaOpening(at, 'first', '午', 'full_moon');
    expect(r.lines[0]).toBe('그래, 올 줄 알았어.');
    expect(r.lines[1]).toBe(fixTone(rules.phases[4].day_branches['午'].moon_line));
    expect(r.phase).toBe('full_moon');
  });
  it('일지를 모르면 위상의 기본 달 문구, 위상을 모르면 첫마디만', () => {
    expect(seohwaOpening(at, 'first', null, 'full_moon').lines).toEqual(['그래, 올 줄 알았어.', '오늘은 달이 가득 찼네.']);
    expect(seohwaOpening(at, 'return', '午', null)).toEqual({ lines: ['또 왔구나.'], phase: null });
  });
  it('재방문: 달 문구가 "구나"로 끝나면 첫마디를 "또 왔네."로 바꾼다', () => {
    expect(seohwaOpening(at, 'return', null, 'new_moon').lines).toEqual(['또 왔네.', '달이 새 주기를 시작했구나.']);
    expect(seohwaOpening(at, 'return', null, 'full_moon').lines).toEqual(['또 왔구나.', '오늘은 달이 가득 찼네.']);
  });
  it('말투: 문장 끝의 "~렴"을 "~자"로 맞춘다. 96개 중 "렴"으로 끝나는 문구가 남지 않는다', () => {
    expect(fixTone('조용히 마음이 놓이는 순간도 눈여겨보렴.')).toBe('조용히 마음이 놓이는 순간도 눈여겨보자.');
    for (const p of PHASE_IDS) for (const b of BRANCHES) expect(seohwaOpening(at, 'first', b, p).lines[1]).not.toMatch(/렴[.!]?$/);
  });
});

describe('원국 글자 풀이 문구 (노션 「글자와 자리별 서비스 문구」)', () => {
  it('천간 10자·지지 12자, 글자마다 공통 뜻 1개와 자리별 4개 = 110개', () => {
    expect(Object.keys(readings.stems).join('')).toBe('甲乙丙丁戊己庚辛壬癸');
    expect(Object.keys(readings.branches).join('')).toBe('子丑寅卯辰巳午未申酉戌亥');
    let n = 0;
    for (const v of Object.values(readings.stems)) {
      expect(Object.keys(v.positions)).toEqual(['연간', '월간', '일간', '시간']);
      n += 1 + Object.values(v.positions).filter(Boolean).length;
      expect(v.common.length).toBeGreaterThan(10);
    }
    for (const v of Object.values(readings.branches)) {
      expect(Object.keys(v.positions)).toEqual(['연지', '월지', '일지', '시지']);
      n += 1 + Object.values(v.positions).filter(Boolean).length;
    }
    expect(n).toBe(110);
    // 발음이 같은 辛(신금·천간)과 申(신금·지지)은 한자로 구분된다
    expect(readings.stems['辛'].name).toBe('신금');
    expect(readings.branches['申'].name).toBe('신금');
    expect(readings.stems['辛'].common).not.toBe(readings.branches['申'].common);
  });
});
