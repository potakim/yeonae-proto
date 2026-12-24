import { describe, expect, it } from 'vitest';
import { handleChat } from '../../../api/chat';
import { coreReadings, fewShotFor, recentEdges } from '../../../server/seohwa/prompt';
import system from '../../../server/knowledge/seohwa/system_prompt.json';
import { ARCA_SYSTEM, ARCA_SYSTEM_NEXT, arcaSystemOf } from '../../../server/arca/prompt';
import type { CallModel } from '../../../server/llm';
import { parseBirth, safeSaju } from '../../../server/birth';
import { toLlmPayload } from '../saju';

const birth = { year: 1990, month: 5, day: 20, hour: 14, minute: 30, isLunar: false, isLeapMonth: false, gender: 'female', longitude: 127, timeStandard: 'kst', dayBoundary: 'midnight' };
const reply = { category: 'normal', focus: 'x', memo: { situation: '모름', concern: '', partner: '', facts: [], pref: '' }, reply: '자네는 그런 편이야.', card: 'none', evidence: [] };

/** 모델에 넘긴 시스템 메시지를 잡아 둔다 */
const capture = () => {
  const seen: string[] = [];
  const call: CallModel = async (a) => {
    seen.push(a.system);
    return { text: JSON.stringify(reply), stop: 'end_turn', usage: { input: 1, output: 1 } } as never;
  };
  return { seen, call };
};
const ask = (env: Record<string, string>, call: CallModel, variant?: string) =>
  handleChat(new Request('http://x/api/chat', { method: 'POST', headers: { 'content-type': 'application/json', 'x-access-code': 'c' }, body: JSON.stringify({ character: 'seohwa', birth, messages: [{ role: 'user', content: '싸우면 저만 계속 말해요' }], ...(variant ? { variant } : {}) }) }), { env: { INTERPRET_ACCESS_CODE: 'c', ANTHROPIC_API_KEY: 'k', ...env }, callModel: call });

describe('품질 후보 구성 (variant: next) — 시험 서버의 비교 도구 전용', () => {
  it('서화: 일간·일지·월지의 풀이 원문을 고르고, 본보기는 단계·주제에 맞는 것만 최대 3개', () => {
    const saju = toLlmPayload(safeSaju(parseBirth(birth)), { year: 2026, month: 12, day: 24 });
    const core = coreReadings(saju);
    expect(core.map((c) => c.position)).toEqual(['일간', '일지', '월지']);
    for (const c of core) expect(c.reading.length).toBeGreaterThan(10);
    const picked = fewShotFor(system.few_shot, 'first_answer', 'reunion') as { stage: string; topic?: string }[];
    expect(picked.length).toBeLessThanOrEqual(3);
    expect(picked[0].topic).toBe('reunion');
    expect(picked.every((f) => f.stage === 'first_answer')).toBe(true);
    // 본보기가 없는 단계는 일반 상담 본보기 두 개로 말투를 잡는다
    const voice = fewShotFor(system.few_shot, 'daily', null) as { stage: string; topic?: string }[];
    expect(voice).toHaveLength(2);
    expect(voice.every((f) => (f.stage === 'first_answer' || f.stage === 'follow_up') && !f.topic)).toBe(true);
  });
  it('되풀이 막기: 직전 답 최대 3개의 첫 구절과 끝맺음만 넘긴다 (화면 고정 대사는 뺀다)', () => {
    const h = [1, 2, 3, 4].flatMap((i) => [{ role: 'user' as const, content: `q${i}` }, { role: 'assistant' as const, content: `그래, 자네 ${i}번째 얘기는 이렇게 보이는구나. 그 사람이 뭘 달리 하던가?` }]);
    const e = recentEdges(h, []);
    expect(e).toHaveLength(3);
    expect(e[2].opening).toContain('4번째'.slice(0, 1));
    expect(e[0].ending.endsWith('하던가?')).toBe(true);
    expect(recentEdges([{ role: 'assistant', content: '고정' }], ['고정'])).toEqual([]);
  });
  it('시험용 로그인이 켜진 서버에서만 후보 구성을 받는다. 그 밖에는 variant 를 보내도 지금 구성 그대로다', async () => {
    const a = capture();
    await ask({ DEV_LOGIN: '1' }, a.call, 'next');
    expect(a.seen[0]).toContain('core_readings');
    expect(a.seen[0]).toContain('품질 후보 구성에서만');
    const b = capture();
    await ask({}, b.call, 'next');
    expect(b.seen[0]).not.toContain('core_readings');
    const c = capture();
    await ask({ DEV_LOGIN: '1' }, c.call);
    expect(c.seen[0]).not.toContain('core_readings');
    // 후보 구성은 본보기를 줄인다 → 시스템 메시지의 본보기 수가 다르다
    expect((a.seen[0].match(/"stage":"marriage"/g) ?? []).length).toBe(0);
    expect((c.seen[0].match(/"stage":"marriage"/g) ?? []).length).toBeGreaterThan(0);
  });
  it('아르카: 후보 구성은 노션의 확정 예시를 본보기로 싣고, 카드 이름으로 시작하라는 규칙을 뺀다', () => {
    expect(arcaSystemOf(null)).toBe(ARCA_SYSTEM);
    expect(arcaSystemOf('next')).toBe(ARCA_SYSTEM_NEXT);
    expect(ARCA_SYSTEM).toContain('그 카드 이름으로 시작한다');
    expect(ARCA_SYSTEM_NEXT).not.toContain('그 카드 이름으로 시작한다');
    expect(ARCA_SYSTEM_NEXT).toContain('잔에서 얼굴을 내민 물고기처럼');
    expect(ARCA_SYSTEM_NEXT).toContain('저울의 두 접시');
  });
});

describe('아르카 노션 자료 (조합 원고 1,872개 · 기본 의미 156개)', () => {
  it('78장 모두에 12별자리의 정·역방향 원고와 기본 의미가 있다', async () => {
    const { TAROT_DECK } = await import('../../data/tarot/cards');
    const d = (await import('../../../server/knowledge/arca/notion_data_261224.json')).default as unknown as { signs: string[]; meanings: Record<string, { upright: string; reversed: string }>; combos: Record<string, Record<string, { upright: string; reversed: string }>> };
    expect(d.signs).toHaveLength(12);
    let n = 0;
    for (const name of TAROT_DECK) {
      expect(d.meanings[name]?.upright && d.meanings[name]?.reversed, name).toBeTruthy();
      for (const sign of d.signs) {
        expect(d.combos[name]?.[sign]?.upright && d.combos[name]?.[sign]?.reversed, `${name} ${sign}`).toBeTruthy();
        n += 2;
      }
    }
    expect(n).toBe(1872);
  });
  it('후보 구성의 요청: 카드마다 그림·상징 원고를 붙이고, 태양궁을 알 때만 조합 원고를 붙인다', async () => {
    const { arcaUserMessageNext, cardsOf } = await import('../../../server/arca/prompt');
    const cards = cardsOf([{ id: 37, reversed: false }], 'question');
    const plain = arcaUserMessageNext({ product: 'question', cards, parts: ['관심이 있는 걸까요?'] });
    expect(plain).toContain('"symbol":"마주 선 두 사람이');
    expect(plain).not.toContain('zodiac_reading');
    const withSign = arcaUserMessageNext({ product: 'question', cards, parts: ['관심이 있는 걸까요?'], zodiac: '게자리' });
    expect(withSign).toContain('"zodiac":"게자리"');
    expect(withSign).toContain('zodiac_reading');
    expect(arcaUserMessageNext({ product: 'question', cards, parts: ['x'], zodiac: '없는자리' })).toContain('"zodiac":null');
  });
});
