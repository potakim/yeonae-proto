import { describe, expect, it } from 'vitest';
import { CHARACTER_PROMPTS, EPISODES } from '../../../server/persona-v2/data';
import { PINS } from '../../../server/persona-v2/pins';
import { MATCH_MIN, nextEpisodeState, sanitizeEpisodeState, scoreEpisodes, selectEpisode } from '../../../server/persona-v2/select';
import { EMPTY_EPISODE_STATE, V2_IDS } from '../../../server/persona-v2/types';
import { handleChat } from '../../../api/chat';
import { EMPTY_MEMO, chatSystem, joinTalk, splitTalk } from '../ai/chat';
import { PERSONAS as PERSONAS_FOR_TEST } from '../ai/personas';

const S = EMPTY_EPISODE_STATE;
const pick = (id: (typeof V2_IDS)[number], userText: string, extra: Partial<Parameters<typeof selectEpisode>[1]> = {}) => selectEpisode(EPISODES[id], { userText, state: S, ...extra });

describe('ver.2 원고', () => {
  it('캐릭터마다 사례 48개, id 는 겹치지 않고 필드가 모두 채워져 있다', () => {
    const prefix = { 'hub-m': 'kh', 'hub-f': 'ge', seonghyun: 'sh', soeun: 'sy' } as const;
    for (const id of V2_IDS) {
      const eps = EPISODES[id];
      expect(eps).toHaveLength(48);
      expect(new Set(eps.map((e) => e.id)).size).toBe(48);
      eps.forEach((e, i) => {
        expect(e.id).toBe(`${prefix[id]}-${String(i + 1).padStart(2, '0')}`);
        for (const k of ['stage', 'situation', 'example_input', 'experience_owner', 'scene', 'reply_example'] as const) expect(e[k].length).toBeGreaterThan(0);
      });
      expect(CHARACTER_PROMPTS[id]).toHaveProperty('opening_greeting');
      expect(CHARACTER_PROMPTS[id]).toHaveProperty('reference_use');
    }
  });
  it('이름: 김고은·박소영', () => {
    expect(CHARACTER_PROMPTS['hub-f'].name).toBe('김고은');
    expect(CHARACTER_PROMPTS.soeun.name).toBe('박소영');
    expect(PERSONAS_FOR_TEST['hub-f'].realName).toBe('김고은');
    expect(PERSONAS_FOR_TEST.soeun.realName).toBe('박소영');
  });
  it('고민 버튼에 연결한 id 는 실제 사례다', () => {
    for (const id of V2_IDS) for (const ep of Object.values(PINS[id])) expect(EPISODES[id].some((e) => e.id === ep)).toBe(true);
  });
});

describe('사례 선택', () => {
  it('대표 발화를 그대로 넣으면 그 사례가 나온다 (4인 × 48)', () => {
    let hit = 0;
    for (const id of V2_IDS) for (const e of EPISODES[id]) if (pick(id, e.example_input)?.episode.id === e.id) hit++;
    expect(hit).toBeGreaterThanOrEqual(180); // 192 중 — 비슷한 상황끼리는 0개가 되는 게 맞다
  });
  it('노션 개발 메모의 구분 예시', () => {
    expect(pick('seonghyun', '답이 늦으면 관심이 없는 걸까요? 만나면 좋은데 답장이 느려요')?.episode.id).toBe('sh-04');
    expect(pick('seonghyun', '상대가 두 시간 만에 답했는데 나도 두 시간 뒤에 보낼까요?')?.episode.id).toBe('sh-24');
    expect(pick('soeun', '내가 선톡 안 하면 이 썸도 끝날까?')?.episode.id).toBe('sy-12');
    expect(pick('soeun', '나는 계속 질문하는데 답은 늘 응ㅋㅋ로 끝나')?.episode.id).toBe('sy-13');
    expect(pick('hub-f', '답장을 일부러 짧게 하면 먼저 카톡이 올까요?')?.episode.id).toBe('ge-12');
    expect(pick('hub-m', '싸우면 며칠씩 답이 없어. 언제까지 기다려야 해?')?.episode.id).toBe('kh-24');
  });
  it('사례 없이 답할 턴은 0개', () => {
    expect(pick('hub-f', '오늘은 조언 말고 좀 들어줘. 답장을 일부러 짧게 하면 먼저 카톡이 올까')).toBeNull();
    expect(pick('hub-f', '고은아ㅋㅋ 그 사람이 먼저 토요일 어떠냐고 했어')).toBeNull();
    expect(pick('soeun', '긴 얘기 말고 애인한테 보낼 한 줄만. 이번엔 걔가 날짜를 정했으면 좋겠어')).toBeNull();
    expect(pick('hub-m', '응')).toBeNull();
    expect(pick('hub-m', '오늘 점심 뭐 먹을지 모르겠어 추천해 줘')).toBeNull();
    expect(pick('hub-m', '싸우면 며칠씩 답이 없어. 언제까지 기다려야 해?', { risk: true })).toBeNull();
  });
  it('고민 버튼 → 연결된 사례, 이미 들려준 사례는 다시 고르지 않는다', () => {
    expect(pick('hub-f', '나만 먼저 연락하는 것 같아요', { pinnedId: 'ge-08' })).toMatchObject({ reason: 'pinned', episode: { id: 'ge-08' } });
    expect(pick('hub-f', '나만 먼저 연락하는 것 같아요', { pinnedId: 'ge-08', state: { ...S, told: ['ge-08'] } })?.episode.id).not.toBe('ge-08');
    expect(pick('hub-m', '싸우면 며칠씩 답이 없어. 언제까지 기다려야 해?', { state: { ...S, told: ['kh-24'] } })?.episode.id).not.toBe('kh-24');
  });
  it('감사·작별에는 직전에 고르고 쓰지 않은 사례만, 자기 얘기를 거절하면 없음', () => {
    const st = { ...S, pending: 'kh-24' };
    expect(pick('hub-m', '고마워, 나 자러 갈게', { state: st })).toMatchObject({ reason: 'closing', episode: { id: 'kh-24' } });
    expect(pick('hub-m', '고마워', { state: S })).toBeNull();
    expect(pick('hub-m', '네 얘기는 됐어. 고마워', { state: st })).toBeNull();
    expect(pick('hub-m', '고마워', { state: { ...st, told: ['kh-24'] } })).toBeNull();
  });
  it('예고한 이야기를 청하면 예고했던 그 사례', () => {
    const st = { ...S, teased: ['ge-05'] };
    expect(pick('hub-f', '그때 접시 얘기 뭐였어?', { state: st })).toMatchObject({ reason: 'resume', episode: { id: 'ge-05' } });
    expect(pick('hub-f', '그때 그 얘기 들려줘', { state: S })).toBeNull();
  });
  it('점수는 0~1, 무관한 말은 기준 아래', () => {
    const top = scoreEpisodes(EPISODES['hub-m'], '코딩 숙제 좀 도와줘 파이썬 반복문')[0];
    expect(top.score).toBeLessThan(MATCH_MIN);
  });
  it('상태: 선택만 되면 pending, 예고·들려줌은 따로 기록', () => {
    const ep = EPISODES['hub-m'][23];
    expect(nextEpisodeState(S, ep, 'none')).toEqual({ teased: [], told: [], pending: 'kh-24' });
    expect(nextEpisodeState({ ...S, pending: 'kh-24' }, ep, 'teased')).toEqual({ teased: ['kh-24'], told: [], pending: null });
    expect(nextEpisodeState({ ...S, teased: ['kh-24'] }, ep, 'told')).toEqual({ teased: ['kh-24'], told: ['kh-24'], pending: null });
    expect(nextEpisodeState(S, null, 'told')).toBe(S);
    expect(sanitizeEpisodeState({ teased: ['kh-24', 'ge-01', 3], told: 'x', pending: 'zz' }, EPISODES['hub-m'])).toEqual({ teased: ['kh-24'], told: [], pending: null });
  });
});

describe('연속 말풍선 [[톡]]', () => {
  it('단독 줄에서만 나눈다', () => {
    expect(splitTalk('아니, 형은 토요일을 통째로 비워 둔 거잖아요.\n[[톡]]\n그럼 서운하죠.')).toEqual(['아니, 형은 토요일을 통째로 비워 둔 거잖아요.', '그럼 서운하죠.']);
    expect(splitTalk('한 줄\n다음 줄. "따옴표"')).toEqual(['한 줄\n다음 줄. "따옴표"']);
    expect(splitTalk('문장 안의 [[톡]] 은 나누지 않는다')).toEqual(['문장 안의 은 나누지 않는다']); // 나누지 않되 구분자는 보이지 않게
    // 실제 모델 출력(2026-12-02): 구분자가 줄 맨 앞에 붙어 온다
    expect(splitTalk('[[톡]] 토요일을 통째로 비워 뒀는데 힘 빠지죠.\n[[톡]] 미리 말을 해줬어요, 아니면 당일에 알려왔어요?')).toEqual(['토요일을 통째로 비워 뒀는데 힘 빠지죠.', '미리 말을 해줬어요, 아니면 당일에 알려왔어요?']);
    expect(splitTalk('한 개만\n[[톡]]')).toEqual(['한 개만']);
    expect(splitTalk('[[톡]]')).toEqual(['']);
    expect(splitTalk('[[톡]]\n앞이 비어도\n[[톡]]\n\n[[톡]]\n건너뛴다')).toEqual(['앞이 비어도', '건너뛴다']);
    expect(joinTalk('가\n[[톡]]\n나')).toBe('가\n\n나');
  });
});

describe('/api/chat ver.2', () => {
  const env = { ANTHROPIC_API_KEY: 'k' };
  const req = (body: unknown) => new Request('http://x/api/chat', { method: 'POST', body: JSON.stringify(body), headers: { 'x-forwarded-for': `10.9.${Math.floor(Math.random() * 250)}.${Math.floor(Math.random() * 250)}` } });
  const reply = (extra: object = {}) => JSON.stringify({ category: 'normal', focus: 'f', memo: EMPTY_MEMO, reply: '응', card: 'none', episode_use: 'none', ...extra });
  it('고정 프롬프트와 고른 사례 한 개가 system 에 들어가고, 순서는 공통 규칙 → JSON → 메모', async () => {
    let seen: { system: string; schema: { required: string[] } } | null = null;
    const res = await handleChat(req({ hub: '형', character: 'hub-m', messages: [{ role: 'user', content: '싸우면 며칠씩 답이 없어. 언제까지 기다려야 해?' }] }), {
      env,
      callModel: async (a) => {
        seen = a as never;
        return { text: reply({ episode_use: 'told' }), usage: { input: 1, output: 1 }, stop: 'end_turn' };
      },
    });
    const out = (await res.json()) as { episodes: unknown; meta: { episode: unknown; promptVersion: string } };
    const sys = seen!.system;
    expect(sys).toContain('"character_prompt":{"name":"최기훈"');
    expect(sys).toContain('"episodes":[{"id":"kh-24"');
    expect(sys.match(/"id":"kh-/g)).toHaveLength(1);
    expect(sys.indexOf('## 일관성 규칙')).toBeLessThan(sys.indexOf('"character_prompt"'));
    expect(sys.indexOf('"character_prompt"')).toBeLessThan(sys.indexOf('<memo>'));
    expect(sys).not.toContain('## 조언 원칙'); // 예전 페르소나 블록은 쓰지 않는다
    expect(seen!.schema.required).toContain('episode_use');
    expect(out.episodes).toEqual({ teased: [], told: ['kh-24'], pending: null });
    expect(out.meta.episode).toEqual({ id: 'kh-24', reason: 'match', use: 'told' });
    expect(out.meta.promptVersion).toContain('persona-v2-');
  });
  it('맞는 사례가 없으면 빈 배열', async () => {
    let sys = '';
    await handleChat(req({ hub: '언니', character: 'soeun', messages: [{ role: 'user', content: '안녕' }] }), {
      env,
      callModel: async (a) => ((sys = a.system), { text: reply(), usage: { input: 1, output: 1 }, stop: 'end_turn' }),
    });
    expect(sys).toContain('"reference_material":{"character":"박소영","episodes":[]}');
  });
  it('고민 버튼 문구가 첫 메시지면 연결된 사례', async () => {
    let sys = '';
    await handleChat(req({ hub: '언니', character: 'hub-f', messages: [{ role: 'user', content: '나만 먼저 연락하는 것 같아요' }] }), {
      env,
      callModel: async (a) => ((sys = a.system), { text: reply(), usage: { input: 1, output: 1 }, stop: 'end_turn' }),
    });
    expect(sys).toContain('"episodes":[{"id":"ge-08"');
  });
  it('"답장하지 마" 에는 모델을 부르지 않고 아무 말도 보내지 않는다', async () => {
    let called = false;
    const res = await handleChat(req({ hub: '형', character: 'seonghyun', messages: [{ role: 'user', content: '알겠어. 답장하지 마' }] }), {
      env,
      callModel: async () => ((called = true), { text: reply(), usage: { input: 1, output: 1 }, stop: 'end_turn' }),
    });
    expect(called).toBe(false);
    expect(await res.json()).toMatchObject({ reply: '', silent: true });
  });
  it('말투 설정은 성현·소영에게만, 성현은 [[톡]] 규칙', () => {
    const v2 = (id: 'hub-f' | 'seonghyun') => ({ characterPrompt: CHARACTER_PROMPTS[id], episode: null, talkSplit: id === 'seonghyun', speechSetting: id === 'seonghyun' });
    const goeun = chatSystem('언니', {}, EMPTY_MEMO, [], 2, PERSONAS_FOR_TEST['hub-f'], 30, null, 'formal', v2('hub-f'));
    const sh = chatSystem('언니', {}, EMPTY_MEMO, [], 2, PERSONAS_FOR_TEST.seonghyun, 30, null, 'casual', v2('seonghyun'));
    expect(goeun).toContain('preferred_speech: 설정 없음');
    expect(goeun).not.toContain('[[톡]] 에서만');
    expect(sh).toContain('preferred_speech: 반말');
    expect(sh).toContain('단독 줄 [[톡]] 에서만 나눠');
    expect(sh).toContain('character_age: 29');
    expect(chatSystem('언니', {}, EMPTY_MEMO, [], 2, PERSONAS_FOR_TEST.seonghyun, 19, null, null, v2('seonghyun'))).toContain('character_age: 숫자로 정하지 않음');
  });
});
