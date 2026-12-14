/**
 * 노션 「앱인토스용 최종기획안」 화면 변경 (2026-12-13, 점검표 A1~A5).
 * 화면 자체는 브라우저에서 확인하고, 여기서는 데이터·서버 규칙을 고정한다.
 */
import { describe, expect, it } from 'vitest';
import { handleChat } from '../../../api/chat';
import { CARD_INFO, EMPTY_MEMO, chatSystem, greetingOf } from '../ai/chat';
import { PERSONAS, pick } from '../ai/personas';
import { practiceTitle } from '../../data/practice';
import { CHARACTERS, byId, visibleCharacters } from '../../data/characters';
import { FIRST_CHIPS, REVISIT_CHIPS, counselChips } from '../../data/counsel-chips';
import { CHARACTER_PROMPTS, EPISODES } from '../../../server/persona-v2/data';
import type { CallModel } from '../../../server/llm';

describe('성별·나이를 묻지 않는다 → 호칭을 넘겨짚지 않는다', () => {
  it('성별을 보내지 않으면 서버는 "확인되지 않음"으로 프롬프트를 만든다 (형·누나 호칭 금지)', async () => {
    const systems: string[] = [];
    const callModel: CallModel = async (args) => {
      systems.push(String(args.system));
      return { text: JSON.stringify({ category: 'normal', focus: 'f', memo: {}, reply: '응, 들려줘.', card: 'none', episode_use: 'none' }), stop: 'end_turn', usage: { input: 1, output: 1 } };
    };
    const ask = (body: Record<string, unknown>) =>
      handleChat(new Request('http://x/api/chat', { method: 'POST', headers: { 'x-forwarded-for': '10.77.0.1' }, body: JSON.stringify({ messages: [{ role: 'user', content: '요즘 연락이 줄었어' }], ...body }) }), { env: {}, callModel });
    await ask({ character: 'hub-m' });
    await ask({ character: 'hub-m', hub: '형' });
    await ask({ character: 'seonghyun', hub: null });
    expect(systems[0]).toContain('user_gender: 확인되지 않음');
    expect(systems[0]).toContain('호칭을 쓰지 말고');
    expect(systems[1]).toContain('user_gender: 남성');
    expect(systems[2]).toContain('user_gender: 확인되지 않음');
    // 첫 인사도 호칭 없는 쪽을 쓴다
    expect(systems[2]).toContain('이렇게 인사하며 시작됐어: "무슨 일 있어요?"');
    expect(systems[1]).toContain('이렇게 인사하며 시작됐어: "요즘 둘 사이에 자꾸 걸리는 일이 있어요? 풀 방법부터 같이 봐요."');
  });

  it('캐릭터를 지정하지 않고 성별도 없으면 기본 상담사는 김고은', () => {
    expect(greetingOf(null)).toBe('반가워. 어디서부터 얘기할지 애매하면, 맨 먼저 떠오른 것부터 들려줘.'); // 김고은의 성별 미확인용 인사
    expect(chatSystem(null, {}, EMPTY_MEMO, [], 1, undefined, null, null, null, { characterPrompt: CHARACTER_PROMPTS['hub-f'], episode: EPISODES['hub-f'][0], reason: null, talkSplit: false, speechSetting: false })).toContain('김고은');
  });
});

describe('홈과 상담방 문구', () => {
  it('상담사 카드 문구 4개 (노션 4.2)', () => {
    expect(byId('hub-f')!.roleLine).toBe('일단 네 마음부터 같이 알아볼까?');
    expect(byId('seonghyun')!.roleLine).toBe('상대의 행동을 차분히 짚어봐요.');
    expect(byId('hub-m')!.roleLine).toBe('오래 만난 사이, 어떻게 풀어갈지 궁금해?');
    expect(byId('soeun')!.roleLine).toBe('연락하기 전에 어떤 말을 꺼낼지 같이 생각해 봐요.');
  });

  it('고민 칩은 상담사별 3개, 재방문은 일반형 3개. 상담사가 아니면 없다', () => {
    expect(Object.keys(FIRST_CHIPS).sort()).toEqual(['hub-f', 'hub-m', 'seonghyun', 'soeun']);
    for (const list of Object.values(FIRST_CHIPS)) expect(list).toHaveLength(3);
    expect(counselChips('hub-f', false)).toEqual(['내 마음을 잘 모르겠어', '아직도 그 사람이 생각나', '그냥 내 얘기 좀 들어줘']);
    expect(counselChips('hub-m', true)).toEqual(REVISIT_CHIPS);
    // 상담 기억이 켜져 있고 관련 기록이 있을 때만 맥락 맞춤 칩 (노션 최종기획안 1.2)
    expect(counselChips('hub-f', true, true)).toEqual(['어제보다 마음이 나아졌어', '다시 그 사람이 생각나', '지난번 이야기 이어가기']);
    expect(counselChips('hub-m', true, true)).toEqual(['지난번에 정한 걸 해봤어요', '또 같은 문제로 싸웠어요', '새로운 문제가 생겼어요']);
    expect(counselChips('seonghyun', true, true)).toEqual(['그 사람이 먼저 연락했어요', '새로운 행동이 신경 쓰여요', '지난번 이야기를 이어갈래요']);
    expect(counselChips('soeun', true, true)).toEqual(['실제로 답장이 왔어', '지난 얘기 이어가기', '다른 고민이 생겼어']);
    // 박소영은 연습 기록이 없으면 재방문이어도 첫 방문 칩 (노션 박소영 2.1)
    expect(counselChips('soeun', true)).toEqual(FIRST_CHIPS.soeun);
    expect(counselChips('hub-f', false, true)).toEqual(FIRST_CHIPS['hub-f']);
    expect(practiceTitle('이성현', '전남친과 대화 연습', 6)).toBe('이성현 · 전남친과 대화 연습 · AI 가상 대화 · 남은 상담 6턴');
    expect(practiceTitle('박소영', '', null)).toBe('박소영 · AI 가상 대화');
    expect(pick(PERSONAS['hub-m'].greeting, null)).toBe('요즘 둘 사이에 자꾸 걸리는 일이 있어요? 풀 방법부터 같이 봐요.');
    expect(pick(PERSONAS.soeun.greeting, 'female')).toBe('연락하기 전에 어떤 말을 꺼낼지 같이 생각해 봐요.');
    expect(REVISIT_CHIPS).toEqual(['다른 고민이 생겼어요', '마음을 정리하고 싶어요', '어떻게 말할까요?']);
    expect(counselChips('tarot', false)).toEqual([]);
    expect(counselChips('seohwa', true)).toEqual([]);
  });

  it('소개 카드와 프롬프트가 내린 캐릭터(여사친)를 가리키지 않는다', () => {
    expect(JSON.stringify(CARD_INFO)).not.toContain('여사친');
    const cardLines = chatSystem('언니', {}, EMPTY_MEMO, [], 2, PERSONAS.soeun).split('\n').filter((l) => l.trim().startsWith('· '));
    expect(cardLines.join('\n')).toContain('→ 진실우 탐정');
    expect(cardLines.join('\n')).not.toContain('→ 여사친');
    expect(visibleCharacters().every((c) => !c.retired)).toBe(true);
    expect(CHARACTERS.filter((c) => c.retired).map((c) => c.id).sort()).toEqual(['intro-coach', 'jihyun', 'yeosachin']);
  });
});

describe('서화: 노션 전체 대조 보정 (2026-12-14)', () => {
  it('넘어온 곳에 따른 전용 첫인사, 입장 문구, 오방기 맞춤 질문, 결혼 궁합 선택지', async () => {
    const { SEOHWA_HANDOFF_LINES, SEOHWA_GATE_NOTE, asksMarriageWithPartner, MARRIAGE_COMPAT } = await import('../../pages/SeohwaPage');
    const { OBANG, obangQuestion } = await import('../seohwa/obang');
    expect(SEOHWA_HANDOFF_LINES.detective).toEqual(['그래, 어서 와. 그 사람과의 인연이 마음에 걸려서 왔구나.', '탐정님이 기록을 살펴봤다면, 나는 인연의 흐름을 함께 이야기해보겠네. 자네 이야기부터 들어보자.']);
    expect(SEOHWA_HANDOFF_LINES['hub-f']).toEqual(['고은이가 마음을 들어줬다면, 나는 두 사람 인연의 흐름을 함께 보겠네.']);
    expect(SEOHWA_GATE_NOTE).toEqual({ anon: '로그인 없이도 첫 질문을 할 수 있어요', member: '서화와의 첫 상담 5회 무료' });
    expect(obangQuestion('blue', 'contact')).toBe('연락이 뜸해진 뒤로 자네 마음에 제일 걸렸던 일이 뭐였어?');
    expect(obangQuestion('white', 'reunion')).toBe('다시 인연이 닿는다면, 이번엔 둘 사이에 꼭 달라졌으면 하는 게 뭐야?');
    expect(obangQuestion('black', 'conflict')).toBe('싸움이 길어질 때 자네가 혼자 떠안고 있는 몫이 있니?');
    // 표에 없는 조합·주제 없음은 색의 기본 질문
    expect(obangQuestion('blue', 'reunion')).toBe(OBANG.blue.question);
    expect(obangQuestion('red', null)).toBe(OBANG.red.question);
    expect(asksMarriageWithPartner('지금 만나는 사람과 결혼하면 어떨까?')).toBe(true);
    expect(asksMarriageWithPartner('남자친구랑 결혼해도 될까요')).toBe(true);
    expect(asksMarriageWithPartner('난 몇 년에 결혼할까?')).toBe(false);
    expect(MARRIAGE_COMPAT.label).toBe('두 사람의 결혼 궁합 보기');
  });
});

describe('아르카·이해인: 노션 전체 대조 보정 (2026-12-14)', () => {
  it('추가 카드의 고민은 300자 이내로, 오래된 내용부터 줄인다', async () => {
    const { compactParts } = await import('../../data/tarot/lines');
    expect(compactParts(['그 사람이랑 썸 타는 중이야', '어제부터 답이 없어'])).toEqual(['그 사람이랑 썸 타는 중이야', '어제부터 답이 없어']);
    const long = ['가'.repeat(200), '나'.repeat(150), '먼저 연락해도 될까?'];
    expect(compactParts(long)).toEqual(['나'.repeat(150), '먼저 연락해도 될까?']);
    expect(compactParts(['다'.repeat(400)])[0]).toHaveLength(300);
  });
  it('아르카 프로필은 노션 7.1 의 문구이고 카드 한 장이라고 쓰지 않는다', () => {
    const t = byId('tarot')!;
    expect(t.does.join(' ')).toBe('카드에 담긴 상징과 별자리의 흐름으로 당신의 인연을 읽어 드려요. 그 사람의 마음이 궁금한 날, 내 마음조차 알기 어려운 날, 저와 함께 카드를 펼쳐보시겠어요?');
    expect(`${t.tagline} ${(t.chips ?? []).join(' ')}`).not.toContain('한 장');
  });
});

describe('진실우·서화: 남은 화면 항목 (2026-12-14)', () => {
  it('넘길 내용은 현재 고민 · 고른 조사 요약 · 묻고 싶은 말로 나눠 만든다', async () => {
    const { composeParts, metricOf } = await import('../../pages/SilwooPage');
    const options = ['첫 소견: 선톡은 고객님이 더 많았어요.', '조사 기간 2026-11-01 ~ 2026-11-30 (30일)', '선톡 고객님 37번 · 상대방 23번'];
    expect(composeParts({ concern: '늘 제가 먼저 연락해요', options, picks: [], ask: '인연의 흐름이 궁금해요.' })).toBe('늘 제가 먼저 연락해요\n인연의 흐름이 궁금해요.');
    expect(composeParts({ concern: '늘 제가 먼저 연락해요', options, picks: [2, 0], ask: '' })).toBe('늘 제가 먼저 연락해요\n카톡 조사 요약: 첫 소견: 선톡은 고객님이 더 많았어요. / 선톡 고객님 37번 · 상대방 23번');
    expect(composeParts({ concern: ' ', options, picks: [], ask: ' ' })).toBe('');
    expect([metricOf('답장 시간 중앙값: 고객님 4분'), metricOf('선톡(대화 시작): 고객님 27회'), metricOf('물음표 메시지 96건'), metricOf('그 밖의 근거')]).toEqual(['reply', 'starts', 'questions', null]);
  });
  it('글자 풀이에서 보낸 질문의 표시에서 그 칸을 되찾는다', async () => {
    const { cellFromTag, askDraftOf } = await import('../../components/CharReadingSheet');
    const cell = { pillar: 'day', row: 'branch', hanja: '午' } as const;
    expect(cellFromTag(askDraftOf(cell))).toEqual(cell);
    expect(cellFromTag('[일간 壬 · 임수] 어떤 데이트가 좋을까?')).toEqual({ pillar: 'day', row: 'stem', hanja: '壬' });
    expect(cellFromTag('재회운이 궁금해요')).toBeNull();
  });
});
