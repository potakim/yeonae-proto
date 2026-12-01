import { describe, expect, it } from 'vitest';
import { loadProfile, saveProfile } from '../profile-store';
import { LocalSessionStore } from '../sessions/store';
import { EMPTY_MEMO } from '../ai/chat';

const mem = () => {
  const m = new Map<string, string>();
  return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), removeItem: (k: string) => void m.delete(k), m };
};
const fresh = (st: ReturnType<typeof mem>) => new LocalSessionStore(st);
const make = (s: LocalSessionStore, character = 'hub-f') => s.createSession({ character, title: '새 상담', origin: 'new', memo: EMPTY_MEMO });

describe('9차 13 — 성별·나이는 바꾸는 즉시 저장되고 새로고침 뒤에도 같다', () => {
  it('저장한 값을 그대로 읽는다', () => {
    const st = mem();
    expect(loadProfile(st)).toEqual({ hub: '형', age: null });
    saveProfile({ hub: '언니', age: 32 }, st);
    expect(loadProfile(st)).toEqual({ hub: '언니', age: 32 });
    saveProfile({ hub: '형', age: 22 }, st);
    expect(loadProfile(st)).toEqual({ hub: '형', age: 22 });
  });
  it('예전에 나이만 저장한 기기는 그 나이를 이어받고, 잘못된 값은 버린다', () => {
    const st = mem();
    st.setItem('yeonae.age', '41');
    expect(loadProfile(st)).toEqual({ hub: '형', age: 41 });
    st.setItem('yeonae.profile', '{"hub":"x","age":"abc"}');
    expect(loadProfile(st)).toEqual({ hub: '형', age: null });
    st.setItem('yeonae.profile', '깨진 값');
    expect(loadProfile(st).hub).toBe('형');
  });
});

describe('9차 04 — 보내기 전 초안', () => {
  it('상담별로 남고, 다시 열면(새 저장소 인스턴스) 그 상담에만 돌아온다', () => {
    const st = mem();
    const a = fresh(st);
    const s1 = make(a);
    const s2 = make(a, 'seonghyun');
    a.setDraft(s1.id, '어제 약속을 당일에 미뤘는데');
    const b = fresh(st); // 새로고침
    expect(b.getDraft(s1.id)).toBe('어제 약속을 당일에 미뤘는데');
    expect(b.getDraft(s2.id)).toBe('');
  });
  it('비우면 사라지고, 글자를 칠 때는 화면을 다시 그리게 하지 않는다', () => {
    const st = mem();
    const a = fresh(st);
    const s = make(a);
    let renders = 0;
    a.subscribe(() => renders++);
    a.setDraft(s.id, '쓰는 중');
    a.setDraft(s.id, '쓰는 중이에요');
    expect(renders).toBe(0);
    a.setDraft(s.id, '   ');
    expect(fresh(st).getDraft(s.id)).toBe('');
  });
  it('없는 상담의 초안은 받지 않고, 상담 삭제·모든 데이터 삭제 때 함께 지워진다', () => {
    const st = mem();
    const a = fresh(st);
    a.setDraft('없는-상담', '유령 초안');
    expect(a.getDraft('없는-상담')).toBe('');
    const s1 = make(a);
    const s2 = make(a);
    a.setDraft(s1.id, '하나');
    a.setDraft(s2.id, '둘');
    a.deleteSession(s1.id);
    expect(fresh(st).getDraft(s1.id)).toBe('');
    expect(fresh(st).getDraft(s2.id)).toBe('둘');
    a.clearAll();
    expect(fresh(st).getDraft(s2.id)).toBe('');
    expect(st.m.size).toBe(0);
  });
});

describe('9차 19 — 보낸 메시지는 답이 오기 전에 저장된다', () => {
  it('사용자 메시지만 저장된 상태로 새로고침해도 한 번만 남고, 목록은 마지막 메시지 시각순이다', async () => {
    const st = mem();
    const a = fresh(st);
    const older = make(a, 'hub-m');
    a.updateSession(older.id, { messages: [{ role: 'user', content: '예전 고민' }, { role: 'assistant', content: '답' }] });
    await new Promise((r) => setTimeout(r, 3));
    const cur = make(a, 'hub-f');
    a.updateSession(cur.id, { messages: [{ role: 'user', content: '방금 보낸 고민' }], title: '방금 보낸 고민' });
    const b = fresh(st); // 답이 오기 전에 새로고침
    const got = b.getSession(cur.id)!;
    expect(got.messages).toEqual([{ role: 'user', content: '방금 보낸 고민' }]);
    expect(b.listSessions()[0].id).toBe(cur.id);
    // 답을 다시 받아 붙여도 사용자 메시지는 늘지 않는다
    b.updateSession(cur.id, { messages: [...got.messages, { role: 'assistant', content: '답변' }] });
    expect(fresh(st).getSession(cur.id)!.messages.filter((m) => m.role === 'user')).toHaveLength(1);
  });
  it('사례 상태(episodes)와 noReply 표시도 저장된다', () => {
    const st = mem();
    const a = fresh(st);
    const s = make(a, 'seonghyun');
    a.updateSession(s.id, { messages: [{ role: 'user', content: '답장하지 마', noReply: true }], episodes: { teased: ['sh-04'], told: [], pending: null } });
    const got = fresh(st).getSession(s.id)!;
    expect(got.messages[0].noReply).toBe(true);
    expect(got.episodes).toEqual({ teased: ['sh-04'], told: [], pending: null });
  });
});
