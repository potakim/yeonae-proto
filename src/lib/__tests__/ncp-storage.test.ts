import { PGlite } from '@electric-sql/pglite';
import { drizzle } from 'drizzle-orm/pglite';
import { randomBytes } from 'node:crypto';
import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../../../server/app';
import { CryptoConfigError, hashToken, keyIdOf, loadKeyring, looksLikeToken, newToken, open, seal, type Keyring } from '../../../server/crypto';
import type { Db } from '../../../server/db/client';
import { migrate, type RawSql } from '../../../server/db/migrate';
import * as schema from '../../../server/db/schema';
import type { CallModel } from '../../../server/llm';
import { STALE_MS } from '../../../server/v1/routes';

const key = () => randomBytes(32).toString('base64');
const ring = (): Keyring => loadKeyring({ DATA_KEYS: `1:${key()}` })!;

describe('저장 전 암호화', () => {
  it('암호화한 값은 같은 aad 로만 풀린다', () => {
    const r = ring();
    const blob = seal(r, '남친이 요즘 연락이 뜸해졌어요', 'messages.content|a');
    expect(blob.toString('utf8')).not.toContain('남친');
    expect(open(r, blob, 'messages.content|a')).toBe('남친이 요즘 연락이 뜸해졌어요');
    expect(() => open(r, blob, 'messages.content|b')).toThrow();
  });

  it('같은 글도 매번 다른 암호문이 되고, 한 바이트만 바뀌어도 풀리지 않는다', () => {
    const r = ring();
    const a = seal(r, '같은 글', 'x');
    expect(a.equals(seal(r, '같은 글', 'x'))).toBe(false);
    a[a.length - 1] ^= 1;
    expect(() => open(r, a, 'x')).toThrow();
  });

  it('키 교체: 새 키로 쓰고 옛 키로 쓴 값도 읽는다. 옛 키를 빼면 읽지 못한다', () => {
    const k1 = key();
    const k2 = key();
    const old = seal(loadKeyring({ DATA_KEYS: `1:${k1}` })!, '옛 글', 'x');
    const both = loadKeyring({ DATA_KEYS: `1:${k1},2:${k2}` })!;
    expect(both.active).toBe(2);
    expect(open(both, old, 'x')).toBe('옛 글');
    expect(keyIdOf(seal(both, '새 글', 'x'))).toBe(2);
    expect(keyIdOf(seal(loadKeyring({ DATA_KEYS: `1:${k1},2:${k2}`, DATA_KEY_ACTIVE: '1' })!, '새 글', 'x'))).toBe(1);
    expect(() => open(loadKeyring({ DATA_KEYS: `2:${k2}` })!, old, 'x')).toThrow(/1번/);
  });

  it('키 설정 검증: 없으면 null, 길이·번호가 틀리면 오류(값은 문구에 넣지 않는다)', () => {
    expect(loadKeyring({})).toBeNull();
    const short = randomBytes(16).toString('base64');
    expect(() => loadKeyring({ DATA_KEYS: `1:${short}` })).toThrow(CryptoConfigError);
    try {
      loadKeyring({ DATA_KEYS: `1:${short}` });
    } catch (e) {
      expect((e as Error).message).not.toContain(short);
    }
    expect(() => loadKeyring({ DATA_KEYS: `0:${key()}` })).toThrow(CryptoConfigError);
    expect(() => loadKeyring({ DATA_KEYS: `1:${key()},1:${key()}` })).toThrow(CryptoConfigError);
    expect(() => loadKeyring({ DATA_KEYS: `1:${key()}`, DATA_KEY_ACTIVE: '3' })).toThrow(CryptoConfigError);
  });

  it('이용자 토큰: 형식이 맞고 해시는 32바이트', () => {
    const { token, hash } = newToken();
    expect(looksLikeToken(token)).toBe(true);
    expect(hash.length).toBe(32);
    expect(hash.equals(hashToken(token))).toBe(true);
    expect(looksLikeToken('ya1_short')).toBe(false);
  });
});

/* ───────────── DB + API ───────────── */

// PGlite 를 띄우는 데 시간이 걸려 파일에서 하나만 쓰고, 테스트마다 표를 비운다
let shared: Promise<{ client: PGlite; raw: RawSql; applied: string[] }> | null = null;
const database = () =>
  (shared ??= (async () => {
    const client = new PGlite();
    const raw: RawSql = { exec: async (q) => void (await client.exec(q)), rows: async (q) => (await client.query<Record<string, unknown>>(q)).rows };
    return { client, raw, applied: await migrate(raw) };
  })());
let ip = 0;
beforeAll(async () => void (await database()), 60_000);

async function setup(callModel?: CallModel, extraEnv: Record<string, string> = {}) {
  const { client, raw, applied } = await database();
  await client.exec('truncate users, actors cascade');
  const db = drizzle(client, { schema }) as unknown as Db;
  const keyring = ring();
  const clock = { t: new Date('2026-12-11T03:00:00.000Z') };
  let calls = 0;
  const model: CallModel =
    callModel ??
    (async (args) => {
      calls += 1;
      return {
        text: JSON.stringify({ category: 'normal', focus: '요지', memo: { situation: '연애중', concern: '연락 빈도', partner: '', facts: [`말${calls}`] }, reply: `답 ${calls}: ${String(args.user).slice(0, 10)}`, card: 'none', episode_use: 'none' }),
        stop: 'end_turn',
        usage: { input: 1, output: 1 },
      };
    });
  const app = createApp({ env: { ALLOWED_ORIGINS: 'https://web.example', ...extraEnv }, db, keyring, now: () => clock.t, deps: { callModel: model } });
  const call = async (method: string, path: string, token?: string | null, body?: unknown, headers: Record<string, string> = {}) => {
    const res = await app.request(path, {
      method,
      headers: { 'content-type': 'application/json', 'x-forwarded-for': `10.${(ip += 1) >> 8}.${ip & 255}.1`, ...(token ? { authorization: `Bearer ${token}` } : {}), ...headers },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const text = await res.text();
    return { status: res.status, body: (text ? JSON.parse(text) : null) as Record<string, any> | null };
  };
  const actor = async () => (await call('POST', '/v1/actors')).body!.token as string;
  /** 턴 한도가 주제가 아닌 테스트용: 지금까지 만든 이용자의 비로그인 공용 턴을 넉넉하게 둔다 */
  const unlimited = () => client.exec('insert into actor_settings (actor_id, anon_turns) select id, -1000 from actors on conflict (actor_id) do update set anon_turns = -1000');
  const room = async (token: string, character = 'hub-f') => (await call('POST', '/v1/rooms', token, { character, title: '새 상담' })).body!.room.id as string;
  return { app, client, db, keyring, clock, call, actor, room, applied, raw, unlimited, calls: () => calls };
}

describe('마이그레이션', () => {
  it('표 20개를 만들고, 다시 돌리면 아무것도 하지 않는다', async () => {
    const s = await setup();
    expect(s.applied).toEqual(['0001_init.sql', '0002_obang.sql', '0003_actor_settings.sql', '0004_seohwa_readings.sql', '0005_seohwa_reading_condition.sql', '0006_memories.sql', '0007_room_worry.sql', '0008_practice.sql', '0009_dev_login.sql', '0010_seohwa_paid.sql', '0011_practice_member.sql', '0012_tarot_rounds.sql', '0013_tarot_turns.sql', '0014_turns.sql', '0015_haein.sql', '0016_kakao_cases.sql', '0017_seohwa_marriage.sql', '0018_tarot_products.sql', '0019_haein_compares.sql', '0020_haein_compare_explain.sql']);
    const tables = (await s.raw.rows("select table_name from information_schema.tables where table_schema = 'public' order by 1")).map((r) => r.table_name);
    expect(tables).toEqual(['actor_settings', 'actors', 'births', 'character_prefs', 'counselor_turns', 'haein_compares', 'kakao_cases', 'memories', 'messages', 'obang_draws', 'partners', 'requests', 'rooms', 'saved_results', 'schema_migrations', 'seohwa_marriage', 'seohwa_readings', 'talismans', 'tarot_rounds', 'tarot_turns', 'users']);
    expect(await migrate(s.raw)).toEqual([]);
  });
});

describe('/v1 이용자와 대화방', () => {
  let s: Awaited<ReturnType<typeof setup>>;
  beforeEach(async () => {
    s = await setup();
  });

  it('토큰은 발급 때만 보이고 DB 에는 해시만 남는다', async () => {
    const res = await s.call('POST', '/v1/actors');
    expect(res.status).toBe(201);
    const token = res.body!.token as string;
    const rows = (await s.client.query<{ token_hash: Uint8Array }>('select token_hash from actors')).rows;
    expect(rows).toHaveLength(1);
    expect(Buffer.from(rows[0].token_hash).equals(hashToken(token))).toBe(true);
    expect((await s.call('GET', '/v1/me', token)).body).toEqual({ actorId: res.body!.actorId, kind: 'anon' });
  });

  it('토큰이 없거나 틀리면 401', async () => {
    expect((await s.call('GET', '/v1/rooms')).status).toBe(401);
    expect((await s.call('GET', '/v1/rooms', 'ya1_' + 'a'.repeat(43))).status).toBe(401);
    expect((await s.call('GET', '/v1/rooms', 'nonsense')).status).toBe(401);
  });

  it('방 만들기·목록·수정. 제목과 초안은 DB 에 평문으로 남지 않는다', async () => {
    const token = await s.actor();
    const made = await s.call('POST', '/v1/rooms', token, { character: 'soeun', title: '전남친 연락 고민' });
    expect(made.status).toBe(201);
    const id = made.body!.room.id as string;
    expect((await s.call('PATCH', `/v1/rooms/${id}`, token, { pinned: true, draft: '쓰다 만 말' })).body!.room).toMatchObject({ pinned: true, draft: '쓰다 만 말' });
    const list = await s.call('GET', '/v1/rooms?character=soeun', token);
    expect(list.body!.rooms).toHaveLength(1);
    expect(list.body!.rooms[0]).toMatchObject({ id, title: '전남친 연락 고민', pinned: true });
    expect(list.body!.rooms[0].draft).toBeUndefined();
    expect((await s.call('GET', '/v1/rooms?character=hub-m', token)).body!.rooms).toHaveLength(0);
    const dump = JSON.stringify((await s.client.query('select encode(title_enc, \'escape\') t, encode(draft_enc, \'escape\') d from rooms')).rows);
    expect(dump).not.toContain('전남친');
    expect(dump).not.toContain('쓰다');
    expect((await s.call('PATCH', `/v1/rooms/${id}`, token, { draft: '' })).body!.room.draft).toBe('');
  });

  it('같은 id 로 방 만들기를 다시 보내면 방은 하나다. 남의 id 는 쓸 수 없다', async () => {
    const token = await s.actor();
    const id = crypto.randomUUID();
    expect((await s.call('POST', '/v1/rooms', token, { id, character: 'hub-m', title: '새 상담' })).status).toBe(201);
    expect((await s.call('POST', '/v1/rooms', token, { id, character: 'hub-m', title: '새 상담' })).status).toBe(200);
    expect((await s.call('GET', '/v1/rooms', token)).body!.rooms).toHaveLength(1);
    expect((await s.call('POST', '/v1/rooms', await s.actor(), { id, character: 'hub-m', title: '새 상담' })).status).toBe(409);
  });

  it('입력 검증', async () => {
    const token = await s.actor();
    expect((await s.call('POST', '/v1/rooms', token, { character: '없는캐릭터', title: 'x' })).status).toBe(400);
    expect((await s.call('POST', '/v1/rooms', token, { character: 'hub-m', title: '  ' })).status).toBe(400);
    expect((await s.call('POST', '/v1/rooms', token, { character: 'hub-m', title: 'x', id: 'abc' })).status).toBe(400);
    expect((await s.call('POST', '/v1/rooms', token, { character: 'hub-m', title: 'x', parentId: crypto.randomUUID() })).status).toBe(400);
    expect((await s.call('GET', '/v1/rooms/not-a-uuid', token)).status).toBe(404);
  });

  it('남의 방은 보이지 않고 고치거나 지울 수도 없다', async () => {
    const mine = await s.actor();
    const other = await s.actor();
    const id = await s.room(mine);
    await s.call('POST', `/v1/rooms/${id}/messages`, mine, { requestId: crypto.randomUUID(), content: '안녕' });
    expect((await s.call('GET', `/v1/rooms/${id}`, other)).status).toBe(404);
    expect((await s.call('PATCH', `/v1/rooms/${id}`, other, { pinned: true })).status).toBe(404);
    expect((await s.call('DELETE', `/v1/rooms/${id}`, other)).status).toBe(404);
    expect((await s.call('POST', `/v1/rooms/${id}/messages`, other, { requestId: crypto.randomUUID(), content: '끼어들기' })).status).toBe(404);
    expect((await s.call('GET', `/v1/rooms/${id}`, mine)).body!.messages).toHaveLength(2);
  });
});

describe('/v1 메시지 전송', () => {
  it('사용자 말과 답을 함께 저장하고, 다음 턴에 이력·메모를 서버가 채워 넣는다', async () => {
    const seen: { history: number; system: string }[] = [];
    let n = 0;
    const s = await setup(async (args) => {
      n += 1;
      seen.push({ history: (args.history ?? []).length, system: String(args.system) });
      return { text: JSON.stringify({ category: 'normal', focus: 'f', memo: { situation: '연애중', concern: '연락 빈도', partner: '', facts: ['사귄 지 100일'] }, reply: `답${n}`, card: 'none', episode_use: 'none' }), stop: 'end_turn', usage: { input: 1, output: 1 } };
    });
    const token = await s.actor();
    const id = await s.room(token);
    const first = await s.call('POST', `/v1/rooms/${id}/messages`, token, { requestId: crypto.randomUUID(), content: '남친이 요즘 연락이 뜸해요', context: { hub: '언니' } });
    expect(first.status).toBe(200);
    expect(first.body).toMatchObject({ status: 'succeeded', replayed: false, silent: false });
    expect(first.body!.messages.map((m: any) => [m.seq, m.sender, m.content])).toEqual([
      [1, 'user', '남친이 요즘 연락이 뜸해요'],
      [2, 'character', '답1'],
    ]);
    const second = await s.call('POST', `/v1/rooms/${id}/messages`, token, { requestId: crypto.randomUUID(), content: '어떻게 말을 꺼낼까요' });
    expect(second.body!.messages.map((m: any) => m.seq)).toEqual([3, 4]);
    expect(seen.map((x) => x.history)).toEqual([0, 2]);
    expect(seen[0].system).not.toContain('사귄 지 100일');
    expect(seen[1].system).toContain('사귄 지 100일');
    const got = await s.call('GET', `/v1/rooms/${id}`, token);
    expect(got.body!.messages.map((m: any) => m.content)).toEqual(['남친이 요즘 연락이 뜸해요', '답1', '어떻게 말을 꺼낼까요', '답2']);
    // 메모는 본인에게 돌려주고(화면의 기억 지우기·이어서 상담용), 모델 내부값(요지)은 싣지 않는다
    expect(first.body!.memo.facts).toEqual(['사귄 지 100일']);
    expect(got.body!.room.memo.facts).toEqual(['사귄 지 100일']);
    expect(JSON.stringify(first.body)).not.toContain('"focus"');
  });

  it('DB 에는 본문·메모가 평문으로 남지 않는다', async () => {
    const s = await setup();
    const token = await s.actor();
    const id = await s.room(token);
    await s.call('POST', `/v1/rooms/${id}/messages`, token, { requestId: crypto.randomUUID(), content: '비밀스러운고민' });
    const dump = JSON.stringify([
      (await s.client.query("select encode(content_enc, 'escape') c, meta::text m from messages")).rows,
      (await s.client.query("select encode(memo_enc, 'escape') c, episodes::text e from rooms")).rows,
      (await s.client.query('select result::text r, error from requests')).rows,
    ]);
    expect(dump).not.toContain('비밀스러운고민');
    expect(dump).not.toContain('연락 빈도');
    expect(dump).not.toContain('요지');
  });

  it('같은 requestId 를 다시 보내면 모델을 다시 부르지 않고 저장된 답을 돌려준다', async () => {
    const s = await setup();
    const token = await s.actor();
    const id = await s.room(token);
    const requestId = crypto.randomUUID();
    const a = await s.call('POST', `/v1/rooms/${id}/messages`, token, { requestId, content: '한 번만' });
    const b = await s.call('POST', `/v1/rooms/${id}/messages`, token, { requestId, content: '한 번만' });
    expect(s.calls()).toBe(1);
    expect(b.body).toMatchObject({ status: 'succeeded', replayed: true });
    expect(b.body!.messages).toEqual(a.body!.messages);
    expect((await s.call('GET', `/v1/rooms/${id}`, token)).body!.messages).toHaveLength(2);
    const asked = await s.call('GET', `/v1/requests/${requestId}`, token);
    expect(asked.body).toMatchObject({ status: 'succeeded', roomId: id });
    expect(asked.body!.messages).toEqual(a.body!.messages);
    expect((await s.call('GET', `/v1/requests/${requestId}`, await s.actor())).status).toBe(404);
  });

  it('같은 requestId 가 동시에 두 번 들어와도 한 번만 저장된다', async () => {
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    let n = 0;
    const s = await setup(async () => {
      n += 1;
      await gate;
      return { text: JSON.stringify({ category: 'normal', focus: 'f', memo: {}, reply: '답', card: 'none', episode_use: 'none' }), stop: 'end_turn', usage: { input: 1, output: 1 } };
    });
    const token = await s.actor();
    const id = await s.room(token);
    const requestId = crypto.randomUUID();
    const p1 = s.call('POST', `/v1/rooms/${id}/messages`, token, { requestId, content: '동시에' });
    await new Promise((r) => setTimeout(r, 50));
    const second = await s.call('POST', `/v1/rooms/${id}/messages`, token, { requestId, content: '동시에' });
    expect(second.status).toBe(409);
    expect(second.body!.code).toBe('processing');
    // 같은 방의 다른 요청도 답이 끝날 때까지 받지 않는다
    const other = await s.call('POST', `/v1/rooms/${id}/messages`, token, { requestId: crypto.randomUUID(), content: '끼어들기' });
    expect(other.body!.code).toBe('room_busy');
    expect((await s.call('GET', `/v1/requests/${requestId}`, token)).body!.status).toBe('accepted');
    release();
    expect((await p1).status).toBe(200);
    expect(n).toBe(1);
    expect((await s.call('GET', `/v1/rooms/${id}`, token)).body!.messages).toHaveLength(2);
  });

  it('모델 호출이 실패하면 아무것도 저장하지 않고, 같은 requestId 로 다시 보낼 수 있다', async () => {
    let n = 0;
    const s = await setup(async () => {
      n += 1;
      if (n === 1) throw new Error('모델 장애');
      return { text: JSON.stringify({ category: 'normal', focus: 'f', memo: {}, reply: '이번엔 답', card: 'none', episode_use: 'none' }), stop: 'end_turn', usage: { input: 1, output: 1 } };
    });
    const token = await s.actor();
    const id = await s.room(token);
    const requestId = crypto.randomUUID();
    const failed = await s.call('POST', `/v1/rooms/${id}/messages`, token, { requestId, content: '다시 보낼 말' });
    expect(failed.status).toBeGreaterThanOrEqual(500);
    expect((await s.call('GET', `/v1/rooms/${id}`, token)).body!.messages).toHaveLength(0);
    expect((await s.call('GET', `/v1/requests/${requestId}`, token)).body!.status).toBe('failed');
    const retry = await s.call('POST', `/v1/rooms/${id}/messages`, token, { requestId, content: '다시 보낼 말' });
    expect(retry.status).toBe(200);
    expect(retry.body!.messages.map((m: any) => m.content)).toEqual(['다시 보낼 말', '이번엔 답']);
  });

  it('너무 오래 걸린 앞 시도는, 같은 ID 로 다시 받은 뒤에는 저장하지 못한다', async () => {
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    let n = 0;
    const s = await setup(async () => {
      n += 1;
      if (n === 1) await gate;
      return { text: JSON.stringify({ category: 'normal', focus: 'f', memo: {}, reply: `답${n}`, card: 'none', episode_use: 'none' }), stop: 'end_turn', usage: { input: 1, output: 1 } };
    });
    const token = await s.actor();
    const id = await s.room(token);
    const requestId = crypto.randomUUID();
    const slow = s.call('POST', `/v1/rooms/${id}/messages`, token, { requestId, content: '느린 요청' });
    await new Promise((r) => setTimeout(r, 50));
    s.clock.t = new Date(s.clock.t.getTime() + STALE_MS + 1000);
    expect((await s.call('GET', `/v1/requests/${requestId}`, token)).body).toMatchObject({ status: 'failed', error: 'timeout' });
    const retry = await s.call('POST', `/v1/rooms/${id}/messages`, token, { requestId, content: '느린 요청' });
    expect(retry.status).toBe(200);
    release();
    expect((await slow).body!.code).toBe('superseded');
    expect((await s.call('GET', `/v1/rooms/${id}`, token)).body!.messages.map((m: any) => m.content)).toEqual(['느린 요청', '답2']);
  });

  it('"답장하지 마"는 모델을 부르지 않고 사용자 말만 저장한다', async () => {
    const s = await setup();
    const token = await s.actor();
    const id = await s.room(token);
    await s.call('POST', `/v1/rooms/${id}/messages`, token, { requestId: crypto.randomUUID(), content: '오늘 좀 힘들었어' });
    const res = await s.call('POST', `/v1/rooms/${id}/messages`, token, { requestId: crypto.randomUUID(), content: '답장하지 마' });
    expect(res.body).toMatchObject({ status: 'succeeded', silent: true });
    expect(res.body!.messages.map((m: any) => m.sender)).toEqual(['user']);
    expect(s.calls()).toBe(1);
  });

  it('입력 검증과 아직 연결하지 않은 방', async () => {
    const s = await setup();
    const token = await s.actor();
    const id = await s.room(token);
    expect((await s.call('POST', `/v1/rooms/${id}/messages`, token, { content: '요청 ID 없음' })).status).toBe(400);
    expect((await s.call('POST', `/v1/rooms/${id}/messages`, token, { requestId: crypto.randomUUID(), content: '   ' })).status).toBe(400);
    expect((await s.call('POST', `/v1/rooms/${id}/messages`, token, { requestId: crypto.randomUUID(), content: '가'.repeat(501) })).body!.code).toBe('too_long');
    const seohwa = await s.room(token, 'seohwa');
    expect((await s.call('POST', `/v1/rooms/${seohwa}/messages`, token, { requestId: crypto.randomUUID(), content: '사주 봐줘' })).body!.code).toBe('unsupported_room');
    // 다른 방에서 쓴 requestId 는 다시 쓸 수 없다
    const requestId = crypto.randomUUID();
    await s.call('POST', `/v1/rooms/${id}/messages`, token, { requestId, content: '첫 방' });
    const other = await s.room(token, 'hub-m');
    expect((await s.call('POST', `/v1/rooms/${other}/messages`, token, { requestId, content: '둘째 방' })).body!.code).toBe('request_id_conflict');
    expect(s.calls()).toBe(1);
  });
});

describe('/v1 삭제', () => {
  it('방을 지우면 메시지가 DB 에서 사라진다', async () => {
    const s = await setup();
    const token = await s.actor();
    const id = await s.room(token);
    await s.call('POST', `/v1/rooms/${id}/messages`, token, { requestId: crypto.randomUUID(), content: '지울 말' });
    expect((await s.call('DELETE', `/v1/rooms/${id}`, token)).status).toBe(204);
    expect((await s.client.query('select 1 from messages')).rows).toHaveLength(0);
    expect((await s.client.query('select 1 from rooms')).rows).toHaveLength(0);
    expect((await s.call('GET', `/v1/rooms/${id}`, token)).status).toBe(404);
  });

  it('내 데이터 전체 삭제: 내 것만 모두 지워지고 토큰도 더는 쓸 수 없다', async () => {
    const s = await setup();
    const mine = await s.actor();
    const other = await s.actor();
    const id = await s.room(mine);
    const kept = await s.room(other);
    await s.call('POST', `/v1/rooms/${id}/messages`, mine, { requestId: crypto.randomUUID(), content: '내 말' });
    await s.call('POST', `/v1/rooms/${kept}/messages`, other, { requestId: crypto.randomUUID(), content: '남의 말' });
    expect((await s.call('DELETE', '/v1/me', mine)).status).toBe(204);
    expect((await s.call('GET', '/v1/me', mine)).status).toBe(401);
    const count = async (table: string) => Number((await s.client.query<{ n: number }>(`select count(*)::int n from ${table}`)).rows[0].n);
    expect([await count('actors'), await count('rooms'), await count('messages'), await count('requests')]).toEqual([1, 1, 2, 1]);
    expect((await s.call('GET', `/v1/rooms/${kept}`, other)).body!.messages).toHaveLength(2);
  });
});

describe('/v1 설정', () => {
  it('DB 나 키가 없으면 503, 접근 코드를 걸면 /v1 도 요구한다', async () => {
    const off = createApp({ env: {} });
    const res = await off.request('/v1/actors', { method: 'POST' });
    expect(res.status).toBe(503);
    expect(((await (await off.request('/healthz')).json()) as { storage: boolean }).storage).toBe(false);
    const s = await setup(undefined, { INTERPRET_ACCESS_CODE: 'code-1' });
    expect((await s.call('POST', '/v1/actors')).status).toBe(401);
    expect((await s.call('POST', '/v1/actors', null, undefined, { 'x-access-code': 'code-1' })).status).toBe(201);
  });

  it('허용한 출처만 CORS 응답을 받는다 (Authorization 헤더 포함)', async () => {
    const s = await setup();
    const pre = (origin: string) => s.app.request('/v1/rooms', { method: 'OPTIONS', headers: { origin, 'access-control-request-method': 'POST', 'access-control-request-headers': 'authorization' } });
    const ok = await pre('https://web.example');
    expect(ok.headers.get('access-control-allow-origin')).toBe('https://web.example');
    expect(ok.headers.get('access-control-allow-headers')).toContain('authorization');
    expect((await pre('https://evil.example')).headers.get('access-control-allow-origin')).toBeNull();
  });
});

describe('/v1 서화 오방기 (노션 서화 1.2.1)', () => {
  let s: Awaited<ReturnType<typeof setup>>;
  beforeEach(async () => {
    s = await setup();
  });

  it('하루에 한 번: 두 번째 확정은 저장하지 않고 처음 결과를 돌려준다', async () => {
    const t = await s.actor();
    const before = await s.call('GET', '/v1/seohwa/obang', t);
    expect(before.body).toEqual({ today: null, offer: false }); // 방을 주지 않으면 제안하지 않는다
    const first = await s.call('POST', '/v1/seohwa/obang', t, { slot: 2 });
    expect(first.status).toBe(200);
    expect(first.body!.existing).toBe(false);
    expect(['blue', 'red', 'yellow', 'white', 'black']).toContain(first.body!.result.color);
    expect(first.body!.result).toMatchObject({ slot: 2, date: '2026-12-11' }); // 03:00Z = 한국 12:00
    const again = await s.call('POST', '/v1/seohwa/obang', t, { slot: 4 });
    expect(again.body).toEqual({ result: first.body!.result, existing: true });
    const after = await s.call('GET', '/v1/seohwa/obang', t);
    expect(after.body).toEqual({ today: first.body!.result, offer: false });
  });

  it('한국 시간 자정이 지나면 다시 뽑을 수 있고, 다른 사람과 한도를 나누지 않는다', async () => {
    const a = await s.actor();
    const b = await s.actor();
    await s.call('POST', '/v1/seohwa/obang', a, { slot: 0 });
    expect((await s.call('POST', '/v1/seohwa/obang', b, { slot: 0 })).body!.existing).toBe(false);
    s.clock.t = new Date('2026-12-11T14:59:00.000Z'); // 한국 23:59
    expect((await s.call('POST', '/v1/seohwa/obang', a, { slot: 1 })).body!.existing).toBe(true);
    s.clock.t = new Date('2026-12-11T15:00:00.000Z'); // 한국 12-12 00:00
    const next = await s.call('POST', '/v1/seohwa/obang', a, { slot: 1 });
    expect(next.body!.existing).toBe(false);
    expect(next.body!.result.date).toBe('2026-12-12');
  });

  it('방별 제안 배정은 다시 물어도 같고, 대략 30%이며, 오늘 뽑았으면 제안하지 않는다', async () => {
    const t = await s.actor();
    const ids = Array.from({ length: 300 }, (_, i) => `00000000-0000-4000-8000-${String(i).padStart(12, '0')}`);
    const offers: boolean[] = [];
    for (const id of ids) offers.push((await s.call('GET', `/v1/seohwa/obang?entry=${id}`, t)).body!.offer as boolean);
    const rate = offers.filter(Boolean).length / offers.length;
    expect(rate).toBeGreaterThan(0.2);
    expect(rate).toBeLessThan(0.4);
    expect((await s.call('GET', `/v1/seohwa/obang?entry=${ids[0]}`, t)).body!.offer).toBe(offers[0]);
    await s.call('POST', '/v1/seohwa/obang', t, { slot: 3 });
    const yes = ids[offers.indexOf(true)];
    expect((await s.call('GET', `/v1/seohwa/obang?entry=${yes}`, t)).body!.offer).toBe(false);
  });

  it('잘못된 자리와 이용자 확인 없는 요청은 받지 않는다', async () => {
    const t = await s.actor();
    for (const slot of [-1, 5, 1.5, '2', null]) expect((await s.call('POST', '/v1/seohwa/obang', t, { slot })).status).toBe(400);
    expect((await s.call('POST', '/v1/seohwa/obang', null, { slot: 1 })).status).toBe(401);
    expect((await s.call('GET', '/v1/seohwa/obang', t)).body!.today).toBeNull();
  });

  it('내 데이터를 지우면 오방기 기록도 지워진다', async () => {
    const t = await s.actor();
    await s.call('POST', '/v1/seohwa/obang', t, { slot: 1 });
    await s.call('DELETE', '/v1/me', t);
    expect((await s.raw.rows('select count(*)::int as n from obang_draws'))[0].n).toBe(0);
  });
});

describe('/v1 서화 오늘의 연애운·연애 성향 (노션 서화 1.5·4절)', () => {
  let s: Awaited<ReturnType<typeof setup>>;
  const birth = { year: 1990, month: 5, day: 20, hour: 9, minute: 30, isLunar: false, isLeapMonth: false, gender: 'female' };
  const seen: string[] = [];
  beforeEach(async () => {
    seen.length = 0;
    let n = 0;
    s = await setup(async (args) => {
      n += 1;
      seen.push(String(args.system));
      return { text: JSON.stringify({ category: 'normal', focus: 'f', memo: { situation: '모름', concern: '', partner: '', facts: [] }, reply: `풀이 ${n}`, card: 'none', evidence: ['dayMaster'] }), stop: 'end_turn', usage: { input: 1, output: 1 } };
    });
  });

  it('오늘의 연애운은 하루 한 번 만들고, 같은 날 다시 요청하면 모델을 부르지 않고 같은 결과를 준다', async () => {
    const t = await s.actor();
    const first = await s.call('POST', '/v1/seohwa/reading', t, { kind: 'daily', birth, text: '오늘의 연애운 봐줘' });
    expect(first.status).toBe(200);
    expect(first.body).toMatchObject({ kind: 'daily', reply: '풀이 1', reused: false });
    expect(first.body!.evidence[0].key).toBe('dayMaster');
    expect(seen[0]).toContain('"stage":"daily"');
    expect(seen[0]).toContain('"daily_context":{"date":"2026-12-11","day_flow":');
    const again = await s.call('POST', '/v1/seohwa/reading', t, { kind: 'daily', birth });
    expect(again.body).toMatchObject({ reply: '풀이 1', reused: true });
    expect(seen.length).toBe(1);
    s.clock.t = new Date('2026-12-11T15:00:00.000Z'); // 한국 12-12 00:00
    expect((await s.call('POST', '/v1/seohwa/reading', t, { kind: 'daily', birth })).body).toMatchObject({ reply: '풀이 2', reused: false });
  });

  it('연애 성향은 최초 한 번이고 날짜가 바뀌어도 같은 결과다. 오늘의 연애운과 따로 센다', async () => {
    const t = await s.actor();
    expect((await s.call('POST', '/v1/seohwa/reading', t, { kind: 'profile', birth })).body).toMatchObject({ reply: '풀이 1', reused: false });
    expect(seen[0]).toContain('"stage":"profile"');
    expect(seen[0]).not.toContain('"daily_context":');
    expect((await s.call('POST', '/v1/seohwa/reading', t, { kind: 'daily', birth })).body).toMatchObject({ reply: '풀이 2', reused: false });
    s.clock.t = new Date('2026-12-20T03:00:00.000Z');
    expect((await s.call('POST', '/v1/seohwa/reading', t, { kind: 'profile', birth })).body).toMatchObject({ reply: '풀이 1', reused: true });
  });

  it('같은 조건(같은 원국)의 결과만 다시 보여 준다. 무료분을 쓴 뒤 생년월일을 바꾸면 이전 결과를 내지 않고 모델도 부르지 않는다', async () => {
    const t = await s.actor();
    const other = { ...birth, day: 21 };
    await s.call('POST', '/v1/seohwa/reading', t, { kind: 'daily', birth });
    await s.call('POST', '/v1/seohwa/reading', t, { kind: 'profile', birth });
    expect((await s.call('POST', '/v1/seohwa/reading', t, { kind: 'daily', birth: other })).body).toEqual({ kind: 'daily', blocked: 'free_used', reused: false });
    expect((await s.call('POST', '/v1/seohwa/reading', t, { kind: 'profile', birth: other })).body).toEqual({ kind: 'profile', blocked: 'free_used', reused: false });
    expect(seen.length).toBe(2);
    // 원래 생년월일로 돌아오면 그 결과를 다시 본다
    expect((await s.call('POST', '/v1/seohwa/reading', t, { kind: 'daily', birth })).body).toMatchObject({ reply: '풀이 1', reused: true });
    // 다음 날에는 바뀐 생년월일로 새로 볼 수 있다
    s.clock.t = new Date('2026-12-11T15:00:00.000Z');
    expect((await s.call('POST', '/v1/seohwa/reading', t, { kind: 'daily', birth: other })).body).toMatchObject({ reply: '풀이 3', reused: false });
    // 출생 정보 원문은 남기지 않는다
    expect(String((await s.raw.rows('select condition_sig from seohwa_readings limit 1'))[0].condition_sig)).toMatch(/^[0-9a-f]{32}$/);
  });

  it('본문은 암호화해 저장하고, 출생 정보가 없으면 만들지 않으며, 내 데이터를 지우면 함께 지워진다', async () => {
    const t = await s.actor();
    expect((await s.call('POST', '/v1/seohwa/reading', t, { kind: 'daily' })).status).toBe(400);
    expect((await s.call('POST', '/v1/seohwa/reading', t, { kind: 'weekly', birth })).status).toBe(400);
    expect((await s.raw.rows('select count(*)::int as n from seohwa_readings'))[0].n).toBe(0);
    await s.call('POST', '/v1/seohwa/reading', t, { kind: 'daily', birth });
    const rows = await s.raw.rows("select encode(content_enc, 'escape') as c from seohwa_readings");
    expect(rows.length).toBe(1);
    expect(String(rows[0].c)).not.toContain('풀이');
    await s.call('DELETE', '/v1/me', t);
    expect((await s.raw.rows('select count(*)::int as n from seohwa_readings'))[0].n).toBe(0);
  });
});

describe('/v1 상담 기억 (노션 최종기획안 1.9·1.9.1·1.9.2)', () => {
  let s: Awaited<ReturnType<typeof setup>>;
  beforeEach(async () => {
    s = await setup();
  });
  const say = (t: string, room: string, content: string) => s.call('POST', `/v1/rooms/${room}/messages`, t, { requestId: crypto.randomUUID(), content });
  const REF = '11111111-1111-4111-8111-111111111111';

  it('꺼져 있으면 만들지 않는다. 켠 뒤에 시작한 상담에서만 방마다 최신 요약 한 건을 만든다', async () => {
    const t = await s.actor();
    const before = await s.room(t);
    await say(t, before, '연락이 뜸해졌어');
    expect((await s.call('GET', '/v1/memories', t)).body).toEqual({ items: [] });
    expect((await s.raw.rows('select count(*)::int as n from memories'))[0].n).toBe(0);

    s.clock.t = new Date('2026-12-11T04:00:00.000Z');
    await s.call('PUT', '/v1/settings/memory', t, { on: true });
    // 켜기 전에 보낸 말이 있는 방은 소급하지 않는다
    s.clock.t = new Date('2026-12-11T04:01:00.000Z');
    await say(t, before, '답장이 늦어');
    expect((await s.call('GET', '/v1/memories', t)).body!.items).toEqual([]);
    // 켠 뒤에 시작한 방
    const after = await s.room(t, 'hub-m');
    await say(t, after, '연락이 줄었어');
    await say(t, after, '답장도 늦어');
    const items = (await s.call('GET', '/v1/memories', t)).body!.items;
    expect(items.length).toBe(1);
    expect(items[0]).toMatchObject({ character: 'hub-m', topic: 'contact', summary: '연애중 · 연락 빈도' });
    // 요약은 암호화해 저장한다
    expect(String((await s.raw.rows("select encode(summary_enc, 'escape') as c from memories"))[0].c)).not.toContain('연락');
  });

  it('서버에 대화를 저장하지 않는 방은 화면이 보낸 상담 메모로 만든다. 고민이 없으면 만들지 않고 상대 이름·사실 목록은 넣지 않는다', async () => {
    const t = await s.actor();
    expect((await s.call('PUT', `/v1/memories/room/${REF}`, t, { character: 'saju-master', situation: '이별', concern: '헤어진 사람과 재회' })).body).toEqual({ saved: false }); // 꺼짐
    await s.call('PUT', '/v1/settings/memory', t, { on: true });
    expect((await s.call('PUT', `/v1/memories/room/${REF}`, t, { character: 'saju-master', situation: '모름', concern: '' })).body).toEqual({ saved: false });
    expect((await s.call('PUT', `/v1/memories/room/${REF}`, t, { character: 'saju-master', situation: '이별', concern: '헤어진 사람과 재회', partner: '지훈', facts: ['3년 만남'] })).body).toEqual({ saved: true });
    await s.call('PUT', `/v1/memories/room/${REF}`, t, { character: 'saju-master', situation: '이별', concern: '헤어진 사람과 다시 만나고 싶음' });
    const items = (await s.call('GET', '/v1/memories', t)).body!.items;
    expect(items).toMatchObject([{ character: 'saju-master', topic: 'reunion', summary: '이별 · 헤어진 사람과 다시 만나고 싶음' }]);
    expect(JSON.stringify(items)).not.toContain('지훈');
  });

  it('요약을 고치고 지울 수 있다. 남의 기억은 건드릴 수 없다', async () => {
    const a = await s.actor();
    const b = await s.actor();
    await s.call('PUT', '/v1/settings/memory', a, { on: true });
    await s.call('PUT', `/v1/memories/room/${REF}`, a, { character: 'saju-master', situation: '연애중', concern: '자주 다툼' });
    const id = (await s.call('GET', '/v1/memories', a)).body!.items[0].id;
    expect((await s.call('PUT', `/v1/memories/${id}`, b, { summary: 'x' })).status).toBe(404);
    expect((await s.call('DELETE', `/v1/memories/${id}`, b)).status).toBe(404);
    expect((await s.call('PUT', `/v1/memories/${id}`, a, { summary: '연락 문제로 서운함' })).body!.items[0]).toMatchObject({ summary: '연락 문제로 서운함', topic: 'contact' });
    expect((await s.call('DELETE', `/v1/memories/${id}`, a)).status).toBe(204);
    expect((await s.call('GET', '/v1/memories', a)).body!.items).toEqual([]);
  });

  it('끄면 저장된 기억을 모두 지우고, 다시 켜도 복구되지 않는다. 방을 지우면 그 방의 기억도 지워진다', async () => {
    const t = await s.actor();
    await s.call('PUT', '/v1/settings/memory', t, { on: true });
    const room = await s.room(t);
    await say(t, room, '연락이 줄었어');
    await s.call('PUT', `/v1/memories/room/${REF}`, t, { character: 'saju-master', situation: '연애중', concern: '자주 다툼' });
    expect((await s.call('GET', '/v1/memories', t)).body!.items.length).toBe(2);
    await s.call('DELETE', `/v1/rooms/${room}`, t);
    expect((await s.call('GET', '/v1/memories', t)).body!.items.length).toBe(1);
    await s.call('DELETE', `/v1/memories/room/${REF}`, t);
    expect((await s.call('GET', '/v1/memories', t)).body!.items.length).toBe(0);
    await s.call('PUT', `/v1/memories/room/${REF}`, t, { character: 'saju-master', situation: '연애중', concern: '자주 다툼' });
    await s.call('PUT', '/v1/settings/memory', t, { on: false });
    expect((await s.raw.rows('select count(*)::int as n from memories'))[0].n).toBe(0);
    await s.call('PUT', '/v1/settings/memory', t, { on: true });
    expect((await s.call('GET', '/v1/memories', t)).body!.items).toEqual([]);
  });

  it('서화의 고민 질문: 켜져 있고 다른 방의 최근 기억에 주제가 있을 때만 그 주제로 묻는다', async () => {
    const t = await s.actor();
    const other = '22222222-2222-4222-8222-222222222222';
    expect((await s.call('GET', `/v1/seohwa/opening?visit=return&room=${other}`, t)).body!.question).toBeNull();
    await s.call('PUT', '/v1/settings/memory', t, { on: true });
    await s.call('PUT', `/v1/memories/room/${REF}`, t, { character: 'hub-f', situation: '연애중', concern: '자주 다툼' });
    expect((await s.call('GET', `/v1/seohwa/opening?visit=return&room=${other}`, t)).body!.question).toBe('오늘은 다퉜던 일 때문에 왔니?');
    expect((await s.call('GET', `/v1/seohwa/opening?visit=return&room=${REF}`, t)).body!.question).toBeNull(); // 같은 방의 기억은 쓰지 않는다
    expect((await s.call('GET', `/v1/seohwa/opening?visit=first&room=${other}`, t)).body!.question).toBe('오늘은 다퉜던 일 때문에 왔니?'); // 첫 방문에도 쓴다
    expect((await s.call('GET', `/v1/seohwa/opening?visit=return&room=${other}&fresh=1`, t)).body!.question).toBeNull(); // 새 고민에는 쓰지 않는다
    await s.call('PUT', '/v1/settings/memory', t, { on: false });
    expect((await s.call('GET', `/v1/seohwa/opening?visit=return&room=${other}`, t)).body!.question).toBeNull();
  });
});

describe('/v1 같은 고민 4회 → 특수기능 제안 (노션 최종기획안 1.3.1)', () => {
  let s: Awaited<ReturnType<typeof setup>>;
  let next: { worry: string; fit: boolean; requested: boolean };
  beforeEach(async () => {
    next = { worry: 'same_worry', fit: false, requested: false };
    let n = 0;
    s = await setup(async () => {
      n += 1;
      return { text: JSON.stringify({ category: 'normal', focus: 'f', memo: { situation: '이별', concern: '헤어진 사람 생각', partner: '', facts: [] }, reply: `답 ${n}`, card: 'none', episode_use: 'none', worry: next.worry, handoff_fit: next.fit, handoff_requested: next.requested }), stop: 'end_turn', usage: { input: 1, output: 1 } };
    });
  });
  const say = async (t: string, room: string, content = '그 사람이 자꾸 생각나') => (await s.call('POST', `/v1/rooms/${room}/messages`, t, { requestId: crypto.randomUUID(), content })).body!.messages.find((m: any) => m.sender === 'character');
  const state = async (room: string) => (await s.raw.rows(`select worry from rooms where id = '${room}'`))[0].worry as { count: number; shown: boolean; declined: boolean; accepted: boolean };

  it('같은 고민의 정상 답변이 4회 이상이고 맥락이 맞을 때 한 번만 제안한다. 짧은 반응은 세지 않는다', async () => {
    const t = await s.actor();
    await s.unlimited();
    const room = await s.room(t, 'hub-f');
    next.fit = true;
    for (let i = 0; i < 3; i += 1) expect((await say(t, room)).handoff).toBeUndefined();
    next.worry = 'small_talk';
    expect((await say(t, room, 'ㅇㅇ')).handoff).toBeUndefined();
    expect((await state(room)).count).toBe(3);
    next.worry = 'same_worry';
    next.fit = false; // 문답이 진행 중이면 보류
    expect((await say(t, room)).handoff).toBeUndefined();
    next.fit = true;
    expect((await say(t, room)).handoff).toBe('seohwa');
    expect(await state(room)).toMatchObject({ count: 5, shown: true, declined: false });
    expect((await s.call('GET', `/v1/rooms/${room}`, t)).body!.room.handoffOpen).toBe(true);
    // 선택지를 누르지 않고 다음 말을 보내면 닫힌다. 같은 고민으로는 다시 제안하지 않는다
    const after = await say(t, room);
    expect(after.handoff).toBeUndefined();
    expect(after.handoffClosed).toBe('무당 서화');
    expect((await say(t, room)).handoffClosed).toBeUndefined();
    expect((await s.call('GET', `/v1/rooms/${room}`, t)).body!.room.handoffOpen).toBe(false);
  });

  it('거절하면 같은 고민에는 다시 권하지 않고, 새 고민으로 바뀌어 다시 4회가 되면 한 번 더 제안할 수 있다. 직접 요청은 횟수와 무관하다', async () => {
    const t = await s.actor();
    await s.unlimited();
    const room = await s.room(t, 'hub-f');
    expect((await s.call('POST', `/v1/rooms/${room}/handoff`, t, { action: 'decline' })).status).toBe(409);
    next.fit = true;
    for (let i = 0; i < 4; i += 1) await say(t, room);
    expect((await s.call('POST', `/v1/rooms/${room}/handoff`, t, { action: 'decline' })).body).toMatchObject({ target: 'seohwa', declined: true });
    const again = await say(t, room);
    expect(again.handoff).toBeUndefined();
    expect(again.handoffClosed).toBeUndefined(); // 이미 버튼으로 닫았다
    next.worry = 'new_worry';
    await say(t, room, '이번엔 회사 동료가 신경 쓰여');
    expect(await state(room)).toMatchObject({ count: 1, shown: false, declined: false });
    next.worry = 'same_worry';
    await say(t, room);
    await say(t, room);
    expect((await say(t, room)).handoff).toBe('seohwa');
    await s.call('POST', `/v1/rooms/${room}/handoff`, t, { action: 'accept' });
    expect(await state(room)).toMatchObject({ accepted: true });
    // 직접 요청
    const room2 = await s.room(t, 'hub-f');
    next.fit = false;
    next.requested = true;
    expect((await say(t, room2, '서화한테 사주로 물어보고 싶어')).handoff).toBe('seohwa');
  });

  it('이성현 → 진실우: 직접 요청하면 바로 카톡 분석을 제안한다 (노션 진실우 3.2)', async () => {
    const t = await s.actor();
    await s.unlimited();
    const room = await s.room(t, 'seonghyun');
    next.fit = true;
    next.requested = true;
    expect((await say(t, room)).handoff).toBe('detective');
    expect(await state(room)).toMatchObject({ shown: true });
  });
});

describe('/v1 대화 연습 (노션 최종기획안 3.1, 일반 연애상담 07)', () => {
  let s: Awaited<ReturnType<typeof setup>>;
  let offer = false;
  let noteOut: string | null = '그 사람 / 헤어진 지 한 달 / 먼저 안부 묻기';
  const seen: { system: string; user: string }[] = [];
  beforeEach(async () => {
    offer = false;
    noteOut = '그 사람 / 헤어진 지 한 달 / 먼저 안부 묻기';
    seen.length = 0;
    let n = 0;
    s = await setup(async (args) => {
      const system = String(args.system);
      seen.push({ system, user: String(args.user) });
      if (system.includes('상대 노트 초안')) {
        if (noteOut === null) throw new Error('model down');
        return { text: JSON.stringify({ note: noteOut }), stop: 'end_turn', usage: { input: 1, output: 1 } };
      }
      if (system.includes('[연습 중 조언]')) return { text: JSON.stringify({ category: 'normal', advice: '먼저 인정해 주면 어때요?', suggestion: '"갑자기 연락해서 미안해."' }), stop: 'end_turn', usage: { input: 1, output: 1 } };
      if (system.includes("'가상 상대' 역할")) {
        n += 1;
        return { text: JSON.stringify({ category: String(args.user).includes('위험') ? 'violence_victim' : 'normal', reply: `가상 답 ${n}` }), stop: 'end_turn', usage: { input: 1, output: 1 } };
      }
      return { text: JSON.stringify({ category: 'normal', focus: 'f', memo: { situation: '이별', concern: '먼저 연락할지', partner: '', facts: [] }, reply: '저랑 연습해 볼래요?', card: 'none', episode_use: 'none', worry: 'same_worry', handoff_fit: false, handoff_requested: false, practice_offer: offer }), stop: 'end_turn', usage: { input: 1, output: 1 } };
    });
  });
  const say = async (t: string, room: string, content: string) => s.call('POST', `/v1/rooms/${room}/messages`, t, { requestId: crypto.randomUUID(), content });
  const reply = (r: Awaited<ReturnType<typeof say>>) => r.body!.messages.find((m: any) => m.sender !== 'user');
  const PID = '33333333-3333-4333-8333-333333333333';

  it('제안: 박소영·이성현의 답에만 칩이 붙고, 누르지 않고 다음 말을 보내면 이 고민에서는 다시 권하지 않는다', async () => {
    const t = await s.actor();
    const room = await s.room(t, 'soeun');
    offer = true;
    expect(reply(await say(t, room, '헤어진 사람한테 먼저 연락하고 싶은데 뭐라고 보낼지 모르겠어')).practiceOffer).toBe(true);
    expect((await s.call('GET', `/v1/rooms/${room}`, t)).body!.room.practiceOpen).toBe(true);
    offer = false;
    await say(t, room, '음 그냥 얘기만 할래');
    expect((await s.call('GET', `/v1/rooms/${room}`, t)).body!.room.practiceOpen).toBe(false);
    expect(seen[seen.length - 1].system).toContain('practice_offer: 대화 연습 제안'); // 방금 요청까지는 허용 상태였다
    await say(t, room, '그래도 고민돼');
    expect(seen[seen.length - 1].system).toContain('연습을 다시 권하지 말고 false');
    // 김고은은 연습을 제안하지 않는다
    const other = await s.room(t, 'hub-f');
    offer = true;
    expect(reply(await say(t, other, '뭐라고 보낼지 모르겠어')).practiceOffer).toBeUndefined();
    expect((await s.call('POST', `/v1/rooms/${other}/practice`, t, { id: PID })).status).toBe(400);
  });

  it('수락: 새 연습방을 만들고, 그 상담방에서 내가 한 말만으로 100자 이내 노트 초안을 저장한다. 같은 수락은 한 방이다', async () => {
    const t = await s.actor();
    const room = await s.room(t, 'soeun');
    const elsewhere = await s.room(t, 'hub-f');
    await say(t, elsewhere, '다른 방의 비밀 이야기');
    await say(t, room, '헤어진 지 한 달 됐고 먼저 안부를 묻고 싶어');
    noteOut = 'ㄱ'.repeat(150);
    const made = await s.call('POST', `/v1/rooms/${room}/practice`, t, { id: PID, title: '12월 11일 연습' });
    expect(made.status).toBe(201);
    expect(made.body!.room).toMatchObject({ id: PID, kind: 'practice', character: 'soeun', parentId: room, title: '12월 11일 연습', noteConfirmed: false });
    expect(made.body!.room.note.length).toBe(100);
    expect(made.body!.trial).toEqual({ left: 2, total: 2, advice: 1 });
    const noteCall = seen.find((x) => x.system.includes('상대 노트 초안'))!;
    expect(noteCall.user).toContain('헤어진 지 한 달 됐고');
    expect(noteCall.user).not.toContain('다른 방의 비밀');
    expect(noteCall.user).not.toContain('연습해 볼래요'); // 상담사의 말은 넣지 않는다
    const calls = seen.length;
    const again = await s.call('POST', `/v1/rooms/${room}/practice`, t, { id: PID });
    expect(again.status).toBe(200);
    expect(seen.length).toBe(calls); // 초안을 다시 만들지 않는다
    expect((await s.raw.rows("select count(*)::int as n from rooms where kind = 'practice'"))[0].n).toBe(1);
    // 노트는 암호화해 저장한다
    expect(String((await s.raw.rows("select encode(note_enc, 'escape') as c from rooms where kind = 'practice'"))[0].c)).not.toContain('ㄱㄱ');
  });

  it('초안을 만들지 못해도 방은 생기고, 같은 방에서 다시 만든다. 확인 전에는 연습을 보낼 수 없다', async () => {
    const t = await s.actor();
    const room = await s.room(t, 'seonghyun');
    await say(t, room, '답장이 늦는 이유를 물어보고 싶어');
    noteOut = null;
    const made = await s.call('POST', `/v1/rooms/${room}/practice`, t, { id: PID });
    expect(made.body!.room.note).toBeNull();
    expect((await s.call('POST', `/v1/rooms/${PID}/note`, t, { action: 'confirm' })).status).toBe(409);
    expect((await s.call('POST', `/v1/rooms/${PID}/note`, t, { action: 'retry' })).status).toBe(409);
    noteOut = '그 사람 / 썸 / 답장이 늦은 이유 묻기';
    expect((await s.call('POST', `/v1/rooms/${PID}/note`, t, { action: 'retry' })).body!.room.note).toBe('그 사람 / 썸 / 답장이 늦은 이유 묻기');
    expect((await say(t, PID, '요즘 바빠?')).body!.code).toBe('note_required');
    expect((await s.call('POST', `/v1/rooms/${PID}/note`, t, { action: 'confirm' })).body!.room.noteConfirmed).toBe(true);
  });

  it('체험: 정상 저장된 가상 답변 2회까지. 세 번째는 만들기 전에 막고, 방을 새로 만들어도 횟수는 이어진다. 안전 안내는 세지 않는다', async () => {
    const t = await s.actor();
    const room = await s.room(t, 'soeun');
    await say(t, room, '먼저 안부를 묻고 싶어');
    await s.call('POST', `/v1/rooms/${room}/practice`, t, { id: PID });
    await s.call('POST', `/v1/rooms/${PID}/note`, t, { action: 'confirm' });
    const first = await say(t, PID, '잘 지내?');
    expect(reply(first)).toMatchObject({ sender: 'virtual_partner', content: '가상 답 1' });
    expect(first.body!.trial.left).toBe(1);
    expect(seen[seen.length - 1].system).toContain('그 사람 / 헤어진 지 한 달 / 먼저 안부 묻기');
    const risky = await say(t, PID, '위험한 말');
    expect(reply(risky).sender).toBe('fixed');
    expect(reply(risky).content).toContain('연습은 여기서 잠깐 멈출게요');
    expect(risky.body!.trial.left).toBe(1);
    expect((await say(t, PID, '그냥 생각나서')).body!.trial.left).toBe(0);
    const third = await say(t, PID, '시간 돼?');
    expect(third.status).toBe(403);
    expect(third.body).toMatchObject({ code: 'login_required' });
    expect((await s.raw.rows(`select count(*)::int as n from messages where room_id = '${PID}'`))[0].n).toBe(6); // 세 번째 말은 저장하지 않는다
    // 방을 지우고 다른 상담사로 새로 만들어도 체험은 돌아오지 않는다
    await s.call('DELETE', `/v1/rooms/${PID}`, t);
    const room2 = await s.room(t, 'seonghyun');
    await say(t, room2, '답장이 늦는 이유를 묻고 싶어');
    const P2 = '44444444-4444-4444-8444-444444444444';
    expect((await s.call('POST', `/v1/rooms/${room2}/practice`, t, { id: P2 })).body!.trial.left).toBe(0);
    // 다른 사람의 체험과 섞이지 않는다
    const u = await s.actor();
    const r3 = await s.room(u, 'soeun');
    await say(u, r3, '먼저 연락하고 싶어');
    expect((await s.call('POST', `/v1/rooms/${r3}/practice`, u, { id: '55555555-5555-4555-8555-555555555555' })).body!.trial.left).toBe(2);
  });
});

describe('/v1 대화 연습 2단계: 조언·실제 답장·새 상황 (노션 일반 연애상담 07·09)', () => {
  let s: Awaited<ReturnType<typeof setup>>;
  const seen: { system: string; history: unknown }[] = [];
  const PID = '66666666-6666-4666-8666-666666666666';
  beforeEach(async () => {
    seen.length = 0;
    let n = 0;
    s = await setup(async (args) => {
      const system = String(args.system);
      seen.push({ system, history: args.history });
      if (system.includes('상대 노트 초안')) return { text: JSON.stringify({ note: '그 사람 / 헤어진 지 한 달 / 안부 묻기' }), stop: 'end_turn', usage: { input: 1, output: 1 } };
      if (system.includes('[연습 중 조언]')) return { text: JSON.stringify({ category: 'normal', advice: '먼저 인정해 주면 어때요?', suggestion: '"갑자기 연락해서 미안해."' }), stop: 'end_turn', usage: { input: 1, output: 1 } };
      if (system.includes("'가상 상대' 역할")) return { text: JSON.stringify({ category: 'normal', reply: `가상 답 ${(n += 1)}` }), stop: 'end_turn', usage: { input: 1, output: 1 } };
      return { text: JSON.stringify({ category: 'normal', focus: 'f', memo: { situation: '이별', concern: '연락', partner: '', facts: [] }, reply: '응', card: 'none', episode_use: 'none', worry: 'same_worry', handoff_fit: false, handoff_requested: false, practice_offer: true }), stop: 'end_turn', usage: { input: 1, output: 1 } };
    });
  });
  const open = async () => {
    const t = await s.actor();
    const room = await s.room(t, 'soeun');
    await s.call('POST', `/v1/rooms/${room}/messages`, t, { requestId: crypto.randomUUID(), content: '먼저 안부를 묻고 싶어' });
    await s.call('POST', `/v1/rooms/${room}/practice`, t, { id: PID });
    await s.call('POST', `/v1/rooms/${PID}/note`, t, { action: 'confirm' });
    return t;
  };
  const say = (t: string, content: string) => s.call('POST', `/v1/rooms/${PID}/messages`, t, { requestId: crypto.randomUUID(), content });

  it('조언: 가상 답을 받은 뒤에만, 무료 1회. 같은 요청은 한 번만 세고 추천 문장은 따옴표 없이 돌려준다', async () => {
    const t = await open();
    const rid = crypto.randomUUID();
    expect((await s.call('POST', `/v1/rooms/${PID}/advice`, t, { requestId: rid })).body!.code).toBe('no_reply_yet');
    await say(t, '잘 지내?');
    const first = await s.call('POST', `/v1/rooms/${PID}/advice`, t, { requestId: rid });
    expect(first.body!.message).toMatchObject({ sender: 'advice', content: '먼저 인정해 주면 어때요?', suggestion: '갑자기 연락해서 미안해.' });
    expect(first.body!.usage).toMatchObject({ advice: 0, left: 1 }); // 조언은 체험 횟수를 쓰지 않는다
    const advice = seen[seen.length - 1];
    expect(advice.system).toContain('"character_prompt":{"name":"박소영"');
    expect(advice.system).toContain('보낼 문장의 표현을 다듬는다');
    expect(advice.system).toContain('그 사람 / 헤어진 지 한 달 / 안부 묻기');
    const again = await s.call('POST', `/v1/rooms/${PID}/advice`, t, { requestId: rid });
    expect(again.body).toMatchObject({ replayed: true });
    expect((await s.raw.rows("select count(*)::int as n from messages where sender = 'advice'"))[0].n).toBe(1);
    // 무료 조언을 다 쓰면 만들기 전에 알린다 (턴 차감은 로그인 뒤)
    // 무료 조언이 없으면 일반 상담 1턴을 쓴다: 먼저 확인받고, 확인한 요청만 만들며 공용 턴이 1 줄어든다
    const askTurn = await s.call('POST', `/v1/rooms/${PID}/advice`, t, { requestId: crypto.randomUUID() });
    expect(askTurn.status).toBe(402);
    expect(askTurn.body).toMatchObject({ code: 'advice_turn', source: 'anon' });
    const leftBefore = (await s.call('GET', '/v1/turns?character=soeun', t)).body!.left;
    expect((await s.call('POST', `/v1/rooms/${PID}/advice`, t, { requestId: crypto.randomUUID(), confirm: true })).status).toBe(200);
    expect((await s.call('GET', '/v1/turns?character=soeun', t)).body!.left).toBe(leftBefore - 1);
    // 방을 지워도 사용 이력은 유지된다
    await s.call('DELETE', `/v1/rooms/${PID}`, t);
    expect((await s.raw.rows('select advice_used, practice_replies from actor_settings'))[0]).toMatchObject({ advice_used: 1, practice_replies: 1 });
  });

  it('실제 답장 반영과 새 상황은 무료이고 가상 답변으로 세지 않는다. 다음 가상 답변의 맥락에만 들어간다', async () => {
    const t = await open();
    await say(t, '잘 지내?');
    const real = await s.call('POST', `/v1/rooms/${PID}/practice-context`, t, { type: 'real_reply', content: '응 잘 지내. 갑자기 왜?' });
    expect(real.body!.message).toMatchObject({ sender: 'real_reply', content: '응 잘 지내. 갑자기 왜?' });
    const next = await say(t, '그냥 생각나서');
    expect(next.body!.trial.left).toBe(0); // 가상 답변 2건만 셌다
    expect(JSON.stringify(seen[seen.length - 1].history)).toContain('(실제 답장) 응 잘 지내. 갑자기 왜?');
    const sit = await s.call('POST', `/v1/rooms/${PID}/practice-context`, t, { type: 'situation', content: '약속을 잡은 뒤' });
    expect(sit.body!.message).toMatchObject({ sender: 'fixed', situation: true });
    expect((await s.call('POST', `/v1/rooms/${PID}/practice-context`, t, { type: 'other', content: 'x' })).status).toBe(400);
    // 노트는 바뀌지 않는다
    expect((await s.call('GET', `/v1/rooms/${PID}`, t)).body!.room.note).toBe('그 사람 / 헤어진 지 한 달 / 안부 묻기');
  });
});

describe('/v1 시험용 로그인과 크레딧 (2026-12-14 결정)', () => {
  it('꺼져 있으면 주소가 없다. DEV_LOGIN=1 이어도 접근 코드가 없으면 켜지지 않는다', async () => {
    const off = await setup();
    const t = await off.actor();
    expect((await off.call('GET', '/v1/account', t)).body).toEqual({ member: false, dev: false, credits: 0, devLogin: false });
    expect((await off.call('POST', '/v1/dev/login', t)).status).toBe(404);
    const noCode = await setup(undefined, { DEV_LOGIN: '1' });
    expect((await noCode.call('POST', '/v1/dev/login', await noCode.actor())).status).toBe(404);
  });

  it('켜져 있으면 지금 이용자가 회원이 되고 시험용 크레딧을 한 번만 받는다. 로그아웃해도 잔액과 기록은 남는다', async () => {
    const s = await setup(undefined, { DEV_LOGIN: '1', INTERPRET_ACCESS_CODE: 'code' });
    const h = { 'x-access-code': 'code' };
    const t = (await s.call('POST', '/v1/actors', null, undefined, h)).body!.token as string;
    expect((await s.call('GET', '/v1/account', t, undefined, h)).body).toMatchObject({ member: false, devLogin: true });
    expect((await s.call('POST', '/v1/dev/login', t, undefined, h)).body).toEqual({ member: true, dev: true, credits: 100, devLogin: true });
    expect((await s.call('POST', '/v1/dev/login', t, undefined, h)).body!.credits).toBe(100);
    expect((await s.call('POST', '/v1/dev/logout', t, undefined, h)).body).toMatchObject({ member: false, dev: true, credits: 100 });
    expect((await s.call('POST', '/v1/dev/login', t, undefined, h)).body).toMatchObject({ member: true, credits: 100 });
    expect((await s.app.request('/healthz')).ok).toBe(true);
    expect(((await (await s.app.request('/healthz')).json()) as { devLogin: boolean }).devLogin).toBe(true);
  });
});

describe('/v1 서화 궁합·부적의 로그인과 이용 조건 (노션 서화 1.5·1.7·4절)', () => {
  const h = { 'x-access-code': 'code' };
  const birth = { year: 1990, month: 5, day: 20, hour: 9, minute: 30, isLunar: false, isLeapMonth: false, gender: 'female' };
  const partner = { label: '지훈', birth: { year: 1988, month: 3, day: 15, hour: null, minute: 0, isLunar: false, isLeapMonth: false, gender: 'male' } };
  let mode: 'normal' | 'safety' | 'reject' = 'normal';
  let calls = 0;
  const open = async () => {
    mode = 'normal';
    calls = 0;
    const s = await setup(
      async (args) => {
        calls += 1;
        if (String(args.system).includes('"stage":"talisman_create"')) return { text: JSON.stringify({ category: mode === 'reject' ? 'harmful_request' : 'normal', meaning: mode === 'reject' ? '' : '서로 끝까지 듣자는 뜻을 담았어.', action: mode === 'reject' ? '' : '오늘 한 번은 끝까지 들어 보게.' }), stop: 'end_turn', usage: { input: 1, output: 1 } };
        return { text: JSON.stringify({ category: mode === 'safety' ? 'violence_victim' : 'normal', focus: 'f', memo: { situation: '모름', concern: '', partner: '', facts: [] }, reply: '자네와 지훈은 기대는 데가 있구나.', card: 'none', evidence: [] }), stop: 'end_turn', usage: { input: 1, output: 1 } };
      },
      { DEV_LOGIN: '1', INTERPRET_ACCESS_CODE: 'code' },
    );
    const t = (await s.call('POST', '/v1/actors', null, undefined, h)).body!.token as string;
    return { s, t, post: (path: string, body: unknown) => s.call('POST', path, t, body, h) };
  };
  const compatBody = { birth, partner, messages: [{ role: 'user', content: '지훈과의 궁합을 봐줘.' }] };

  it('궁합: 비로그인은 로그인 요청, 회원은 최초 1회 무료, 이후에는 비용을 확인한 요청만 5크레딧으로 실행한다', async () => {
    const { post } = await open();
    expect((await post('/v1/seohwa/compat', compatBody)).body).toMatchObject({ code: 'login_required', error: '로그인하면 첫 궁합 풀이를 무료로 볼 수 있어요.' });
    expect(calls).toBe(0);
    await post('/v1/dev/login', undefined);
    const first = await post('/v1/seohwa/compat', compatBody);
    expect(first.body).toMatchObject({ charged: 0, compat: { label: '지훈' }, account: { credits: 100 } });
    // 두 번째: 확인 전에는 모델을 부르지 않는다
    const ask = await post('/v1/seohwa/compat', compatBody);
    expect(ask.status).toBe(402);
    expect(ask.body).toMatchObject({ code: 'payment_required', price: 5, credits: 100 });
    expect(calls).toBe(1);
    const paid = await post('/v1/seohwa/compat', { ...compatBody, confirm: true });
    expect(paid.body).toMatchObject({ charged: 5, account: { credits: 95 } });
  });

  it('궁합: 안전 안내로 답한 경우에는 무료분도 크레딧도 쓰지 않는다', async () => {
    const { post, s, t } = await open();
    await post('/v1/dev/login', undefined);
    mode = 'safety';
    expect((await post('/v1/seohwa/compat', compatBody)).body!.charged).toBeNull();
    mode = 'normal';
    expect((await post('/v1/seohwa/compat', compatBody)).body!.charged).toBe(0);
    expect((await s.call('GET', '/v1/account', t, undefined, h)).body!.credits).toBe(100);
  });

  it('부적: 로그인 계정 최초 1회 무료, 이후 2크레딧. 같은 요청은 같은 결과이고, 받을 수 없는 소망은 발급도 차감도 하지 않는다', async () => {
    const { post, s, t } = await open();
    const req = (requestId: string, more: Record<string, unknown> = {}) => post('/v1/seohwa/talismans', { requestId, talismanId: '0001', wish: '서로의 말을 끝까지 듣고 싶어요', concern: '자주 다툼', ...more });
    const R1 = '77777777-7777-4777-8777-777777777771';
    expect((await req(R1)).body!.code).toBe('login_required');
    await post('/v1/dev/login', undefined);
    expect((await post('/v1/seohwa/talismans', { requestId: R1, talismanId: '9999', wish: 'x' })).status).toBe(400);
    const first = await req(R1);
    expect(first.status).toBe(201);
    expect(first.body!.talisman).toMatchObject({ talismanId: '0001', name: '화합부', hanja: '和合符', wish: '서로의 말을 끝까지 듣고 싶어요', meaning: '서로 끝까지 듣자는 뜻을 담았어.', paid: 0 });
    expect((await req(R1)).body).toMatchObject({ replayed: true });
    const R2 = '77777777-7777-4777-8777-777777777772';
    expect((await req(R2)).body).toMatchObject({ code: 'payment_required', price: 2, credits: 100 });
    mode = 'reject';
    expect((await req(R2, { confirm: true })).body!.code).toBe('wish_rejected');
    expect((await s.call('GET', '/v1/account', t, undefined, h)).body!.credits).toBe(100);
    mode = 'normal';
    expect((await req(R2, { confirm: true })).body).toMatchObject({ talisman: { paid: 2 }, account: { credits: 98 } });
    expect((await s.call('GET', '/v1/seohwa/talismans', t, undefined, h)).body!.items.length).toBe(2);
    // 소망과 뜻풀이는 암호화해 저장한다
    expect(String((await s.raw.rows("select encode(content_enc, 'escape') as c from talismans limit 1"))[0].c)).not.toContain('끝까지');
  });
});

describe('/v1 대화 연습: 로그인 뒤 상대 노트 확정 (노션 3.1.1)', () => {
  const h = { 'x-access-code': 'code' };
  const PID = '88888888-8888-4888-8888-888888888888';
  const fields = { alias: '그 사람', relation: '헤어진 지 한 달', goal: '먼저 안부 묻기', tone: '단답형', recent: '' };
  const open = async () => {
    let n = 0;
    const seen: string[] = [];
    const s = await setup(
      async (args) => {
        const system = String(args.system);
        seen.push(system);
        if (system.includes('상대 노트 초안')) return { text: JSON.stringify({ note: '그 사람 / 헤어진 지 한 달 / 안부 묻기' }), stop: 'end_turn', usage: { input: 1, output: 1 } };
        if (system.includes("'가상 상대' 역할")) return { text: JSON.stringify({ category: 'normal', reply: `가상 답 ${(n += 1)}` }), stop: 'end_turn', usage: { input: 1, output: 1 } };
        return { text: JSON.stringify({ category: 'normal', focus: 'f', memo: { situation: '이별', concern: '연락', partner: '', facts: [] }, reply: '응', card: 'none', episode_use: 'none', worry: 'same_worry', handoff_fit: false, handoff_requested: false, practice_offer: true }), stop: 'end_turn', usage: { input: 1, output: 1 } };
      },
      { DEV_LOGIN: '1', INTERPRET_ACCESS_CODE: 'code' },
    );
    const t = (await s.call('POST', '/v1/actors', null, undefined, h)).body!.token as string;
    const post = (path: string, body?: unknown) => s.call('POST', path, t, body, h);
    const room = (await post('/v1/rooms', { character: 'soeun', title: '새 상담' })).body!.room.id as string;
    await post(`/v1/rooms/${room}/messages`, { requestId: crypto.randomUUID(), content: '먼저 안부를 묻고 싶어' });
    await post(`/v1/rooms/${room}/practice`, { id: PID });
    await post(`/v1/rooms/${PID}/note`, { action: 'confirm' });
    const say = (content: string) => post(`/v1/rooms/${PID}/messages`, { requestId: crypto.randomUUID(), content });
    return { s, t, post, say, seen };
  };

  it('체험 2회 뒤 로그인하면 노트를 확정해야 이어진다. 최초 확정 2크레딧, 달라진 저장 1크레딧, 무변경은 무료', async () => {
    const { post, say, seen } = await open();
    await say('잘 지내?');
    await say('그냥 생각나서');
    expect((await say('시간 돼?')).body!.code).toBe('login_required');
    expect((await post(`/v1/rooms/${PID}/note`, { action: 'save', note: fields, confirm: true })).body!.code).toBe('login_required');
    await post('/v1/dev/login');
    // 로그인만으로는 이어지지 않는다
    expect((await say('시간 돼?')).body).toMatchObject({ code: 'note_unpaid', price: 2 });
    expect((await post(`/v1/rooms/${PID}/note`, { action: 'save', note: { alias: '그 사람' }, confirm: true })).status).toBe(400);
    // 비용을 확인하기 전에는 저장하지 않는다
    expect((await post(`/v1/rooms/${PID}/note`, { action: 'save', note: fields })).body).toMatchObject({ code: 'payment_required', price: 2, credits: 100 });
    const saved = await post(`/v1/rooms/${PID}/note`, { action: 'save', note: fields, confirm: true });
    expect(saved.body).toMatchObject({ charged: 2, account: { credits: 98 }, room: { notePaid: true, note: '그 사람 / 헤어진 지 한 달 / 먼저 안부 묻기 / 단답형', noteFields: fields } });
    const third = await say('시간 돼?');
    expect(third.status).toBe(200);
    expect(seen[seen.length - 1]).toContain('그 사람 / 헤어진 지 한 달 / 먼저 안부 묻기 / 단답형');
    // 무변경 저장은 무료, 달라진 저장은 1크레딧
    expect((await post(`/v1/rooms/${PID}/note`, { action: 'save', note: fields })).body).toMatchObject({ charged: 0, account: { credits: 98 } });
    const edited = { ...fields, tone: '이모티콘을 거의 안 씀' };
    expect((await post(`/v1/rooms/${PID}/note`, { action: 'save', note: edited })).body).toMatchObject({ code: 'payment_required', price: 1 });
    expect((await post(`/v1/rooms/${PID}/note`, { action: 'save', note: edited, confirm: true })).body).toMatchObject({ charged: 1, account: { credits: 97 } });
  });
});

describe('/v1 설정: 상담 기억과 선톡 받기 (노션 최종기획안 1.9.1·1.9.3)', () => {
  let s: Awaited<ReturnType<typeof setup>>;
  beforeEach(async () => {
    s = await setup();
  });

  it('처음에는 기억이 꺼져 있고 시트를 본 적이 없다. 선톡은 저장된 것이 없으면 켜짐으로 본다', async () => {
    const t = await s.actor();
    expect((await s.call('GET', '/v1/settings', t)).body).toEqual({ memory: { shown: false, on: false }, proactive: {} });
  });

  it('시트의 최초 노출은 동시에 여러 번 요청해도 한 번만 선점된다', async () => {
    const t = await s.actor();
    const results = await Promise.all(Array.from({ length: 5 }, () => s.call('POST', '/v1/settings/memory-sheet', t)));
    expect(results.filter((r) => r.body!.first === true)).toHaveLength(1);
    expect((await s.call('POST', '/v1/settings/memory-sheet', t)).body).toEqual({ first: false });
    // 닫기만 했다면: 노출은 기록되고 기억은 꺼진 채다
    expect((await s.call('GET', '/v1/settings', t)).body!.memory).toEqual({ shown: true, on: false });
  });

  it('켜고 끌 수 있고, 마이에서 먼저 고르면 시트를 건너뛴다', async () => {
    const t = await s.actor();
    expect((await s.call('PUT', '/v1/settings/memory', t, { on: true })).body).toEqual({ shown: true, on: true });
    expect((await s.call('POST', '/v1/settings/memory-sheet', t)).body).toEqual({ first: false });
    expect((await s.call('PUT', '/v1/settings/memory', t, { on: false })).body).toEqual({ shown: true, on: false });
    expect((await s.call('PUT', '/v1/settings/memory', t, { on: 'yes' })).status).toBe(400);
  });

  it('선톡 받기는 사용자×캐릭터 단위로 저장되고 다른 사람·다른 캐릭터에 영향이 없다', async () => {
    const a = await s.actor();
    const b = await s.actor();
    expect((await s.call('PUT', '/v1/characters/hub-f/proactive', a, { on: false })).body).toEqual({ character: 'hub-f', on: false });
    expect((await s.call('GET', '/v1/settings', a)).body!.proactive).toEqual({ 'hub-f': false });
    expect((await s.call('GET', '/v1/settings', b)).body!.proactive).toEqual({});
    await s.call('PUT', '/v1/characters/hub-f/proactive', a, { on: true });
    await s.call('PUT', '/v1/characters/saju-master/proactive', a, { on: false });
    expect((await s.call('GET', '/v1/settings', a)).body!.proactive).toEqual({ 'hub-f': true, 'saju-master': false });
    expect((await s.call('PUT', '/v1/characters/BAD_ID!/proactive', a, { on: true })).status).toBe(400);
    expect((await s.call('PUT', '/v1/characters/hub-f/proactive', a, {})).status).toBe(400);
  });

  it('내 데이터를 지우면 설정도 지워진다', async () => {
    const t = await s.actor();
    await s.call('PUT', '/v1/settings/memory', t, { on: true });
    await s.call('PUT', '/v1/characters/hub-f/proactive', t, { on: false });
    await s.call('DELETE', '/v1/me', t);
    expect((await s.raw.rows('select (select count(*) from actor_settings)::int + (select count(*) from character_prefs)::int as n'))[0].n).toBe(0);
  });
});

describe('/v1 아르카 타로: 로그인·회차·추첨·해석·차감 (노션 아르카 1·3·5절)', () => {
  const h = { 'x-access-code': 'code' };
  const uuid = () => crypto.randomUUID();
  type Mode = 'reading' | 'need_question' | 'out_of_scope' | 'safety' | 'wrong_card' | 'broken';
  let mode: Mode = 'reading';
  let calls = 0;
  let lastUser = '';
  let follow: { status?: string; intent: string; action: string; reply: string } = { intent: 'COUNSELING_CONTINUE', action: 'none', reply: '그 카드는 서두르지 않는 흐름으로 읽혀요.' };
  const open = async () => {
    follow = { intent: 'COUNSELING_CONTINUE', action: 'none', reply: '그 카드는 서두르지 않는 흐름으로 읽혀요.' };
    mode = 'reading';
    calls = 0;
    const s = await setup(
      async (args) => {
        calls += 1;
        lastUser = String(args.user);
        const req = JSON.parse(lastUser.split('<request>\n')[1].split('\n</request>')[0]) as { stage: string; cards?: { name: string; orientation: string }[] };
        if (req.stage === 'follow') return { text: JSON.stringify({ status: follow.status ?? 'reading', safety_type: 'none', ...follow }), stop: 'end_turn', usage: { input: 1, output: 1 } };
        if (mode === 'broken') return { text: '{oops', stop: 'end_turn', usage: { input: 1, output: 1 } };
        if (mode !== 'reading' && mode !== 'wrong_card') return { text: JSON.stringify({ status: mode, cards: [], closing: '', safety_type: mode === 'safety' ? 'self_harm' : 'none', reply: mode === 'need_question' ? '어떤 관계에서 마음이 쓰이는지 한 가지만 더 알려 줄래요?' : mode === 'out_of_scope' ? '저는 연애 고민을 카드로 읽어 드려요.' : '당신이 방금 한 말이 마음에 걸려요.' }), stop: 'end_turn', usage: { input: 1, output: 1 } };
        if (req.stage === 'check') return { text: JSON.stringify({ status: 'reading', cards: [], closing: '', safety_type: 'none', reply: '' }), stop: 'end_turn', usage: { input: 1, output: 1 } };
        const cards = mode === 'wrong_card' ? [{ name: '없는 카드', orientation: '정방향', reading: 'x' }] : req.cards!.map((x) => ({ name: x.name, orientation: x.orientation, reading: '붙잡는 마음과 놓고 싶은 마음이 함께 있는 것 같아요.' }));
        return { text: JSON.stringify({ status: 'reading', cards, closing: '인연의 흐름에서는 생각과 직감의 기운이 엇갈리는 것으로 읽을 수 있어요.', safety_type: 'none', reply: '' }), stop: 'end_turn', usage: { input: 1, output: 1 } };
      },
      { DEV_LOGIN: '1', INTERPRET_ACCESS_CODE: 'code' },
    );
    const t = (await s.call('POST', '/v1/actors', null, undefined, h)).body!.token as string;
    const post = (path: string, body?: unknown) => s.call('POST', path, t, body, h);
    const get = (path: string) => s.call('GET', path, t, undefined, h);
    return { s, t, post, get };
  };

  it('비로그인은 질문 확인·회차 생성·공개·해석을 모두 받지 않는다 (모델도 부르지 않는다)', async () => {
    const { post } = await open();
    const id = uuid();
    for (const [path, body] of [['/v1/tarot/check', { parts: ['헤어질까 고민하고 있어요'] }], ['/v1/tarot/rounds', { id, product: 'daily' }], [`/v1/tarot/rounds/${id}/reveal`, {}], [`/v1/tarot/rounds/${id}/read`, { question: '헤어질까 고민하고 있어요' }]] as const) {
      const r = await post(path, body);
      expect(r.status).toBe(403);
      expect(r.body).toMatchObject({ code: 'login_required', error: '질문을 보내려면 토스 로그인이 필요해요' });
    }
    expect(calls).toBe(0);
  });

  it('오늘의 연애운: 공개 전에는 카드를 주지 않고, 다시 공개해도 같은 카드다. 해석이 저장될 때 한 번만 쓰이고 그날은 다시 만들 수 없다', async () => {
    const { post, get, s } = await open();
    await post('/v1/dev/login');
    expect((await get('/v1/tarot/state')).body).toMatchObject({ daily: { used: false }, firstFree: true, follow: { freeLeft: 5 }, prices: { question: 2, three: 6, five: 10, extend: 4 } });
    const id = uuid();
    const made = await post('/v1/tarot/rounds', { id, product: 'daily' });
    expect(made.status).toBe(201);
    expect(made.body!.round).toMatchObject({ id, product: 'daily', pick: 1, of: 5, revealed: false, cards: [], lines: [], benefit: 'daily_free', price: 0, done: false });
    // 공개 전 해석 요청은 받지 않는다
    expect((await post(`/v1/tarot/rounds/${id}/read`, { question: '헤어질까 고민하고 있어요' })).body!.code).toBe('not_revealed');
    const shown = (await post(`/v1/tarot/rounds/${id}/reveal`)).body!.round;
    expect(shown.cards).toHaveLength(1);
    expect(shown.cards[0].id).toBeGreaterThanOrEqual(0);
    expect(shown.cards[0].id).toBeLessThan(78);
    expect(shown.lines[0]).toContain(`${shown.cards[0].name} ${shown.cards[0].orientation}을 뽑으셨네요.`);
    expect((await post(`/v1/tarot/rounds/${id}/reveal`)).body!.round.cards).toEqual(shown.cards);
    // 다른 ID 로 다시 만들어도 확정 전에는 같은 회차를 돌려준다 (새로 뽑지 않는다)
    expect((await post('/v1/tarot/rounds', { id: uuid(), product: 'daily' })).body!.round).toMatchObject({ id, revealed: true });
    // 오늘의 연애운은 질문을 받지 않는다: 질문 없이 '오늘의 관계 조언'으로 읽는다 (노션 유료 상품 BM 5절)
    const read = await post(`/v1/tarot/rounds/${id}/read`, {});
    expect(lastUser).toContain('오늘의 관계 조언');
    expect(read.body).toMatchObject({ status: 'reading', charged: 0, benefit: 'daily_free', replayed: false, account: { credits: 100 } });
    expect(read.body!.reply.split('\n')).toHaveLength(2);
    expect(lastUser).toContain('"stage":"reading"');
    expect(lastUser).toContain('"product":"daily"');
    // 다시 열면 저장된 결과를 그대로, 모델을 부르지 않는다
    const before = calls;
    expect((await post(`/v1/tarot/rounds/${id}/read`, {})).body).toMatchObject({ replayed: true, reply: read.body!.reply, charged: 0 });
    expect(calls).toBe(before);
    expect((await get(`/v1/tarot/rounds/${id}`)).body!.round).toMatchObject({ done: true, reading: read.body!.reply, question: ['오늘의 관계 조언'] });
    // 같은 날에는 다시 만들 수 없고, 한국 자정이 지나면 다시 열린다
    const again = await post('/v1/tarot/rounds', { id: uuid(), product: 'daily' });
    expect(again.status).toBe(409);
    expect(again.body).toMatchObject({ code: 'daily_used', nextAt: '2026-12-11T15:00:00.000Z' });
    expect((await get('/v1/tarot/state')).body!.daily.used).toBe(true);
    s.clock.t = new Date('2026-12-11T15:00:01.000Z');
    expect((await post('/v1/tarot/rounds', { id: uuid(), product: 'daily' })).status).toBe(201);
    // 저장한 본문은 암호화돼 있다
    const raw = (await s.client.query<{ question_enc: Uint8Array; reading_enc: Uint8Array }>(`select question_enc, reading_enc from tarot_rounds where id = '${id}'`)).rows[0];
    expect(Buffer.from(raw.question_enc).toString('utf8')).not.toContain('헤어질까');
    expect(Buffer.from(raw.reading_enc).toString('utf8')).not.toContain('인연');
  });

  it('자유 질문: 계정 최초 1장은 무료, 그다음은 비용을 확인한 요청만 회차를 만들고 저장될 때 2크레딧을 쓴다', async () => {
    const { post, get } = await open();
    await post('/v1/dev/login');
    const a = uuid();
    expect((await post('/v1/tarot/rounds', { id: a, product: 'question', question: '그 사람도 저한테 관심이 있을까요?' })).body!.round).toMatchObject({ benefit: 'first_free', price: 0, question: ['그 사람도 저한테 관심이 있을까요?'] });
    await post(`/v1/tarot/rounds/${a}/reveal`);
    // 접수한 질문이 있으면 다시 보내지 않아도 읽는다
    expect((await post(`/v1/tarot/rounds/${a}/read`, {})).body).toMatchObject({ status: 'reading', charged: 0, benefit: 'first_free' });
    expect((await get('/v1/tarot/state')).body!.firstFree).toBe(false);
    const b = uuid();
    const askPay = await post('/v1/tarot/rounds', { id: b, product: 'question' });
    expect(askPay.status).toBe(402);
    expect(askPay.body).toMatchObject({ code: 'payment_required', price: 2, credits: 100 });
    expect((await get(`/v1/tarot/rounds/${b}`)).status).toBe(404);
    expect((await post('/v1/tarot/rounds', { id: b, product: 'question', confirm: true })).body!.round).toMatchObject({ benefit: 'credits', price: 2 });
    await post(`/v1/tarot/rounds/${b}/reveal`);
    // 회차를 만들고 공개한 것만으로는 차감하지 않는다
    expect((await get('/v1/account')).body!.credits).toBe(100);
    expect((await post(`/v1/tarot/rounds/${b}/read`, { question: '다시 만나도 괜찮을까요?' })).body).toMatchObject({ charged: 2, account: { credits: 98 } });
    // 보관함: 해석이 저장된 회차만, 최근 것부터. 카드·방향·질문·해석·날짜
    const vault = (await get('/v1/tarot/rounds')).body!.items;
    expect(vault.map((v: { id: string }) => v.id).sort()).toEqual([a, b].sort());
    const paid = vault.find((v: { id: string }) => v.id === b);
    expect(paid).toMatchObject({ product: 'question', question: ['다시 만나도 괜찮을까요?'], charged: 2 });
    expect(paid.cards[0].name).toBeTruthy();
    expect(paid.reading).toContain('인연의 흐름');
    // 다시 열어도 추가 차감이 없다
    await post(`/v1/tarot/rounds/${b}/read`, {});
    expect((await get('/v1/account')).body!.credits).toBe(98);
  });

  it('보완 요청·범위 밖·안전 안내·해석 실패는 무료분과 크레딧을 쓰지 않고 같은 카드를 유지한다', async () => {
    const { post, get } = await open();
    await post('/v1/dev/login');
    const id = uuid();
    await post('/v1/tarot/rounds', { id, product: 'question' });
    const cards = (await post(`/v1/tarot/rounds/${id}/reveal`)).body!.round.cards;
    mode = 'need_question';
    expect((await post(`/v1/tarot/rounds/${id}/read`, { question: '그냥 요즘 좀 그래요' })).body).toMatchObject({ status: 'need_question', charged: null });
    mode = 'broken';
    const broken = await post(`/v1/tarot/rounds/${id}/read`, {});
    expect(broken.status).toBe(502);
    expect(broken.body).toMatchObject({ error: '카드를 읽지 못했어요', code: 'read_failed' });
    mode = 'wrong_card';
    const wrong = await post(`/v1/tarot/rounds/${id}/read`, {});
    expect(wrong.status).toBe(502);
    mode = 'out_of_scope';
    expect((await post(`/v1/tarot/rounds/${id}/read`, { question: '이번 달 주식 어떻게 될까요?' })).body!.status).toBe('out_of_scope');
    expect((await get('/v1/tarot/state')).body!.firstFree).toBe(true);
    expect((await get(`/v1/tarot/rounds/${id}`)).body!.round).toMatchObject({ done: false, cards, lastStatus: 'out_of_scope' });
    // 범위 밖 안내 뒤에 보낸 글은 새 고민으로 읽고, 보완 답변은 앞의 고민에 잇는다
    mode = 'need_question';
    await post(`/v1/tarot/rounds/${id}/read`, { question: '연락 문제예요' });
    mode = 'reading';
    const ok = await post(`/v1/tarot/rounds/${id}/read`, { question: '남자친구가 답장이 늦어요' });
    expect(ok.body).toMatchObject({ status: 'reading', charged: 0 });
    expect(ok.body!.cards.map((x: { id: number }) => x.id)).toEqual(cards.map((x: { id: number }) => x.id));
    expect((await get(`/v1/tarot/rounds/${id}`)).body!.round.question).toEqual(['연락 문제예요', '남자친구가 답장이 늦어요']);
    // 위험 신호가 분명한 글은 모델을 부르지 않고 안전 안내로 답한다
    const s2 = uuid();
    await post('/v1/tarot/rounds', { id: s2, product: 'heart', confirm: true });
    await post(`/v1/tarot/rounds/${s2}/reveal`);
    const before = calls;
    const safe = await post(`/v1/tarot/rounds/${s2}/read`, { question: '요즘은 죽고 싶다는 생각만 들어요' });
    expect(safe.body).toMatchObject({ status: 'safety', charged: null });
    expect(safe.body!.reply).toContain('당신이 방금 한 말이 마음에 걸려요.');
    expect(calls).toBe(before);
    expect((await get('/v1/account')).body!.credits).toBe(100);
  });

  it('3장·5장은 중복 없이 뽑고 자리 주제를 붙인다. 확장은 첫 카드를 유지하고 2장만 더한다', async () => {
    const { post } = await open();
    await post('/v1/dev/login');
    const five = uuid();
    expect((await post('/v1/tarot/rounds', { id: five, product: 'five' })).body).toMatchObject({ code: 'payment_required', price: 10 });
    expect((await post('/v1/tarot/rounds', { id: five, product: 'five', confirm: true })).body!.round).toMatchObject({ pick: 5, of: 7, count: 5 });
    const shown = (await post(`/v1/tarot/rounds/${five}/reveal`)).body!.round;
    expect(new Set(shown.cards.map((x: { id: number }) => x.id)).size).toBe(5);
    expect(shown.cards.map((x: { position: string }) => x.position)).toEqual(['과거 관계', '내 마음', '상대 상황', '장애물', '다음 행동']);
    expect(shown.lines).toHaveLength(5);
    const fiveRead = await post(`/v1/tarot/rounds/${five}/read`, { question: '다시 만나도 괜찮을까요?' });
    expect(fiveRead.body).toMatchObject({ charged: 10, account: { credits: 90 } });
    // 카드마다 말풍선 하나 + 마지막 말풍선 하나
    expect(fiveRead.body!.reply.split('\n')).toHaveLength(6);
    expect(lastUser).toContain('"reply_max":900');
    // 확장: 정상 저장된 자유 질문 한 장에만
    const base = uuid();
    await post('/v1/tarot/rounds', { id: base, product: 'question', question: '그 사람 마음이 궁금해요' });
    const ext0 = uuid();
    expect((await post('/v1/tarot/rounds', { id: ext0, product: 'extend', originId: base, confirm: true })).body!.code).toBe('not_extendable');
    const first = (await post(`/v1/tarot/rounds/${base}/reveal`)).body!.round.cards[0];
    await post(`/v1/tarot/rounds/${base}/read`, {});
    const ext = uuid();
    expect((await post('/v1/tarot/rounds', { id: ext, product: 'extend', originId: base })).body).toMatchObject({ code: 'payment_required', price: 4 });
    const made = (await post('/v1/tarot/rounds', { id: ext, product: 'extend', originId: base, confirm: true })).body!.round;
    expect(made).toMatchObject({ pick: 2, of: 5, count: 3, kept: 1, question: ['그 사람 마음이 궁금해요'] });
    expect(made.cards).toHaveLength(1);
    expect(made.cards[0]).toMatchObject({ id: first.id, reversed: first.reversed });
    const opened = (await post(`/v1/tarot/rounds/${ext}/reveal`)).body!.round;
    expect(opened.cards).toHaveLength(3);
    expect(opened.cards[0].id).toBe(first.id);
    expect(opened.lines).toHaveLength(2);
    expect((await post(`/v1/tarot/rounds/${ext}/read`, {})).body).toMatchObject({ charged: 4, account: { credits: 86 } });
    expect((await post('/v1/tarot/rounds', { id: uuid(), product: 'extend', originId: base, confirm: true })).body!.code).toBe('already_extended');
  });

  it('후속 채팅: 유료 결과의 설명 1회 → 무료 5턴 → 1턴 1크레딧 순서로 쓰고, 제안·보완·생일 입력 직후의 답은 세지 않는다', async () => {
    const { post, get } = await open();
    await post('/v1/dev/login');
    const chat = (roundId: string, content: string, extra: Record<string, unknown> = {}) => post('/v1/tarot/chat', { roundId, requestId: uuid(), content, ...extra });
    // 무료 회차(오늘의 연애운): 설명 1회가 없다 → 무료 턴부터
    const freeRound = uuid();
    await post('/v1/tarot/rounds', { id: freeRound, product: 'daily' });
    expect((await chat(freeRound, '더 알려 주세요')).body!.code).toBe('no_round');
    await post(`/v1/tarot/rounds/${freeRound}/reveal`);
    await post(`/v1/tarot/rounds/${freeRound}/read`, { question: '헤어질까 고민하고 있어요' });
    const one = await chat(freeRound, '그 카드가 왜 그런 뜻이에요?', { history: [{ role: 'user', content: '헤어질까 고민하고 있어요' }, { role: 'assistant', content: '붙잡는 마음과…' }] });
    expect(one.body).toMatchObject({ status: 'reading', intent: 'COUNSELING_CONTINUE', action: 'none', counted: 'free', charged: 0, follow: { freeLeft: 4 } });
    expect(lastUser).toContain('"stage":"follow"');
    expect(lastUser).toContain('"zodiac":null');
    // 같은 요청은 저장된 답을 돌려주고 다시 세지 않는다
    const rid = uuid();
    const a = await post('/v1/tarot/chat', { roundId: freeRound, requestId: rid, content: '한 번 더요' });
    const before = calls;
    expect((await post('/v1/tarot/chat', { roundId: freeRound, requestId: rid, content: '한 번 더요' })).body).toMatchObject({ replayed: true, reply: a.body!.reply, follow: { freeLeft: 3 } });
    expect(calls).toBe(before);
    // 반박에는 생일 입력을 제안한다: 고정 대사가 붙고 턴을 세지 않는다. 거절했거나 별자리가 있으면 다시 묻지 않는다
    follow = { intent: 'READING_DISAGREEMENT', action: 'birthday', reply: '그렇게 느끼셨군요. 제 해석이 닿지 않았네요.' };
    const offer = await chat(freeRound, '그건 아닌 것 같아요');
    expect(offer.body).toMatchObject({ action: 'birthday', counted: null, follow: { freeLeft: 3 } });
    expect(offer.body!.reply.split('\n')).toEqual(['그렇게 느끼셨군요. 제 해석이 닿지 않았네요.', '당신의 별자리와 함께 읽어보고 싶어요. 생일을 알려주시겠어요?']);
    expect((await chat(freeRound, '그건 아닌 것 같아요', { birthdayDeclined: true })).body).toMatchObject({ action: 'none', counted: null });
    // 거절한 뒤인데 모델이 빈 본문의 생일 제안으로 답하면 한 번 다시 받는다 (같은 답이면 실패로 알린다)
    follow = { intent: 'READING_DEEPEN', action: 'birthday', reply: '' };
    const k = calls;
    expect((await chat(freeRound, '더 깊이 읽어 주세요', { birthdayDeclined: true })).body!.code).toBe('chat_failed');
    expect(calls).toBe(k + 2);
    // 모델이 동작을 빠뜨려도(반박인데 action none) 별자리가 없으면 생일 입력을 제안한다
    follow = { intent: 'READING_DISSATISFACTION', action: 'none', reply: '아쉬우셨군요.' };
    expect((await chat(freeRound, '별로 와닿지 않아요')).body).toMatchObject({ action: 'birthday', counted: null });
    follow = { intent: 'READING_DEEPEN', action: 'birthday', reply: '' };
    expect((await chat(freeRound, '더 깊이 읽어 주세요')).body!.reply).toBe('조금 더 깊이 읽어볼까요? 당신의 별자리까지 함께 살펴보면 이 카드가 상징하는 인연의 흐름을 다른 관점에서 읽어볼 수 있어요. 생일을 알려주시겠어요?');
    // 생일을 입력한 직후의 해석: 별자리를 서버가 계산해 넘기고 턴을 세지 않는다
    follow = { intent: 'READING_DEEPEN', action: 'none', reply: '사자자리의 상징과 함께 보면 드러내고 싶은 마음이 겹쳐 읽혀요.' };
    const deep = await chat(freeRound, '생일을 알려 드렸어요.', { birth: { year: 1995, month: 8, day: 1, isLunar: false, isLeapMonth: false }, birthSubmitted: true });
    expect(deep.body).toMatchObject({ zodiac: '사자자리', counted: null, follow: { freeLeft: 3 } });
    expect(lastUser).toContain('"zodiac":"사자자리"');
    expect((await chat(freeRound, 'x', { birth: { year: 1995, month: 2, day: 31, isLunar: false, isLeapMonth: false } })).body!.code).toBe('bad_birth');
    // 제안(추가 리딩·상담·궁합)과 종료 인사도 세지 않는다
    for (const action of ['more_reading', 'counsel', 'compat', 'end']) {
      follow = { intent: 'ADDITIONAL_READING_ACCEPT', action, reply: '네.' };
      expect((await chat(freeRound, '음')).body).toMatchObject({ action, counted: null });
    }
    // 유료 회차: 설명 1회를 먼저 쓴다 (무료 턴은 그대로)
    follow = { intent: 'COUNSELING_CONTINUE', action: 'none', reply: '그 카드는 서두르지 않는 흐름으로 읽혀요.' };
    const paidRound = uuid();
    await post('/v1/tarot/rounds', { id: paidRound, product: 'contact', confirm: true });
    await post(`/v1/tarot/rounds/${paidRound}/reveal`);
    await post(`/v1/tarot/rounds/${paidRound}/read`, { question: '다시 만나도 괜찮을까요?' });
    expect((await chat(paidRound, '두 번째 카드를 더 설명해 주세요')).body).toMatchObject({ counted: 'explain', charged: 0, follow: { freeLeft: 3 } });
    for (let i = 0; i < 3; i++) expect((await chat(paidRound, `질문 ${i}`)).body!.counted).toBe('free');
    // 무료분을 다 쓰면 비용 확인 전에는 모델을 부르지 않고, 확인하면 1크레딧을 쓴다
    const n = calls;
    const ask = await chat(paidRound, '하나만 더요');
    expect(ask.status).toBe(402);
    expect(ask.body).toMatchObject({ code: 'payment_required', price: 1, credits: 94 });
    expect(calls).toBe(n);
    expect((await chat(paidRound, '하나만 더요', { confirm: true })).body).toMatchObject({ counted: 'credit', charged: 1, account: { credits: 93 } });
    // 무료분이 없어도 반박 보완은 차감하지 않는다
    follow = { intent: 'READING_DISSATISFACTION', action: 'none', reply: '아쉬우셨군요. 다르게 읽어 볼게요.' };
    expect((await chat(paidRound, '별로 와닿지 않아요', { confirm: true, birthdayDeclined: true })).body).toMatchObject({ counted: null, account: { credits: 93 } });
    // 위험 신호는 모델 없이 안전 안내
    const m = calls;
    expect((await chat(paidRound, '죽고 싶어요')).body).toMatchObject({ status: 'safety', action: 'none', counted: null });
    expect(calls).toBe(m);
    expect((await get('/v1/tarot/state')).body!.follow.freeLeft).toBe(0);
  });

  it('카드를 고르기 전의 질문 확인: 읽을 수 있으면 ok, 아니면 상태와 안내를 돌려준다. 회차는 만들지 않는다', async () => {
    const { post, s } = await open();
    await post('/v1/dev/login');
    expect((await post('/v1/tarot/check', { parts: ['헤어질까 고민하고 있어요'] })).body).toEqual({ status: 'ok', reply: '' });
    expect(lastUser).toContain('"stage":"check"');
    mode = 'out_of_scope';
    expect((await post('/v1/tarot/check', { parts: ['이번 달 주식 어떻게 될까요?'] })).body).toMatchObject({ status: 'out_of_scope', reply: '저는 연애 고민을 카드로 읽어 드려요.' });
    expect((await post('/v1/tarot/check', { parts: [] })).status).toBe(400);
    expect((await s.client.query('select 1 from tarot_rounds')).rows).toHaveLength(0);
  });
});

describe('/v1 일반 상담 턴 집계 (노션 일반 연애상담 BM 2.1~2.3, 최종기획안 1.2·1.3)', () => {
  const h = { 'x-access-code': 'code' };
  const open = async (model?: CallModel) => {
    const s = await setup(model, { DEV_LOGIN: '1', INTERPRET_ACCESS_CODE: 'code' });
    const t = (await s.call('POST', '/v1/actors', null, undefined, h)).body!.token as string;
    const room = async (character: string) => (await s.call('POST', '/v1/rooms', t, { character, title: '새 상담' }, h)).body!.room.id as string;
    const say = (roomId: string, content: string, extra: Record<string, unknown> = {}) => s.call('POST', `/v1/rooms/${roomId}/messages`, t, { requestId: crypto.randomUUID(), content, context: {}, ...extra }, h);
    const left = async (character: string) => (await s.call('GET', `/v1/turns?character=${character}`, t, undefined, h)).body!;
    return { s, t, room, say, left };
  };

  it('비로그인: 공용 5턴, 상담사 변경은 한 번. 돌아가는 것도 두 번째 변경이라 로그인 안내가 나온다. 막힌 요청은 모델을 부르지 않는다', async () => {
    const { s, room, say, left } = await open();
    const goeun = await room('hub-f');
    expect(await left('hub-f')).toMatchObject({ member: false, left: 5, canSwitch: false });
    expect((await say(goeun, '고민 1')).body!.turns).toMatchObject({ left: 4, canSwitch: true, counselor: 'hub-f' });
    await say(goeun, '고민 2');
    // 성현으로 한 번 옮긴다: 5턴이 새로 생기지 않는다
    expect((await left('seonghyun')).left).toBe(3);
    const hyun = await room('seonghyun');
    expect((await say(hyun, '고민 3')).body!.turns).toMatchObject({ left: 2, canSwitch: false, counselor: 'seonghyun' });
    // 원래 상담사로 돌아가거나 세 번째 상담사로 가면 로그인 안내
    const n = s.calls();
    const back = await say(goeun, '다시 고은에게');
    expect(back.status).toBe(403);
    expect(back.body).toEqual({ error: '로그인하면 더 많은 채팅을 나눌 수 있어요', code: 'turns_login' });
    expect((await say(await room('hub-m'), '기훈에게')).body!.code).toBe('turns_login');
    expect(s.calls()).toBe(n);
    await say(hyun, '고민 4');
    expect((await say(hyun, '고민 5')).body!.turns.left).toBe(0);
    expect((await say(hyun, '고민 6')).body!.code).toBe('turns_login');
    // 막힌 말은 저장되지 않는다
    expect((await s.call('GET', `/v1/rooms/${hyun}`, (await open()).t, undefined, h)).status).toBe(404);
  });

  it('회원: 상담사별 전용 4턴 → 최초 공용 3턴 → 1크레딧 확인. 가입 다음 날부터 매일 공용 3턴. 가입 전에 쓴 턴은 되돌리지도 다시 세지도 않는다', async () => {
    const { s, t, room, say, left } = await open();
    const goeun = await room('hub-f');
    for (let i = 0; i < 5; i++) await say(goeun, `가입 전 ${i}`);
    await s.call('POST', '/v1/dev/login', t, undefined, h);
    expect(await left('hub-f')).toMatchObject({ member: true, dedicated: 4, daily: 0, shared: 3, left: 7, credits: 100 });
    for (let i = 0; i < 4; i++) await say(goeun, `전용 ${i}`);
    expect(await left('hub-f')).toMatchObject({ dedicated: 0, shared: 3 });
    // 다른 상담사의 전용분은 그대로다
    expect((await left('soeun')).dedicated).toBe(4);
    for (let i = 0; i < 3; i++) await say(goeun, `공용 ${i}`);
    expect((await left('hub-f')).left).toBe(0);
    const n = s.calls();
    const ask = await say(goeun, '하나 더');
    expect(ask.status).toBe(402);
    expect(ask.body).toMatchObject({ code: 'turns_pay', price: 1, credits: 100 });
    expect(s.calls()).toBe(n);
    expect((await say(goeun, '하나 더', { confirm: true })).body!.turns.credits).toBe(99);
    // 다음 날: 공용 3턴이 생기고, 그다음 날에는 남은 것이 넘어오지 않고 다시 3턴이다
    s.clock.t = new Date('2026-12-11T15:00:01.000Z');
    expect(await left('hub-f')).toMatchObject({ daily: 3, left: 3 });
    await say(goeun, '오늘 1');
    expect((await left('hub-m')).daily).toBe(2);
    // 만료가 가까운 것부터 쓴다 (노션 유료 상품 BM 6절): 전용분이 남은 상담사에게도 오늘의 공용분을 먼저 쓴다
    const gihun = await room('hub-m');
    await say(gihun, '기훈에게');
    expect(await left('hub-m')).toMatchObject({ daily: 1, dedicated: 4 });
    s.clock.t = new Date('2026-12-12T15:00:01.000Z');
    expect((await left('hub-f')).daily).toBe(3);
    expect((await s.call('GET', '/v1/account', t, undefined, h)).body!.credits).toBe(99);
  });

  it('답 없는 전송과 안전 대화는 턴을 쓰지 않고, 위험 신호가 분명한 말은 한도가 없어도 막지 않는다', async () => {
    let mode: 'normal' | 'safety' = 'normal';
    const { room, say, left } = await open(async () => ({ text: JSON.stringify({ category: mode === 'safety' ? 'crisis' : 'normal', focus: 'f', memo: { situation: '연애중', concern: '연락', partner: '', facts: [] }, reply: '답', card: 'none', episode_use: 'none' }), stop: 'end_turn', usage: { input: 1, output: 1 } }));
    const r = await room('hub-f');
    mode = 'safety';
    await say(r, '힘들어요');
    expect((await left('hub-f')).left).toBe(5);
    mode = 'normal';
    for (let i = 0; i < 5; i++) await say(r, `고민 ${i}`);
    expect((await say(r, '하나 더')).body!.code).toBe('turns_login');
    mode = 'safety';
    expect((await say(r, '죽고 싶어요')).status).toBe(200);
    expect((await left('hub-f')).left).toBe(0);
  });
});

describe('/v1 서화 자유 상담 턴 (노션 서화 4절): 일반 상담과 별도로 최초 5턴', () => {
  const h = { 'x-access-code': 'code' };
  const birth = { year: 1990, month: 5, day: 20, hour: 9, minute: 30, isLunar: false, isLeapMonth: false, gender: 'female' };
  it('비로그인은 첫 답변까지, 회원은 5턴까지 무료이고 그 뒤에는 확인한 1크레딧을 쓴다. 안전 안내는 세지 않고 일반 상담 턴과 섞이지 않는다', async () => {
    let safety = false;
    let calls = 0;
    const s = await setup(
      async () => {
        calls += 1;
        return { text: JSON.stringify({ category: safety ? 'crisis' : 'normal', focus: 'f', memo: { situation: '모름', concern: '', partner: '', facts: [] }, reply: '자네 사주를 보니 그렇구나.', card: 'none', evidence: [] }), stop: 'end_turn', usage: { input: 1, output: 1 } };
      },
      { DEV_LOGIN: '1', INTERPRET_ACCESS_CODE: 'code' },
    );
    const t = (await s.call('POST', '/v1/actors', null, undefined, h)).body!.token as string;
    const say = (content: string, extra: Record<string, unknown> = {}) => s.call('POST', '/v1/seohwa/chat', t, { character: 'seohwa', birth, messages: [{ role: 'user', content }], ...extra }, h);
    const left = async () => (await s.call('GET', '/v1/turns?character=saju-master', t, undefined, h)).body!;
    expect(await left()).toMatchObject({ member: false, left: 5, free: 5 });
    expect((await say('재회운이 궁금해')).body).toMatchObject({ reply: '자네 사주를 보니 그렇구나.', turns: { left: 0, free: 4 } });
    const n = calls;
    expect((await say('하나 더 물을게')).body).toEqual({ error: '로그인하면 더 많은 채팅을 나눌 수 있어요', code: 'turns_login' });
    expect(calls).toBe(n);
    await s.call('POST', '/v1/dev/login', t, undefined, h);
    // 로그인해도 쓴 턴은 그대로다 (다시 세지도 되돌리지도 않는다)
    expect(await left()).toMatchObject({ member: true, left: 4, free: 4 });
    safety = true;
    await say('힘들어');
    expect((await left()).free).toBe(4);
    safety = false;
    for (let i = 0; i < 4; i++) await say(`질문 ${i}`);
    expect((await left()).free).toBe(0);
    const ask = await say('하나 더');
    expect(ask.status).toBe(402);
    expect(ask.body).toMatchObject({ code: 'turns_pay', price: 1, credits: 100 });
    expect((await say('하나 더', { confirm: true })).body!.turns.credits).toBe(99);
    // 일반 상담의 전용·공용 턴은 그대로다
    expect((await s.call('GET', '/v1/turns?character=hub-f', t, undefined, h)).body).toMatchObject({ dedicated: 4, shared: 3 });
    expect((await s.call('POST', '/v1/seohwa/chat', t, { character: 'hub-f', messages: [] }, h)).status).toBe(400);
  });
});

describe('/v1 이해인 선생님 자유 상담 (노션 이해인 3·4절)', () => {
  const h = { 'x-access-code': 'code' };
  it('보낼 때 로그인, 계정 최초 3턴 뒤에는 확인한 1크레딧. 설문 응답·건너뛰기·편지·안전 대화는 세지 않는다', async () => {
    let out: Record<string, unknown> = {};
    let last = { system: '', user: '' };
    let calls = 0;
    const base = { category: 'normal', safety_type: 'none', reply: '장소를 미리 정해 두면 마음이 좀 놓이세요?', my_line: '', say_line: '', survey: [], ending: false };
    const s = await setup(
      async (args) => {
        calls += 1;
        last = { system: String(args.system), user: String(args.user) };
        return { text: JSON.stringify({ ...base, ...out }), stop: 'end_turn', usage: { input: 1, output: 1 } };
      },
      { DEV_LOGIN: '1', INTERPRET_ACCESS_CODE: 'code' },
    );
    const t = (await s.call('POST', '/v1/actors', null, undefined, h)).body!.token as string;
    const say = (content: string, extra: Record<string, unknown> = {}, prior: { role: string; content: string }[] = []) => s.call('POST', '/v1/haein/chat', t, { messages: [...prior, { role: 'user', content }], ...extra }, h);
    expect((await say('이번에도 제가 식당 세 군데를 찾아봤어요')).body).toMatchObject({ code: 'login_required', error: '선생님께 질문을 보내려면 토스 로그인이 필요해요' });
    expect(calls).toBe(0);
    await s.call('POST', '/v1/dev/login', t, undefined, h);
    expect((await s.call('GET', '/v1/haein/turns', t, undefined, h)).body).toEqual({ left: 3, credits: 100 });
    const first = await say('이번에도 제가 식당 세 군데를 찾아봤어요', { userName: '지민', selected: '‘데이트 약속이 갑자기 바뀌면 꽤 신경이 쓰인다’에 ‘그렇다’를 골랐어요.' });
    expect(first.body).toMatchObject({ category: 'normal', reply: '장소를 미리 정해 두면 마음이 좀 놓이세요?', charged: 0, turns: { left: 2 } });
    // 시스템 메시지는 노션 JSON 원문으로 시작하고, 요청값에는 이름과 사용자가 고른 문항만 들어간다
    expect(last.system.startsWith('{"name":"이해인"')).toBe(true);
    expect(last.user).toContain('"user_name":"지민"');
    expect(last.user).toContain('그렇다');
    // 한 장 설문: 보기는 세 개까지, 이미 보였으면 다시 주지 않는다. 응답과 건너뛰기는 세지 않는다
    out = { survey: ['장소 미리 정하기', '상대가 먼저 제안하기', '일정 변경 알려 주기', '넷째'] };
    expect((await say('잘 모르겠어요')).body).toMatchObject({ survey: ['장소 미리 정하기', '상대가 먼저 제안하기', '일정 변경 알려 주기'], turns: { left: 1 } });
    expect((await say('잘 모르겠어요', { surveyShown: true })).body).toMatchObject({ survey: [], turns: { left: 0 } });
    out = { my_line: '나도 가끔은 네가 먼저 데이트를 제안해 주면 좋겠어.', say_line: '다음 데이트는 네가 하고 싶은 걸 먼저 말해 줄래?' };
    expect((await say('상대가 먼저 제안하기', { mode: 'survey_answer', surveyShown: true })).body).toMatchObject({ myLine: '나도 가끔은 네가 먼저 데이트를 제안해 주면 좋겠어.', charged: null, turns: { left: 0 } });
    expect(last.user).toContain('"mode":"survey_answer"');
    expect((await say('건너뛰기', { mode: 'survey_skip', surveyShown: true })).body!.charged).toBeNull();
    // 무료 3턴을 다 썼다: 확인 전에는 모델을 부르지 않는다
    out = {};
    const n = calls;
    const ask = await say('하나 더 물어볼게요');
    expect(ask.status).toBe(402);
    expect(ask.body).toMatchObject({ code: 'turns_pay', price: 1, credits: 100 });
    expect(calls).toBe(n);
    out = { ending: true };
    expect((await say('오늘은 여기까지 할게요', { confirm: true })).body).toMatchObject({ ending: true, charged: 1, turns: { credits: 99 } });
    // 편지: 세지 않고, 마지막이 선생님의 답이어도 쓴다
    out = { reply: '지민님께\n\n오늘 식당 이야기를 들려주셨어요.\n\n해인 선생님 드림', ending: true, survey: ['x'] };
    const letter = await s.call('POST', '/v1/haein/chat', t, { mode: 'letter', messages: [{ role: 'user', content: '식당 세 군데를 찾아봤어요' }, { role: 'assistant', content: '마음이 놓이세요?' }], userName: '지민' }, h);
    expect(letter.body).toMatchObject({ charged: null, ending: false, survey: [], turns: { credits: 99 } });
    expect(letter.body!.reply).toContain('해인 선생님 드림');
    // 안전 대화는 무료분이 없어도 받고 세지 않는다
    out = { category: 'safety', safety_type: 'self_harm', reply: '더 버티기 어렵다고 하셨는데, 지금 스스로를 해칠 생각이 드시나요?' };
    const safe = await say('죽고 싶어요');
    expect(safe.body).toMatchObject({ category: 'safety', charged: null, survey: [] });
    expect((await s.call('GET', '/v1/haein/turns', t, undefined, h)).body).toEqual({ left: 0, credits: 99 });
    // 일반 상담 턴과 섞이지 않는다
    expect((await s.call('GET', '/v1/turns?character=hub-f', t, undefined, h)).body).toMatchObject({ dedicated: 4, shared: 3 });
  });
});

describe('/v1 진실우 탐정: 견적·의뢰·리포트·후속 채팅 (노션 진실우 0·2·3절)', () => {
  const h = { 'x-access-code': 'code' };
  const stats = (valid: number, over: Record<string, unknown> = {}) => ({ period: { from: '2026-11-01', to: '2026-11-30', days: 30 }, valid, excluded: { others: 0, deleted: 2, noTime: 0 }, messages: { me: Math.floor(valid / 2), them: Math.floor(valid / 2) }, starts: { me: 12, them: 4 }, replies: { me: { n: 40, medianMin: 3 }, them: { n: 38, medianMin: 21 } }, questions: { me: 30, them: 9 }, lastMessage: { me: 3, them: 13 }, ...over });
  const open = async () => {
    let chat: Record<string, unknown> = { intent_class: 'record_grounded', remaining_intent: 'none', offer: 'none', safety_type: 'none', reply: '흠, 고객님. 선톡은 고객님이 12번, 상대방이 4번이에요.' };
    let last = { system: '', user: '' };
    let calls = 0;
    const s = await setup(
      async (args) => {
        calls += 1;
        last = { system: String(args.system), user: String(args.user) };
        if (last.user.includes('"phase":"FOLLOWUP_CHAT"')) return { text: JSON.stringify(chat), stop: 'end_turn', usage: { input: 1, output: 1 } };
        return { text: JSON.stringify({ finding: '고객님이 먼저 말을 건 날이 더 많았어요.', evidence: ['선톡 16번 중 고객님 12번', '답장 중앙값 고객님 3분, 상대방 21분'], answer: '기록만 보면 그래요.', insight: '상대방은 답은 하지만 먼저 여는 일은 적은 편으로 읽혀요.', alternative: '바쁜 시기였을 수도 있어요.', unknown: '마음의 크기는 알 수 없어요.', questions: ['답장이 늦은 시간대가 있나요?', '최근에 달라졌나요?', '셋째'], safety_type: 'none' }), stop: 'end_turn', usage: { input: 1, output: 1 } };
      },
      { DEV_LOGIN: '1', INTERPRET_ACCESS_CODE: 'code' },
    );
    const t = (await s.call('POST', '/v1/actors', null, undefined, h)).body!.token as string;
    return { s, post: (path: string, body?: unknown) => s.call('POST', path, t, body, h), get: (path: string) => s.call('GET', path, t, undefined, h), setChat: (v: Record<string, unknown>) => (chat = { ...chat, ...v }), last: () => last, calls: () => calls };
  };

  it('견적: 로그인 뒤에만. 구간 경계(2,000/2,001 · 10,000/10,001 · 30,000/30,001)와 첫 조사 무료·심층 차액, 비교 지표가 없으면 의뢰 불가', async () => {
    const { post } = await open();
    expect((await post('/v1/kakao/quote', { stats: stats(6200) })).body).toMatchObject({ code: 'login_required', error: '내 카톡을 분석하려면 로그인이 필요해요' });
    await post('/v1/dev/login');
    const q = async (valid: number, over = {}) => (await post('/v1/kakao/quote', { stats: stats(valid, over) })).body!.quote;
    expect(await q(2000)).toMatchObject({ eligible: true, tier: 'small', price: 2, benefit: 'free_first', charge: 0, comparable: ['starts', 'reply'] });
    expect(await q(2001)).toMatchObject({ tier: 'normal', price: 4, charge: 0 });
    expect(await q(10000)).toMatchObject({ tier: 'normal', charge: 0 });
    expect(await q(10001)).toMatchObject({ tier: 'deep', price: 8, benefitApplied: 4, charge: 4, balanceBefore: 100, balanceAfter: 96 });
    expect(await q(30000)).toMatchObject({ tier: 'deep' });
    expect(await q(30001)).toMatchObject({ eligible: false, reason: 'oversized' });
    // 대화 시작 합계 5회 미만이고 답장도 한쪽만 10회 이상이면 비교할 지표가 없다
    expect(await q(500, { starts: { me: 2, them: 2 }, replies: { me: { n: 40, medianMin: 3 }, them: { n: 9, medianMin: null } } })).toMatchObject({ eligible: false, reason: 'insufficient', comparable: [] });
    expect(await q(500, { starts: { me: 2, them: 2 } })).toMatchObject({ eligible: true, comparable: ['reply'] });
    // 맞지 않는 값은 받지 않는다
    expect((await post('/v1/kakao/quote', { stats: stats(100, { messages: { me: 90, them: 90 } }) })).body!.code).toBe('bad_stats');
    expect((await post('/v1/kakao/quote', { stats: { valid: 'x' } })).body!.code).toBe('bad_stats');
  });

  it('의뢰: 첫 조사는 무료, 다음부터는 확인한 금액만. 리포트가 저장될 때 한 번 확정하고 같은 의뢰는 다시 만들지 않는다. 원문은 받지 않는다', async () => {
    const { post, get, last, calls, s } = await open();
    await post('/v1/dev/login');
    const a = crypto.randomUUID();
    const first = await post('/v1/kakao/cases', { id: a, stats: stats(6200), question: '나만 먼저 연락하는 걸까?', text: '원문은 무시된다' });
    expect(first.status).toBe(201);
    expect(first.body!.case).toMatchObject({ id: a, tier: 'normal', benefit: 'free_first', charged: 0, explainLeft: 0, question: '나만 먼저 연락하는 걸까?', report: { finding: '고객님이 먼저 말을 건 날이 더 많았어요.', answer: '기록만 보면 그래요.' } });
    expect(first.body!.case.report.evidence).toHaveLength(2);
    expect(first.body!.case.report.questions).toHaveLength(2);
    // 시스템 메시지는 노션 프롬프트 원문으로 시작하고, 서버가 확인한 집계값과 질문만 넘긴다
    expect(last().system.startsWith('당신은 ‘모두의 연애’의 AI 카카오톡 분석 탐정 ‘진실우’다.')).toBe(true);
    expect(last().user).toContain('"phase":"REPORT_READY"');
    expect(last().user).toContain('"customer_pct":75');
    expect(last().user).toContain('나만 먼저 연락하는 걸까?');
    expect(last().user).not.toContain('원문은 무시된다');
    const n = calls();
    expect((await post('/v1/kakao/cases', { id: a, stats: stats(6200) })).body).toMatchObject({ replayed: true });
    expect(calls()).toBe(n);
    // 두 번째 조사: 확인 전에는 만들지 않는다
    const b = crypto.randomUUID();
    const ask = await post('/v1/kakao/cases', { id: b, stats: stats(1500) });
    expect(ask.status).toBe(402);
    expect(ask.body).toMatchObject({ code: 'payment_required', price: 2, credits: 100 });
    expect(calls()).toBe(n);
    const paid = await post('/v1/kakao/cases', { id: b, stats: stats(1500), confirm: true, charge: 2 });
    expect(paid.body).toMatchObject({ case: { tier: 'small', benefit: 'credits', charged: 2, explainLeft: 1 }, account: { credits: 98 } });
    expect((await post('/v1/kakao/cases', { id: crypto.randomUUID(), stats: stats(500, { starts: { me: 1, them: 1 }, replies: { me: { n: 3, medianMin: null }, them: { n: 2, medianMin: null } } }), confirm: true })).body!.code).toBe('insufficient');
    expect((await get('/v1/kakao/cases')).body!.items.map((x: { id: string }) => x.id).sort()).toEqual([a, b].sort());
    const raw = (await s.client.query<{ content_enc: Uint8Array }>(`select content_enc from kakao_cases where id = '${a}'`)).rows[0];
    expect(Buffer.from(raw.content_enc).toString('utf8')).not.toContain('먼저');
  });

  it('후속 채팅: 유료 보고서의 설명 1회 → 1크레딧 확인. 서화 소개와 상담사 추천, 안전 대화는 차감하지 않고 한 번 거절한 추천은 다시 하지 않는다', async () => {
    const { post, setChat, last, calls } = await open();
    await post('/v1/dev/login');
    const free = crypto.randomUUID();
    await post('/v1/kakao/cases', { id: free, stats: stats(6200) });
    // 무료 보고서: 설명 1회가 없다 → 확인 전에는 모델을 부르지 않는다
    const n = calls();
    const ask = await post(`/v1/kakao/cases/${free}/chat`, { content: '답장이 늦은 편인가요?' });
    expect(ask.status).toBe(402);
    expect(ask.body).toMatchObject({ price: 1 });
    expect(calls()).toBe(n);
    expect((await post(`/v1/kakao/cases/${free}/chat`, { content: '답장이 늦은 편인가요?', confirm: true })).body).toMatchObject({ intent: 'record_grounded', counted: 'credit', charged: 1, account: { credits: 99 } });
    expect(last().user).toContain('"phase":"FOLLOWUP_CHAT"');
    expect(last().user).toContain('"seohwa_offer_allowed":true');
    // 기록 밖 질문: 서화를 한 번 소개하고 차감하지 않는다. 이미 보였거나 거절했으면 다시 권하지 않는다
    setChat({ intent_class: 'abstract_beyond_record', remaining_intent: 'abstract_beyond_record', offer: 'seohwa', reply: '아~ 하, 고객님. 이런 얘기는 제 전문이 아닌데요.' });
    expect((await post(`/v1/kakao/cases/${free}/chat`, { content: '우리 인연일까요?', confirm: true })).body).toMatchObject({ offer: 'seohwa', counted: null, account: { credits: 99 } });
    expect((await post(`/v1/kakao/cases/${free}/chat`, { content: '우리 인연일까요?', confirm: true, seohwaDeclined: true })).body).toMatchObject({ offer: 'none', counted: null });
    expect(last().user).toContain('"seohwa_offer_allowed":false');
    setChat({ intent_class: 'action_advice', remaining_intent: 'action_advice', offer: 'counselor', reply: '그건 이성현 쪽이 잘 봐요.' });
    expect((await post(`/v1/kakao/cases/${free}/chat`, { content: '뭐라고 답장할까요?', confirm: true })).body).toMatchObject({ offer: 'counselor', counted: null });
    expect((await post(`/v1/kakao/cases/${free}/chat`, { content: '뭐라고 답장할까요?', confirm: true, counselorDeclined: true })).body!.offer).toBe('none');
    // 유료 보고서: 기존 결과 설명 1회를 먼저 쓴다
    setChat({ intent_class: 'record_grounded', remaining_intent: 'none', offer: 'none', reply: '선톡은 고객님이 더 많아요.', clues: [{ kind: 'record', text: '유효 메시지 1,500개' }, { kind: 'record', text: '11월 4일 감기 안부를 먼저 물음 999회' }, { kind: 'guess', text: '먼저 연락하지 않는 이유는 판단 보류' }], next_topics: ['답장 시간도 궁금해요', '선톡 비율을 다시 설명해 주세요'] });
    const paid = crypto.randomUUID();
    await post('/v1/kakao/cases', { id: paid, stats: stats(1500), confirm: true });
    const explained = await post(`/v1/kakao/cases/${paid}/chat`, { content: '선톡 비율을 다시 설명해 주세요' });
    expect(explained.body).toMatchObject({ counted: 'explain', charged: 0 });
    // 짚은 단서: 집계값에 없는 숫자가 든 기록 단서는 버린다. 다음 주제에서 방금 보낸 말은 뺀다 (노션 3.3.1)
    expect(explained.body!.clues).toEqual([{ kind: 'record', text: '유효 메시지 1,500개' }, { kind: 'guess', text: '먼저 연락하지 않는 이유는 판단 보류' }]);
    expect(explained.body!.topics).toEqual(['답장 시간도 궁금해요']);
    expect((await post(`/v1/kakao/cases/${paid}/chat`, { content: '하나 더요' })).status).toBe(402);
    // 위험 신호는 모델 없이 안전 안내
    const m = calls();
    expect((await post(`/v1/kakao/cases/${paid}/chat`, { content: '죽고 싶어요' })).body).toMatchObject({ intent: 'safety', counted: null });
    expect(calls()).toBe(m);
  });
});

describe('/v1 서화 결혼운 상세 풀이: 단품·종합, 같은 조건 재사용, 확인 뒤 차감 (노션 서화 1.5.2·4절)', () => {
  const h = { 'x-access-code': 'code' };
  const birth = { year: 1990, month: 5, day: 20, hour: 9, minute: 30, isLunar: false, isLeapMonth: false, gender: 'female' };
  const reqOf = (system: string) => JSON.parse(system.slice(system.lastIndexOf('<request>') + 9, system.lastIndexOf('</request>')));
  const open = async () => {
    let calls = 0;
    let last = { system: '', user: '' };
    let timing = '혼인 얘기는 서두르지 말고 살림 기준이 맞을 때 꺼내 봐.';
    const s = await setup(
      async (args) => {
        calls += 1;
        last = { system: String(args.system), user: String(args.user) };
        return { text: JSON.stringify({ spouse_line: '말수는 적어도 챙기는 손이 빠른 사람', items: reqOf(last.system).requested_items.map((i: { id: string }) => ({ id: i.id, text: i.id === 'timing' ? timing : `${i.id} 풀이야.`, basis: ['일지 관성'] })), safety_type: 'none' }), stop: 'end_turn', usage: { input: 1, output: 1 } };
      },
      { DEV_LOGIN: '1', INTERPRET_ACCESS_CODE: 'code' },
    );
    const t = (await s.call('POST', '/v1/actors', null, undefined, h)).body!.token as string;
    return { s, post: (path: string, body?: unknown) => s.call('POST', path, t, body, h), get: (path: string) => s.call('GET', path, t, undefined, h), calls: () => calls, last: () => last, setTiming: (v: string) => (timing = v) };
  };

  it('열어 보기는 로그인·차감 없이 가격만. 단품은 로그인 → 가격 확인 → 저장될 때 한 번 차감하고, 다시 요청하면 그대로 돌려준다', async () => {
    const { post, get, calls, last } = await open();
    const state = await post('/v1/seohwa/marriage/state', { birth });
    expect(state.body).toMatchObject({ report: null, fullPrice: 15 });
    expect(state.body!.period).toMatch(/^\d{4}~\d{4}$/);
    expect(state.body!.items.map((i: { price: number | null }) => i.price)).toEqual([5, 4, 4, 4, 4, 4, null, null]);
    expect((await post('/v1/seohwa/marriage/buy', { birth, item: 'timing', confirm: true })).body).toMatchObject({ code: 'login_required', error: '결혼운 상세 풀이를 보려면 로그인이 필요해요' });
    await post('/v1/dev/login');
    expect((await post('/v1/seohwa/marriage/buy', { birth, item: 'money', confirm: true })).body!.code).toBe('full_only');
    const ask = await post('/v1/seohwa/marriage/buy', { birth, item: 'timing' });
    expect(ask.status).toBe(402);
    expect(ask.body).toMatchObject({ price: 5, credits: 100 });
    expect(calls()).toBe(0);
    const paid = await post('/v1/seohwa/marriage/buy', { birth, item: 'timing', confirm: true, question: '난 몇 년에 결혼할까?' });
    expect(paid.status).toBe(201);
    expect(paid.body).toMatchObject({ charged: 5, account: { credits: 95 }, fullPrice: 10, report: { owned: ['timing'], full: false, spouseLine: '말수는 적어도 챙기는 손이 빠른 사람' } });
    expect(paid.body!.report.items.timing.text).toContain('살림 기준');
    // 서버가 계산한 5개 연도의 근거와 후보 연도(최대 2개)를 넘긴다
    const req = reqOf(last().system);
    expect(req.year_facts).toHaveLength(5);
    expect(req.candidate_years.length).toBeLessThanOrEqual(2);
    expect(req.requested_items.map((i: { id: string }) => i.id)).toEqual(['timing']);
    const n = calls();
    expect((await post('/v1/seohwa/marriage/buy', { birth, item: 'timing', confirm: true })).body).toMatchObject({ charged: 0, replayed: true });
    expect(calls()).toBe(n);
    expect((await get('/v1/seohwa/marriage')).body!.items).toHaveLength(1);
    // 원국이 다르면 다른 결과다
    expect((await post('/v1/seohwa/marriage/state', { birth: { ...birth, day: 21 } })).body).toMatchObject({ report: null, fullPrice: 15, changed: { birth: true } });
    expect((await post('/v1/seohwa/marriage/state', { birth })).body!.changed).toBeNull();
  });

  it('종합 리포트는 이미 산 단품 값을 빼고 남은 항목만 쓴다. 근거 없는 연도가 나오면 받지 않고 차감하지 않는다', async () => {
    const { post, last, setTiming } = await open();
    await post('/v1/dev/login');
    await post('/v1/seohwa/marriage/buy', { birth, item: 'personality', confirm: true });
    await post('/v1/seohwa/marriage/buy', { birth, item: 'job', confirm: true });
    expect((await post('/v1/seohwa/marriage/buy', { birth, item: 'full' })).body).toMatchObject({ price: 7, credits: 92 });
    setTiming('1999년에 혼인하겠구나.');
    const bad = await post('/v1/seohwa/marriage/buy', { birth, item: 'full', confirm: true });
    expect(bad.status).toBe(502);
    expect(bad.body!.code).toBe('reading_failed');
    setTiming('살림을 함께 정할 마음이 설 때가 혼인 얘기가 익는 때야.');
    const full = await post('/v1/seohwa/marriage/buy', { birth, item: 'full', confirm: true });
    expect(full.body).toMatchObject({ charged: 7, account: { credits: 85 }, fullPrice: 0, report: { full: true, paid: 15 } });
    expect(Object.keys(full.body!.report.items).sort()).toEqual(['check', 'conflict', 'family', 'job', 'money', 'personality', 'place', 'timing']);
    const req = reqOf(last().system);
    expect(req.requested_items.map((i: { id: string }) => i.id)).toEqual(['timing', 'place', 'family', 'conflict', 'money', 'check']);
    expect(Object.keys(req.already_written).sort()).toEqual(['job', 'personality']);
    expect(full.body!.items.every((i: { owned: boolean }) => i.owned)).toBe(true);
  });
});

describe('/v1 이해인 성향 비교: 로그인 → 6크레딧 확인 → 저장될 때 한 번 차감 (노션 유료 상품 BM 4절)', () => {
  const h = { 'x-access-code': 'code' };
  it('세 항목의 차이와 대화 예시를 저장한다. 관찰이 빠지면 받지 않고, 같은 요청은 다시 차감하지 않는다', async () => {
    let calls = 0;
    let system = '';
    const s = await setup(
      async (args) => {
        calls += 1;
        system = String(args.system);
        return { text: JSON.stringify({ items: ['contact', 'affection', 'conflict'].map((id) => ({ id, difference: `${id} 에서 두 분은 속도가 달라요.`, example: '나는 이럴 때 이렇게 느껴.' })), closing: '세 가지 모두 속도의 차이로 이어져요.', safety_type: 'none' }), stop: 'end_turn', usage: { input: 1, output: 1 } };
      },
      { DEV_LOGIN: '1', INTERPRET_ACCESS_CODE: 'code' },
    );
    const t = (await s.call('POST', '/v1/actors', null, undefined, h)).body!.token as string;
    const post = (path: string, body?: unknown) => s.call('POST', path, t, body, h);
    const id = crypto.randomUUID();
    const observations = { contact: '하루에 한두 번 짧게 답해요', affection: '말보다 챙겨 주는 편이에요', conflict: '말없이 혼자 정리해요' };
    const base = { id, mine: '성향 검사 결과: ENFJ · E 쪽(70%)', observations };
    expect((await post('/v1/haein/compare', { ...base, confirm: true })).body).toMatchObject({ code: 'login_required', error: '성향 비교를 보려면 로그인이 필요해요' });
    await post('/v1/dev/login');
    expect((await post('/v1/haein/compare', { ...base, observations: { ...observations, conflict: ' ' }, confirm: true })).body!.code).toBe('no_observation');
    const ask = await post('/v1/haein/compare', base);
    expect(ask.status).toBe(402);
    expect(ask.body).toMatchObject({ price: 6, credits: 100 });
    expect(calls).toBe(0);
    const done = await post('/v1/haein/compare', { ...base, confirm: true });
    expect(done.status).toBe(201);
    expect(done.body).toMatchObject({ compare: { id, mode: 'type', charged: 6, closing: '세 가지 모두 속도의 차이로 이어져요.' }, account: { credits: 94 } });
    expect(done.body!.compare.items.map((i: { id: string }) => i.id)).toEqual(['contact', 'affection', 'conflict']);
    // 상대의 관찰과 내 검사 결과를 구분해 넘기고, 상대 유형은 확정하지 않게 한다
    expect(system).toContain('"partner_observations"');
    expect(system).toContain('상대의 유형(MBTI·애착유형)을 추정하거나 확정하지 않는다');
    expect((await post('/v1/haein/compare', { ...base, confirm: true })).body).toMatchObject({ replayed: true, account: { credits: 94 } });
    expect(calls).toBe(1);
    // 유형이 뚜렷하지 않으면 행동 중심으로
    // 유형이 뚜렷하지 않으면 검사에서 답한 행동을 넘겨 행동 중심으로 본다
    await post('/v1/haein/compare', { ...base, id: crypto.randomUUID(), mine: '"연락이 없으면 먼저 연락한다" → 그렇다', mode: 'behavior', confirm: true });
    expect(system).toContain('"mode":"behavior"');
    expect(system).toContain('연락이 없으면 먼저 연락한다');
    // 유형도 뚜렷하지 않고 분명하게 답한 문항도 없으면 팔지 않는다
    expect((await post('/v1/haein/compare', { ...base, id: crypto.randomUUID(), mine: '검사에서 답한 연애 행동: 분명하게 답한 문항이 없음', mode: 'behavior', confirm: true })).body!.code).toBe('retest');
    expect((await s.call('GET', '/v1/haein/compares', t, undefined, h)).body!.items).toHaveLength(2);
  });
  it('유료 비교 결과의 설명 1회: 결과 바로 뒤의 질문에 한 번, 상담 턴보다 먼저 쓴다 (노션 이해인 4.2)', async () => {
    const users: string[] = [];
    const s = await setup(
      async (args) => {
        if (String(args.system).includes('두 사람의 성향 비교'))
          return { text: JSON.stringify({ items: ['contact', 'affection', 'conflict'].map((id) => ({ id, difference: `${id} 에서 두 분은 속도가 달라요.`, example: '나는 이럴 때 이렇게 느껴.' })), closing: '세 가지 모두 속도의 차이예요.', safety_type: 'none' }), stop: 'end_turn', usage: { input: 1, output: 1 } };
        users.push(String(args.user));
        return { text: JSON.stringify({ category: 'normal', reply: '연락 속도가 다르다는 건 이런 뜻이에요.', my_line: '나는 답이 늦으면 불안해.', say_line: '짧게라도 답해 줄래?', survey: [], ending: false, safety_type: 'none' }), stop: 'end_turn', usage: { input: 1, output: 1 } };
      },
      { DEV_LOGIN: '1', INTERPRET_ACCESS_CODE: 'code' },
    );
    const t = (await s.call('POST', '/v1/actors', null, undefined, h)).body!.token as string;
    const post = (path: string, body?: unknown) => s.call('POST', path, t, body, h);
    await post('/v1/dev/login');
    const id = crypto.randomUUID();
    await post('/v1/haein/compare', { id, mine: '성향 검사 결과: ENFJ · E 쪽(70%)', observations: { contact: '하루에 한두 번 짧게 답해요', affection: '말보다 챙겨 주는 편이에요', conflict: '말없이 혼자 정리해요' }, confirm: true });
    const before = (await s.call('GET', '/v1/haein/turns', t, undefined, h)).body!.left as number;
    const first = await post('/v1/haein/chat', { messages: [{ role: 'user', content: '연락 속도가 다르다는 게 무슨 뜻이에요?' }], compareId: id });
    expect(first.body).toMatchObject({ charged: 0, counted: 'explain', turns: { left: before } }); // 상담 턴은 그대로
    expect(first.body).toMatchObject({ myLine: '', sayLine: '' }); // 설명 답에는 내 마음·건넬 말을 붙이지 않는다
    expect(users[0]).toContain('<compare_result>');
    // 같은 결과로 두 번째부터는 상담 턴을 쓴다
    const second = await post('/v1/haein/chat', { messages: [{ role: 'user', content: '그럼 애정 표현은요?' }], compareId: id });
    expect(second.body).toMatchObject({ charged: 0, counted: null, turns: { left: before - 1 } });
    expect(second.body).toMatchObject({ myLine: '나는 답이 늦으면 불안해.', sayLine: '짧게라도 답해 줄래?' });
    expect(users[1]).not.toContain('<compare_result>');
  });
});
