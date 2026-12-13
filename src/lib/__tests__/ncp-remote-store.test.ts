import { PGlite } from '@electric-sql/pglite';
import { drizzle } from 'drizzle-orm/pglite';
import { randomBytes } from 'node:crypto';
import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../../../server/app';
import { loadKeyring } from '../../../server/crypto';
import type { Db } from '../../../server/db/client';
import { migrate, type RawSql } from '../../../server/db/migrate';
import * as schema from '../../../server/db/schema';
import type { CallModel } from '../../../server/llm';
import type { ChatMemo } from '../ai/chat';
import { RemoteSessionStore, isRemoteCharacter } from '../sessions/remote';

const EMPTY: ChatMemo = { situation: '모름', concern: '', partner: '', facts: [], pref: '' };
const context = { hub: '언니', userAge: null, profile: { type: null, dayPillar: null } };

function mem() {
  const m = new Map<string, string>();
  return { map: m, getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), removeItem: (k: string) => void m.delete(k) };
}

let client: PGlite;
let db: Db;
beforeAll(async () => {
  client = new PGlite();
  const raw: RawSql = { exec: async (q) => void (await client.exec(q)), rows: async (q) => (await client.query<Record<string, unknown>>(q)).rows };
  await migrate(raw);
  db = drizzle(client, { schema }) as unknown as Db;
}, 60_000);

let ip = 0;
async function setup(options: { storage?: boolean; callModel?: CallModel } = {}) {
  await client.exec('truncate users, actors cascade');
  let calls = 0;
  const model: CallModel =
    options.callModel ??
    (async () => {
      calls += 1;
      return { text: JSON.stringify({ category: 'normal', focus: 'f', memo: { situation: '연애중', concern: '연락 빈도', partner: '', facts: [`사실${calls}`] }, reply: `답${calls}`, card: 'none', episode_use: 'none' }), stop: 'end_turn', usage: { input: 1, output: 1 } };
    });
  const app = createApp({ env: {}, ...(options.storage === false ? {} : { db, keyring: loadKeyring({ DATA_KEYS: `1:${randomBytes(32).toString('base64')}` }) }), deps: { callModel: model } });
  const addr = `10.9.${(ip += 1) >> 8}.${ip & 255}`;
  const hooks: { before?: (path: string, init?: RequestInit) => void; after?: (path: string, init?: RequestInit) => void } = {};
  const fetchImpl = (async (input: string | URL | Request, init?: RequestInit) => {
    const path = String(input);
    hooks.before?.(path, init);
    const res = await app.request(path, { ...init, headers: { ...(init?.headers as Record<string, string>), 'x-forwarded-for': addr } });
    hooks.after?.(path, init);
    return res;
  }) as typeof fetch;
  const storage = mem();
  const open = async () => {
    const store = new RemoteSessionStore(storage, { fetchImpl, pollMs: 5 });
    await store.init();
    await store.reconcile();
    return store;
  };
  const settle = () => new Promise((r) => setTimeout(r, 60));
  const count = async (table: string) => Number((await client.query<{ n: number }>(`select count(*)::int n from ${table}`)).rows[0].n);
  return { app, storage, open, settle, count, hooks, fetchImpl, calls: () => calls };
}

describe('서버 저장 세션 저장소', () => {
  it('상담 캐릭터 4명만 서버에 저장한다', () => {
    expect(['hub-m', 'hub-f', 'seonghyun', 'soeun'].every(isRemoteCharacter)).toBe(true);
    expect(['tarot', 'saju-master', 'jihyun', 'teacher', '없는캐릭터'].some(isRemoteCharacter)).toBe(false);
  });

  it('새 상담을 만들면 서버에 방이 생기고, 방 ID 와 새 말만 보내 답을 받는다', async () => {
    const t = await setup();
    const store = await t.open();
    expect(store.remoteOn).toBe(true);
    const s = store.createSession({ character: 'hub-f', title: '새 상담', origin: 'new', memo: { ...EMPTY }, topic: '연락이 줄었어요' });
    expect(s.remote).toBe(true);
    let sent: Record<string, unknown> = {};
    t.hooks.before = (path, init) => {
      if (path.endsWith('/messages')) sent = JSON.parse(String(init?.body));
    };
    const r = await store.remoteReply(s.id, { content: '남친 연락이 줄었어요', topic: s.topic, context })!;
    expect(r).toMatchObject({ reply: '답1', silent: false, card: 'none', safety: null });
    expect(r.memo?.facts).toEqual(['사실1']);
    expect(Object.keys(sent).sort()).toEqual(['content', 'context', 'requestId', 'topic']);
    expect([await t.count('rooms'), await t.count('messages')]).toEqual([1, 2]);
    expect(store.getSession(s.id)?.remoteSync).toBeUndefined();
    expect(t.storage.map.has('yeonae.outbox.v1')).toBe(false);
  });

  it('서화·타로는 예전처럼 이 기기에만 둔다', async () => {
    const t = await setup();
    const store = await t.open();
    const s = store.createSession({ character: 'tarot', title: '새 상담', origin: 'new', memo: { ...EMPTY } });
    expect(s.remote).toBeUndefined();
    expect(store.remoteReply(s.id, { content: 'x', context })).toBeNull();
    await t.settle();
    expect(await t.count('actors')).toBe(0);
  });

  it('서버를 쓸 수 없는 곳에서는 전부 이 기기에만 저장한다', async () => {
    const t = await setup({ storage: false });
    const store = await t.open();
    expect(store.remoteOn).toBe(false);
    const s = store.createSession({ character: 'hub-f', title: '새 상담', origin: 'new', memo: { ...EMPTY } });
    expect(s.remote).toBeUndefined();
    expect(store.remoteReply(s.id, { content: 'x', context })).toBeNull();
    const html = new RemoteSessionStore(mem(), { fetchImpl: (async () => new Response('<!doctype html>', { status: 200 })) as typeof fetch });
    await html.init();
    expect(html.remoteOn).toBe(false);
  });

  it('이 기기의 사본이 지워져도 토큰이 있으면 서버에서 상담을 되살린다', async () => {
    const t = await setup();
    const store = await t.open();
    const s = store.createSession({ character: 'soeun', title: '전남친 연락 고민', origin: 'new', memo: { ...EMPTY } });
    await store.remoteReply(s.id, { content: '전남친한테 연락이 왔어', context });
    await store.remoteReply(s.id, { content: '답장하지 마', context });
    t.storage.map.delete('yeonae.sessions.v1');
    const again = await t.open();
    const got = again.getSession(s.id)!;
    expect(got).toMatchObject({ character: 'soeun', title: '전남친 연락 고민', remote: true, origin: 'new' });
    expect(got.messages).toEqual([
      { role: 'user', content: '전남친한테 연락이 왔어' },
      { role: 'assistant', content: '답1' },
      { role: 'user', content: '답장하지 마', noReply: true },
    ]);
    expect(got.memo.facts).toEqual(['사실1']);
    // 바뀐 게 없으면 다시 받아 오지 않는다
    let detail = 0;
    t.hooks.before = (path) => {
      if (/^\/v1\/rooms\/[0-9a-f-]+$/.test(path)) detail += 1;
    };
    await t.open();
    expect(detail).toBe(0);
  });

  it('답을 받지 못한 채 끊겼다가 다시 받아도 한 번만 저장된다', async () => {
    const t = await setup();
    const store = await t.open();
    const s = store.createSession({ character: 'hub-m', title: '새 상담', origin: 'new', memo: { ...EMPTY } });
    await t.settle();
    // 서버는 처리했지만 응답이 오는 길에 끊긴 상황
    let cut = true;
    t.hooks.after = (path) => {
      if (cut && path.endsWith('/messages')) {
        cut = false;
        throw new TypeError('Failed to fetch');
      }
    };
    await expect(store.remoteReply(s.id, { content: '끊긴 말', context })).rejects.toThrow('Failed to fetch');
    expect(JSON.parse(t.storage.map.get('yeonae.outbox.v1')!)[s.id].content).toBe('끊긴 말');
    // 새로고침 뒤 '답변 다시 받기'
    const again = new RemoteSessionStore(t.storage, { fetchImpl: t.fetchImpl, pollMs: 5 });
    await again.init();
    const r = await again.remoteReply(s.id, { content: '끊긴 말', context })!;
    expect(r.reply).toBe('답1');
    expect(t.calls()).toBe(1);
    expect(await t.count('messages')).toBe(2);
    expect(t.storage.map.has('yeonae.outbox.v1')).toBe(false);
  });

  it('서버가 아직 처리 중이면 끝나기를 기다렸다가 결과를 받는다', async () => {
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    let n = 0;
    const t = await setup({
      callModel: async () => {
        n += 1;
        await gate;
        return { text: JSON.stringify({ category: 'normal', focus: 'f', memo: {}, reply: '기다린 답', card: 'none', episode_use: 'none' }), stop: 'end_turn', usage: { input: 1, output: 1 } };
      },
    });
    const store = await t.open();
    const s = store.createSession({ character: 'hub-f', title: '새 상담', origin: 'new', memo: { ...EMPTY } });
    const first = store.remoteReply(s.id, { content: '느린 말', context })!;
    await t.settle();
    const second = store.remoteReply(s.id, { content: '느린 말', context })!;
    await t.settle();
    release();
    expect((await first).reply).toBe('기다린 답');
    expect((await second).reply).toBe('기다린 답');
    expect(n).toBe(1);
    expect(await t.count('messages')).toBe(2);
  });

  it('제목·고정·기억 지우기·삭제가 서버에 반영된다', async () => {
    const t = await setup();
    const store = await t.open();
    const s = store.createSession({ character: 'hub-f', title: '새 상담', origin: 'new', memo: { ...EMPTY } });
    await store.remoteReply(s.id, { content: '안녕', context });
    // 대화 중 저장(메시지와 함께 오는 메모)은 서버로 다시 보내지 않는다
    let patches = 0;
    t.hooks.before = (_path, init) => {
      if (init?.method === 'PATCH') patches += 1;
    };
    store.updateSession(s.id, { messages: [{ role: 'user', content: '안녕' }], memo: { ...EMPTY, facts: ['화면이 들고 있던 값'] } });
    await t.settle();
    expect(patches).toBe(0);
    store.updateSession(s.id, { title: '바꾼 제목', pinned: true });
    store.updateSession(s.id, { memo: { ...EMPTY } });
    await t.settle();
    expect(patches).toBe(2);
    t.storage.map.delete('yeonae.sessions.v1');
    const again = await t.open();
    expect(again.getSession(s.id)).toMatchObject({ title: '바꾼 제목', pinned: true });
    expect(again.getSession(s.id)!.memo.facts).toEqual([]);
    again.deleteSession(s.id);
    await t.settle();
    expect([await t.count('rooms'), await t.count('messages')]).toEqual([0, 0]);
  });

  it('이어서 하는 상담은 요약 메모를 가지고 시작한다', async () => {
    const seen: string[] = [];
    const t = await setup({
      callModel: async (args) => {
        seen.push(String(args.system));
        return { text: JSON.stringify({ category: 'normal', focus: 'f', memo: {}, reply: '답', card: 'none', episode_use: 'none' }), stop: 'end_turn', usage: { input: 1, output: 1 } };
      },
    });
    const store = await t.open();
    const s = store.createSession({ character: 'hub-f', title: '지난 상담 (이어서)', origin: 'continue', memo: { ...EMPTY, facts: ['이전 상담(지난 상담): 연락 문제'] } });
    await store.remoteReply(s.id, { content: '그 뒤로 또 일이 있었어', context });
    expect(seen[0]).toContain('이전 상담(지난 상담): 연락 문제');
  });

  it('모든 데이터 삭제는 서버의 내 데이터도 지운다', async () => {
    const t = await setup();
    const store = await t.open();
    const s = store.createSession({ character: 'hub-f', title: '새 상담', origin: 'new', memo: { ...EMPTY } });
    await store.remoteReply(s.id, { content: '지울 말', context });
    store.clearAll();
    await t.settle();
    expect([await t.count('actors'), await t.count('rooms'), await t.count('messages')]).toEqual([0, 0, 0]);
    expect(t.storage.map.has('yeonae.actor.v1')).toBe(false);
    expect(store.listSessions()).toHaveLength(0);
  });

  it('서버가 토큰을 모르면(서버 데이터가 지워짐) 이 기기의 서버 상담 사본을 정리한다', async () => {
    const t = await setup();
    const store = await t.open();
    const remote = store.createSession({ character: 'hub-f', title: '새 상담', origin: 'new', memo: { ...EMPTY } });
    const local = store.createSession({ character: 'tarot', title: '새 상담', origin: 'new', memo: { ...EMPTY } });
    await store.remoteReply(remote.id, { content: '안녕', context });
    await client.exec('truncate users, actors cascade');
    await expect(store.remoteReply(remote.id, { content: '또 안녕', context })).rejects.toThrow('저장된 상담을 찾을 수 없어요');
    expect(store.getSession(remote.id)).toBeUndefined();
    expect(store.getSession(local.id)).toBeDefined();
  });

  it('연속 말풍선을 다 보기 전에 보내면 서버도 본 데까지만 남긴다', async () => {
    let n = 0;
    const histories: string[][] = [];
    const t = await setup({
      callModel: async (args) => {
        n += 1;
        histories.push((args.history ?? []).map((m) => String(m.content)));
        return { text: JSON.stringify({ category: 'normal', focus: 'f', memo: {}, reply: n === 1 ? '첫 말풍선\n[[톡]]\n둘째 말풍선\n[[톡]]\n셋째 말풍선' : '다음 답', card: 'none', episode_use: 'none' }), stop: 'end_turn', usage: { input: 1, output: 1 } };
      },
    });
    const store = await t.open();
    const s = store.createSession({ character: 'seonghyun', title: '새 상담', origin: 'new', memo: { ...EMPTY } });
    await store.remoteReply(s.id, { content: '첫 말', context });
    await store.remoteReply(s.id, { content: '끼어든 말', seenParts: 1, context });
    expect(histories[1][1]).toBe('첫 말풍선');
    t.storage.map.delete('yeonae.sessions.v1');
    expect((await t.open()).getSession(s.id)!.messages.map((m) => m.content)).toEqual(['첫 말', '첫 말풍선', '끼어든 말', '다음 답']);
  });
});

describe('검토용 화면을 함께 내주기', () => {
  const dir = mkdtempSync(join(tmpdir(), 'yeonae-web-'));
  mkdirSync(join(dir, 'assets'));
  writeFileSync(join(dir, 'index.html'), '<!doctype html><title>모두의 연애</title>');
  writeFileSync(join(dir, 'assets', 'app-abc123.js'), 'console.log(1)');
  const app = createApp({ env: {}, webDir: dir });

  it('화면 주소는 index.html 을, 파일 주소는 그 파일을 준다', async () => {
    for (const path of ['/', '/chat/0b9e7d0e-6a3f-4c1d-9a55-3f2f0d3b1a11', '/profile/soeun']) {
      const res = await app.request(path);
      expect(res.status).toBe(200);
      expect(await res.text()).toContain('모두의 연애');
      expect(res.headers.get('cache-control')).toBe('no-cache');
    }
    const js = await app.request('/assets/app-abc123.js');
    expect(await js.text()).toBe('console.log(1)');
    expect(js.headers.get('cache-control')).toContain('immutable');
  });

  it('없는 파일·없는 API 주소는 화면이 아니라 404 를 준다', async () => {
    expect((await app.request('/characters/none.webp')).status).toBe(404);
    for (const path of ['/api/none', '/v1/none']) {
      const res = await app.request(path, { method: 'POST' });
      expect(res.status === 404 || res.status === 503).toBe(true);
      expect(res.headers.get('content-type')).toContain('json');
    }
    expect((await (await app.request('/healthz')).json()) as object).toMatchObject({ ok: true, storage: false, accessCode: false });
  });

  it('화면 폴더가 없으면 API 만 동작한다', async () => {
    expect((await createApp({ env: {} }).request('/')).status).toBe(404);
  });
});
