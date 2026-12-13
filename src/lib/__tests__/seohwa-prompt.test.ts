import { describe, expect, it } from 'vitest';
import { handleChat } from '../../../api/chat';
import { SEOHWA_PROMPT_VERSION, selectedCellOf, stageOf, topicOf } from '../../../server/seohwa/prompt';
import system from '../../../server/knowledge/seohwa/system_prompt.json';
import { OBANG_LINES } from '../seohwa/obang';
import type { CallModel } from '../../../server/llm';
import { MARRIAGE_INTRO, SEOHWA_FIRST_TOPICS, isBareMarriageAsk } from '../../pages/SeohwaPage';
import { CELL_QUESTIONS, askDraftOf } from '../../components/CharReadingSheet';

const birth = { year: 1990, month: 5, day: 20, hour: 14, minute: 30, isLunar: false, isLeapMonth: false, gender: 'female', longitude: 127, timeStandard: 'kst', dayBoundary: 'midnight' };

describe('서화 답변 프롬프트 (노션 서화 6.1·6.2)', () => {
  it('단계: 첫 고민은 first_answer, 답한 뒤는 follow_up, 결혼운은 marriage. 화면의 고정 대사는 답으로 세지 않는다', () => {
    expect(stageOf([], '연인이랑 너무 자주 싸워요')).toBe('first_answer');
    expect(stageOf([{ role: 'user', content: '오방기 뽑아볼래' }, { role: 'assistant', content: OBANG_LINES.askToday }], '헤어진 사람이 생각나요')).toBe('first_answer');
    expect(stageOf([{ role: 'user', content: 'a' }, { role: 'assistant', content: '자네는…' }], '그럼 어떻게 해?')).toBe('follow_up');
    expect(stageOf([], '저는 몇 년에 결혼할까요?')).toBe('marriage');
  });
  it('오늘의 연애운·연애 성향은 따로 세는 결과다: 보낸 문장으로 판단하고, 기간 연애운·궁합과 섞지 않는다', async () => {
    const { readingKindOf } = await import('../seohwa/reading');
    expect(readingKindOf('오늘의 연애운 봐줘')).toBe('daily');
    expect(readingKindOf('오늘 연애운 어때요?')).toBe('daily');
    expect(readingKindOf('내 연애 성향 봐줘')).toBe('profile');
    expect(readingKindOf('올해 연애운이 궁금해')).toBeNull(); // 기간 상담은 상담 턴
    expect(readingKindOf('오늘의 연애운 말고 그 사람이랑 궁합 봐줘')).toBeNull();
    expect(stageOf([], '오늘의 연애운 봐줘')).toBe('daily');
    expect(stageOf([{ role: 'user', content: 'a' }, { role: 'assistant', content: 'b' }], '내 연애 성향 봐줘')).toBe('profile');
    expect(stageOf([], '오늘 결혼운 봐줘')).toBe('marriage');
  });

  it('궁합 단계: 상대 정보가 함께 오면 서버가 계산한 두 사람의 결과로 답하고, 점수는 계산값을 돌려준다 (노션 6.1 compatibility)', async () => {
    const { handleChat } = await import('../../../api/chat');
    let system = '';
    const res = await handleChat(
      new Request('http://x/api/chat', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          character: 'seohwa',
          birth: { year: 1990, month: 5, day: 20, hour: 9, minute: 30, isLunar: false, isLeapMonth: false, gender: 'female' },
          partner: { label: '지훈<b>', birth: { year: 1988, month: 3, day: 15, hour: null, minute: 0, isLunar: false, isLeapMonth: false, gender: 'male' } },
          messages: [{ role: 'user', content: '지훈와의 궁합을 봐줘.' }],
        }),
      }),
      {
        env: {},
        callModel: async (args) => {
          system = String(args.system);
          return { text: JSON.stringify({ category: 'normal', focus: 'f', memo: { situation: '모름', concern: '', partner: '', facts: [] }, reply: '자네와 지훈은 서로 기대는 데가 있구나.', card: 'none', evidence: [] }), stop: 'end_turn', usage: { input: 1, output: 1 } };
        },
      },
    );
    const out = (await res.json()) as { reply: string; compat: { label: string; score: number; grade: string } };
    expect(res.status).toBe(200);
    expect(system).toContain('"stage":"compatibility"');
    expect(system).toContain('"compatibility_context":{"score":');
    expect(system).not.toContain('"compatibility_requested"');
    expect(out.compat.label).toBe('지훈b');
    expect(out.compat.score).toBeGreaterThanOrEqual(15);
    expect(out.reply).toContain('자네');
  });

  it('주제: 재회·도화·새 인연', () => {
    expect(topicOf('헤어진 사람과 다시 만날 수 있을까요?')).toBe('reunion');
    expect(topicOf('도화·매력')).toBe('dohwa');
    expect(topicOf('다시 만날 수 있을까?')).toBe('reunion');
    expect(topicOf('새 인연은 언제 올까?')).toBe('love_outlook');
    expect(topicOf('내 사주에 도화가 있을까?')).toBe('dohwa');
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

  it("'결혼운 보기'만 보내면 고정 대사로 되묻고, 그 답은 결혼운 단계로 간다", () => {
    for (const t of ['결혼운 보기', '전체 결혼운 보기', '결혼운 봐줘']) expect(isBareMarriageAsk(t)).toBe(true);
    for (const t of ['저는 몇 년에 결혼할까요?', '결혼운 보기 전에 재회운부터', '재회운']) expect(isBareMarriageAsk(t)).toBe(false);
    expect(stageOf([{ role: 'user', content: '결혼운 보기' }, { role: 'assistant', content: MARRIAGE_INTRO }], '어떤 사람이랑 살지가 궁금해')).toBe('marriage');
  });

  it('글자 풀이에서 보낸 질문이면 그 글자·자리의 풀이 원문만 함께 넘긴다', async () => {
    const draft = askDraftOf({ pillar: 'day', row: 'branch', hanja: '午' });
    // 선택한 글자·자리 표시와 노션 3절의 추천 질문
    expect(draft).toBe('[일지 午 · 오화] 상대에게 좋은 마음을 어떻게 표현하면 자연스러울까?');
    expect(Object.keys(CELL_QUESTIONS).sort()).toEqual(['시간', '시지', '연간', '연지', '월간', '월지', '일간', '일지']);
    expect(CELL_QUESTIONS['일간']).toBe('좋아하는 사람이랑 가까워지려면 어떤 데이트가 좋을까?');
    const cell = selectedCellOf(draft)!;
    expect(cell).toMatchObject({ hanja: '午', position: '일지', name: '오화' });
    expect(cell.reading.length).toBeGreaterThan(10);
    // 같은 글자의 다른 자리 문구는 들어가지 않는다
    const other = selectedCellOf(askDraftOf({ pillar: 'month', row: 'branch', hanja: '午' }))!;
    expect(other.reading).not.toBe(cell.reading);
    expect(other.common).toBe(cell.common);
    // 辛(천간)과 申(지지)은 한자로 구분된다
    expect(selectedCellOf(askDraftOf({ pillar: 'month', row: 'stem', hanja: '辛' }))!.position).toBe('월간');
    expect(selectedCellOf('요즘 연락이 줄었어요')).toBeNull();
    const r = await run([{ role: 'user', content: draft }]);
    expect(r.seen[0].system).toContain('"selected_cell":{"hanja":"午","position":"일지"');
  });

  it('첫 화면의 추천 주제는 노션 1.5.1 의 여섯 개', () => {
    expect([...SEOHWA_FIRST_TOPICS]).toEqual(['다시 만날 수 있을까?', '새 인연은 언제 올까?', '내 사주에 도화가 있을까?', '결혼운 보기', '둘의 궁합 보기', '오늘의 연애운']);
  });
});
