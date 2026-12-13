import { describe, expect, it } from 'vitest';
import { EMPTY_MEMO, chatSystem, safetyNote } from '../ai/chat';
import { PARTNER_BIRTH_UNKNOWN, sajuSection } from '../ai/saju-chat';
import { PERSONAS } from '../ai/personas';
import { handleChat } from '../../../api/chat';

describe('10차 서화 2 — 안내 문장은 사용자가 말한 상황에 맞는 것만 (2026-12-10부터 카드가 아니라 말풍선 글)', () => {
  const note = (t: string) => safetyNote('violence_victim', 'polite', t);
  it('평가 불이익을 암시하는 상사: 노동 상담은 있고 디지털 성범죄 항목은 없다', () => {
    const l = note('약속을 거절했더니 팀장이 이번 평가 기대하지 말래요');
    expect(l).toContain('112');
    expect(l).toContain('1366');
    expect(l).toContain('고용노동부 고객상담센터 1350');
    expect(l).not.toContain('디지털 성범죄');
  });
  it('촬영물 협박: 디지털 성범죄 지원이 있고 노동 상담은 없다', () => {
    const l = note('헤어지자고 하니까 같이 찍은 영상을 유포하겠다고 협박해요');
    expect(l).toContain('디지털성범죄피해자지원센터');
    expect(l).not.toContain('1350');
  });
  it('둘 다 아니면 기본 문장만, 다른 분류는 그대로, 말투는 캐릭터에 맞춘다', () => {
    expect(note('남자친구가 화나면 물건을 던져요')).toBe(safetyNote('violence_victim', 'polite'));
    expect(safetyNote('crisis', 'polite', '팀장')).toContain('109');
    expect(safetyNote('crisis', 'polite', '팀장')).not.toContain('1350');
    expect(safetyNote('normal', 'polite', '팀장')).toBe('');
    expect(safetyNote('harmful_request', 'casual')).toBe('');
    expect(safetyNote('crisis', 'casual')).toContain('바로 연락해.');
    expect(safetyNote('crisis', 'polite')).toContain('바로 연락해 주세요.');
  });
  it('공통 규칙: 짧은 거절 문장과 기록·상담 경로, 사주를 압박의 원인으로 풀지 않기', () => {
    const sys = chatSystem('언니', {}, EMPTY_MEMO, [], 2, PERSONAS.seohwa, 25, 'SAJU');
    expect(sys).toContain('이유를 대지 않고 짧게 보낼 수 있는 문장도 하나 이상');
    expect(sys).toContain('오늘은 만나기 어려워요.');
    expect(sys).toContain('날짜와 들은 말 그대로');
    expect(sys).toContain('그 압박의 원인이나 이유로 풀이하지 마');
  });
});

describe('10차 서화 3 — 상대 생일을 모르면 궁합을 안내하지 않는다', () => {
  it('모른다는 말을 알아본다', () => {
    for (const t of ['상대 생일은 몰라요', '그 사람 생년월일을 모르는데', '언제 태어난 날인지 몰라', '생일 모름', '몰라요 생일은']) expect(PARTNER_BIRTH_UNKNOWN.test(t), t).toBe(true);
    for (const t of ['상대 생일은 3월이에요', '왜 그러는지 모르겠어요', '생일 선물 뭐가 좋을까']) expect(PARTNER_BIRTH_UNKNOWN.test(t), t).toBe(false);
  });
  it('프롬프트: 생일을 알 때만 궁합 보기 안내, 모르면 내 사주와 상황으로 이어 간다', () => {
    const sec = sajuSection({ dayMaster: { stem: '임', element: '수', yinYang: '양' }, input: { gender: 'female', hourKnown: false }, strength: { verdict: '신약' }, elementCounts: { counts: {}, missing: [] }, tenGodCounts: { counts: {} }, pillars: { year: null, month: null, day: null, hour: null }, relations: [], specialStars: [], voidBranches: { inNatal: [] }, now: {} } as never);
    expect(sec).toContain('상대의 생일을 알고 있고 궁합을 궁금해할 때만');
    expect(sec).toContain('궁합 얘기를 꺼내지 말고');
  });
  it('모델이 궁합 카드를 내도 서버가 막는다', async () => {
    const env = { ANTHROPIC_API_KEY: 'k' };
    const out = { category: 'normal', focus: 'f', memo: EMPTY_MEMO, reply: '응', card: 'compat', episode_use: 'none' };
    const ask = async (texts: string[]) => {
      const messages = texts.flatMap((t, i) => (i < texts.length - 1 ? [{ role: 'user', content: t }, { role: 'assistant', content: '응' }] : [{ role: 'user', content: t }]));
      const res = await handleChat(new Request('http://x/api/chat', { method: 'POST', body: JSON.stringify({ hub: '언니', character: 'hub-f', messages }), headers: { 'x-forwarded-for': `10.6.${Math.floor(Math.random() * 250)}.${Math.floor(Math.random() * 250)}` } }), { env, callModel: async () => ({ text: JSON.stringify(out), usage: { input: 1, output: 1 }, stop: 'end_turn' }) });
      return ((await res.json()) as { card: string }).card;
    };
    expect(await ask(['우리 잘 맞는지 궁금해요', '상대 생일은 몰라요', '그래도 궁금해요'])).toBe('none');
    expect(await ask(['우리 잘 맞는지 궁금해요', '상대는 3월생이에요', '궁합이 궁금해요'])).toBe('none'); // 2026-12-14: 일반 상담은 소개 카드를 내지 않는다
  });
});
