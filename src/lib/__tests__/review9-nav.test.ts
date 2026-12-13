import { describe, expect, it } from 'vitest';
import { parsePath, toPath, type Route } from '../route';
import { searchHome } from '../home-search';
import { CHARACTERS, visibleCharacters } from '../../data/characters';
import { handleChat } from '../../../api/chat';
import { EMPTY_MEMO } from '../ai/chat';

describe('9차 14 — 화면별 주소', () => {
  const routes: Route[] = [
    { kind: 'tab', tab: 'home' },
    { kind: 'tab', tab: 'talk' },
    { kind: 'tab', tab: 'my' },
    { kind: 'profile', id: 'hub-f' },
    { kind: 'chat', id: '0b1c2d3e-aaaa-bbbb-cccc-1234567890ab' },
    { kind: 'saju', id: null },
    { kind: 'saju', id: 'abc123' },
    { kind: 'screen', screen: 'personality' },
    { kind: 'screen', screen: 'kakao' },
    { kind: 'screen', screen: 'kakao', sub: 'shot' },
    { kind: 'screen', screen: 'detective' },
  ];
  it('주소로 바꿨다가 되읽으면 같은 화면이다', () => {
    for (const r of routes) expect(parsePath(toPath(r)), toPath(r)).toEqual(r);
  });
  it('홈은 /, 프로필·상담방은 각자 주소를 가진다', () => {
    expect(toPath({ kind: 'tab', tab: 'home' })).toBe('/');
    expect(toPath({ kind: 'profile', id: 'hub-f' })).toBe('/profile/hub-f');
    expect(toPath({ kind: 'chat', id: 's1' })).toBe('/chat/s1');
    expect(toPath({ kind: 'screen', screen: 'kakao', sub: 'shot' })).toBe('/kakao/shot');
  });
  it('모르는 주소·이상한 값은 홈으로 본다', () => {
    for (const p of ['/nope', '/profile', '/profile/a/b', '/chat/', '/chat/<script>', '/kakao/zzz', '/talk/x', '//', '/chat/' + 'a'.repeat(80)]) expect(parsePath(p), p).toEqual({ kind: 'tab', tab: 'home' });
    expect(parsePath('/talk/')).toEqual({ kind: 'tab', tab: 'talk' });
  });
});

describe('9차 12 — 홈 검색', () => {
  const visible = visibleCharacters();
  it("'답장' → 답장을 다루는 캐릭터와 답장 고민이 남는다 (여사친은 홈에서 내렸다)", () => {
    const r = searchHome('답장', visible, null);
    expect(r.characters.map((c) => c.id)).toContain('detective');
    expect(r.characters.map((c) => c.id)).not.toContain('yeosachin');
    expect(r.concerns).toContain('답장이 고민돼요');
    expect(r.characters.length).toBeLessThan(visible.length);
  });
  it('이름·분류·주제로도 찾고, 빈 검색어는 결과가 없다(원래 목록을 그린다)', () => {
    expect(searchHome('고은', visible, '언니').characters.map((c) => c.id)).toEqual(['hub-f']);
    expect(searchHome('사주', visible, '언니').characters.map((c) => c.id)).toContain('saju-master');
    expect(searchHome('이별', visible, '언니').concerns.length).toBeGreaterThanOrEqual(4); // 주제 이름으로도 그 주제의 고민이 나온다
    expect(searchHome('   ', visible, '언니')).toEqual({ characters: [], concerns: [] });
    expect(searchHome('zzzz없는말', visible, '언니')).toEqual({ characters: [], concerns: [] });
  });
  it('보이지 않는 캐릭터(다른 성별 허브)는 결과에 넣지 않는다', () => {
    const hidden = CHARACTERS.filter((c) => !visible.includes(c));
    const r = searchHome('연애', visible, '언니');
    for (const c of hidden) expect(r.characters).not.toContain(c);
  });
});

describe('9차 23 — 고민 문장을 고쳐 보내도 연결된 사례를 찾는다', () => {
  const env = { ANTHROPIC_API_KEY: 'k' };
  const req = (body: unknown) => new Request('http://x/api/chat', { method: 'POST', body: JSON.stringify(body), headers: { 'x-forwarded-for': `10.8.${Math.floor(Math.random() * 250)}.${Math.floor(Math.random() * 250)}` } });
  const ok = { text: JSON.stringify({ category: 'normal', focus: 'f', memo: EMPTY_MEMO, reply: '응', card: 'none', episode_use: 'none' }), usage: { input: 1, output: 1 }, stop: 'end_turn' };
  const sysOf = async (content: string, topic?: string) => {
    let sys = '';
    await handleChat(req({ hub: '언니', character: 'hub-f', messages: [{ role: 'user', content }], ...(topic ? { topic } : {}) }), { env, callModel: async (a) => ((sys = a.system), ok) });
    return sys;
  };
  it('버튼 문장 뒤에 자기 상황을 덧붙여도 그 버튼의 사례가 들어간다', async () => {
    expect(await sysOf('나만 먼저 연락하는 것 같아요. 사귄 지 석 달 됐는데 요즘 더 그래요', '나만 먼저 연락하는 것 같아요')).toContain('"episodes":[{"id":"ge-08"');
  });
  it('통째로 다른 말을 쓰면 버튼은 무시한다', async () => {
    expect(await sysOf('오늘 날씨 좋네', '나만 먼저 연락하는 것 같아요')).toContain('"episodes":[]');
  });
});
