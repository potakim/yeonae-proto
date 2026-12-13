/**
 * 노션 「앱인토스용 최종기획안」 화면 변경 (2026-12-13, 점검표 A1~A5).
 * 화면 자체는 브라우저에서 확인하고, 여기서는 데이터·서버 규칙을 고정한다.
 */
import { describe, expect, it } from 'vitest';
import { handleChat } from '../../../api/chat';
import { CARD_INFO, EMPTY_MEMO, chatSystem, greetingOf } from '../ai/chat';
import { PERSONAS } from '../ai/personas';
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
    expect(systems[1]).toContain('이렇게 인사하며 시작됐어: "표정이 안 좋아 보이는데, 무슨 일 있어?"');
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
    expect(counselChips('soeun', true)).toEqual(REVISIT_CHIPS);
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
