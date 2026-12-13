import { describe, expect, it } from 'vitest';
import { handleChat } from '../../../api/chat';
import { SEOHWA_PROMPT_VERSION, stageOf, topicOf } from '../../../server/seohwa/prompt';
import system from '../../../server/knowledge/seohwa/system_prompt.json';
import { OBANG_LINES } from '../seohwa/obang';
import type { CallModel } from '../../../server/llm';

const birth = { year: 1990, month: 5, day: 20, hour: 14, minute: 30, isLunar: false, isLeapMonth: false, gender: 'female', longitude: 127, timeStandard: 'kst', dayBoundary: 'midnight' };

describe('서화 답변 프롬프트 (노션 서화 6.1·6.2)', () => {
  it('단계: 첫 고민은 first_answer, 답한 뒤는 follow_up, 결혼운은 marriage. 화면의 고정 대사는 답으로 세지 않는다', () => {
    expect(stageOf([], '연인이랑 너무 자주 싸워요')).toBe('first_answer');
    expect(stageOf([{ role: 'user', content: '오방기 뽑아볼래' }, { role: 'assistant', content: OBANG_LINES.askToday }], '헤어진 사람이 생각나요')).toBe('first_answer');
    expect(stageOf([{ role: 'user', content: 'a' }, { role: 'assistant', content: '자네는…' }], '그럼 어떻게 해?')).toBe('follow_up');
    expect(stageOf([], '저는 몇 년에 결혼할까요?')).toBe('marriage');
  });
  it('주제: 재회·도화·새 인연', () => {
    expect(topicOf('헤어진 사람과 다시 만날 수 있을까요?')).toBe('reunion');
    expect(topicOf('도화·매력')).toBe('dohwa');
    expect(topicOf('새 인연운')).toBe('love_outlook');
    expect(topicOf('싸우면 저만 계속 말해요')).toBeNull();
  });

  const run = async (messages: { role: string; content: string }[]) => {
    const seen: { system: string; user: string }[] = [];
    const callModel: CallModel = async (args) => {
      seen.push({ system: String(args.system), user: String(args.user) });
      return { text: JSON.stringify({ category: 'normal', focus: 'f', memo: { situation: '연애중', concern: '다툼', partner: '', facts: [], pref: '' }, reply: '자네는 서운한 일이 생기면 바로 풀어야 마음이 놓이는 편으로 보여.', card: 'none', evidence: ['dayMaster'] }), stop: 'end_turn', usage: { input: 1, output: 1 } };
    };
    const res = await handleChat(new Request('http://x/api/chat', { method: 'POST', headers: { 'x-forwarded-for': `10.88.${Math.floor(Math.random() * 200)}.${Math.floor(Math.random() * 200)}` }, body: JSON.stringify({ character: 'seohwa', birth, messages }) }), { env: {}, callModel });
    return { seen, body: (await res.json()) as Record<string, any>, status: res.status };
  };

  it('시스템 메시지는 노션 JSON 원문으로 시작하고, 뒤에 앱 형식과 요청값이 붙는다', async () => {
    const r = await run([{ role: 'user', content: '연인이랑 너무 자주 싸워요.' }]);
    expect(r.status).toBe(200);
    const sys = r.seen[0].system;
    expect(sys.startsWith(JSON.stringify(system))).toBe(true);
    expect(sys).toContain('[앱 연결 규칙');
    const req = JSON.parse(sys.slice(sys.indexOf('<request>') + 9, sys.indexOf('</request>')));
    expect(req.stage).toBe('first_answer');
    expect(req.saju_context.birth_time_known).toBe(true);
    expect(req.saju_context.verified_reading.dayMaster.stem).toBe('을');
    // 예전 서화 프롬프트의 문구와 메뉴 이름이 남아 있지 않다
    expect(sys).not.toContain('「궁합 보기」');
    expect(sys).not.toContain('## 소개 카드');
    expect(r.body.meta.promptVersion).toContain(SEOHWA_PROMPT_VERSION);
    expect(r.body.meta.stage).toBe('first_answer');
    expect(r.body.evidence[0].key).toBe('dayMaster');
  });

  it('궁합을 물으면 추정하지 말라는 값이 가고, 결혼운은 요약 범위로 간다', async () => {
    const a = await run([{ role: 'user', content: '그 사람과 궁합을 보고 싶어요' }]);
    expect(a.seen[0].system).toContain('"compatibility_requested":true');
    const b = await run([{ role: 'user', content: '결혼운 보기' }]);
    expect(b.seen[0].system).toContain('"stage":"marriage"');
    expect(b.seen[0].system).toContain('"marriage_scope":"summary"');
  });
});
