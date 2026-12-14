import { describe, expect, it } from 'vitest';
import system from '../../../server/knowledge/haein/system_prompt.json';
import { HAEIN_GREETING, HAEIN_LETTER_INVITE, HAEIN_SYSTEM } from '../../../server/haein/prompt';
import { HAEIN_QUESTIONS, asksTest, verdictOf, verdictSummary } from '../personality/haein';

const all = (v: number) => Object.fromEntries(HAEIN_QUESTIONS.map((q) => [q.id, v]));

describe('이해인 검사와 결과 표시 (노션 이해인 2.1·2.2)', () => {
  it('16문항: 축마다 4문항, 일상과 연애가 절반씩', () => {
    expect(HAEIN_QUESTIONS).toHaveLength(16);
    for (const axis of ['EI', 'SN', 'TF', 'JP']) expect(HAEIN_QUESTIONS.filter((q) => q.axis === axis)).toHaveLength(4);
    expect(HAEIN_QUESTIONS.filter((q) => q.context === 'love')).toHaveLength(8);
  });
  it('네 축 모두 동점이면 유형을 붙이지 않고, 일부만 동점이면 차이가 난 축만 말한다. 동점 축을 임의로 채우지 않는다', () => {
    const tie = verdictOf(all(3));
    expect(tie).toMatchObject({ type: null, nickname: null, line: '이번 답변에서는 뚜렷한 유형이 나타나지 않았어요.' });
    expect(tie.ties).toHaveLength(4);
    // E/I 와 T/F 만 차이를 만든다
    const some = all(3);
    for (const q of HAEIN_QUESTIONS) if (q.axis === 'EI' || q.axis === 'TF') some[q.id] = q.pole === 'I' || q.pole === 'F' ? 5 : 1;
    const part = verdictOf(some);
    expect(part.type).toBeNull();
    expect(part.line).toBe('이번에는 I와 F 쪽 응답이 더 많았어요.');
    expect(part.ties).toEqual(['SN', 'JP']);
    expect(verdictSummary(part)).toContain('유형 미정');
    const clear = Object.fromEntries(HAEIN_QUESTIONS.map((q) => [q.id, ['I', 'N', 'F', 'P'].includes(q.pole) ? 5 : 1]));
    expect(verdictOf(clear)).toMatchObject({ type: 'INFP', line: null, ties: [] });
  });
  it('보낸 문장이 검사 요청인지: 초안을 고민으로 고쳐 보내면 검사가 아니다', () => {
    for (const t of ['성향 검사부터 해볼래요', 'MBTI 검사 하고 싶어요', '검사부터 할게요']) expect(asksTest(t)).toBe(true);
    for (const t of ['연락이 달라졌어요', '데이트 준비가 늘 제 몫이에요', '검사는 하기 싫고 고민부터 말할게요', '남친이 P라서 그런가요?']) expect(asksTest(t)).toBe(false);
  });
});

describe('이해인 프롬프트 (노션 5.2 JSON 원문 + 앱 형식)', () => {
  it('시스템 메시지는 노션 JSON 원문으로 시작하고 고정 문구는 노션과 같다', () => {
    expect(HAEIN_SYSTEM.startsWith(JSON.stringify(system))).toBe(true);
    expect(HAEIN_GREETING).toBe('편하게 들려주세요. 두 분 사이에서 어떤 장면이 마음에 남았어요?');
    expect(HAEIN_LETTER_INVITE).toBe('고민이 좀 풀리셨나요? 제 대화가 도움이 됐다면 기뻐요. 오늘 얘기한 내용을 간단하게 확인해보시겠어요?');
    for (const rule of ['survey_skip', '해인 선생님 드림', '동점인 축을 채우지 않는다', '편지 초대 문장은 화면이 붙이므로']) expect(HAEIN_SYSTEM).toContain(rule);
  });
});
