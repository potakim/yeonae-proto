/**
 * /v1 — 대화를 서버에 저장하는 API (2단계).
 * 브라우저는 방 ID 와 새 메시지만 보낸다. 서버가 이력을 읽어 기존 채팅 로직(api/chat.ts)을 부르고,
 * 사용자 메시지와 답을 한 트랜잭션으로 저장한다. 같은 requestId 는 한 번만 처리한다.
 *
 * 인증: Authorization: Bearer <이용자 토큰>. 토큰은 POST /v1/actors 에서 한 번만 돌려준다.
 * 기록: 본문·메모·제목은 암호화해 저장하고, 로그에는 남기지 않는다.
 */
import { and, asc, desc, eq, gt, ne, sql } from 'drizzle-orm';
import { Hono, type Context } from 'hono';
import { handleChat } from '../../api/chat.js';
import { CARDS, MAX_CHARS, MAX_TURNS, TALK_SPLIT, sanitizeMemo, splitTalk, type ChatMemo } from '../../src/lib/ai/chat.js';
import { isPersonaId } from '../../src/lib/ai/personas.js';
import { hashToken, looksLikeToken, newToken, open, openJson, seal, sealJson, type Keyring } from '../crypto.js';
import type { Db } from '../db/client.js';
import { actorSettings, actors, characterPrefs, memories, messages, obangDraws, requests, rooms, seohwaReadings, talismans, haeinCompares } from '../db/schema.js';
import { talismanCreate } from '../../api/talisman.js';
import { MAX_WISH, talismanOf } from '../../src/data/seohwa/talismans.js';
import { COMPAT_PRICE, NOTE_CONFIRM_PRICE, NOTE_EDIT_PRICE, TALISMAN_PRICE, LOGIN_LINES } from '../../src/data/pricing.js';
import { MAX_MEMORY_SUMMARY, MEMORY_TOPICS, memorySummaryOf, memoryTopicOf, type MemoryItem } from '../../src/lib/memory.js';
import { READING_ASK, READING_KINDS, readingKindOf, type ReadingKind } from '../../src/lib/seohwa/reading.js';
import { createHash, randomInt, randomUUID } from 'node:crypto';
import { OBANG_COLORS, kstDate, type ObangStatus } from '../../src/lib/seohwa/obang.js';
import { concernQuestion, isBranch, seohwaOpening } from '../seohwa/opening.js';
import { BadRequest, rateLimited, type Env, type HandlerDeps } from '../llm.js';
import { parseBirth } from '../birth.js';
import { PRACTICE, PRACTICE_TRIAL, cleanNote, freeAdviceLeft, isPracticeCounselor, noteLine, type NoteFields } from '../../src/data/practice.js';
import { practiceAdvice, practiceNote, practiceReply, PRACTICE_PROMPT_VERSION } from '../../api/practice.js';
import { CHARACTER_PROMPTS } from '../persona-v2/data.js';
import { safetyNote } from '../../src/lib/ai/chat.js';
import { EMPTY_WORRY, handoffOf, nextWorry, type WorryKind, type WorryState } from '../../src/data/handoff.js';
import { isV2Id } from '../persona-v2/types.js';
import { mountTarot } from './tarot.js';
import { mountMarriage } from './marriage.js';
import { mountHaeinCompare } from './haein-compare.js';
import { mountSilwoo } from './silwoo.js';
import { createTurns } from './turns.js';
import { HAEIN_LOGIN_LINE, HAEIN_TURNS, SEOHWA_TURNS, TURNS, TURNS_LOGIN_LINE } from '../../src/data/pricing.js';
import { HAEIN_PROMPT_VERSION, HAEIN_SYSTEM, haeinRequest, haeinSchema, type HaeinMode, type HaeinOut } from '../haein/prompt.js';
import { callJson, modelFor, resolveCaller } from '../llm.js';
import { withSafetyNote, type Category as SafetyCategory } from '../../src/lib/ai/chat.js';
import { strongCrisis } from '../../src/lib/ai/chat.js';

/**
 * 시험용 로그인을 쓸 수 있는가. 토스 로그인이 붙기 전까지 시험 서버에서만 켠다.
 * DEV_LOGIN=1 이고 접근 코드가 걸려 있을 때만 켜진다 (접근 코드 없이 열린 서버에서는 켜지지 않는다).
 */
export const devLoginOn = (env: Env): boolean => env.DEV_LOGIN === '1' && !!env.INTERPRET_ACCESS_CODE;
/** 시험용 로그인으로 처음 회원이 될 때 한 번 주는 시험용 크레딧 */
export const DEV_LOGIN_CREDITS = 100;

export interface V1Options {
  db: Db;
  keyring: Keyring;
  env: Env;
  deps?: HandlerDeps;
  now?: () => Date;
}

type Vars = { Variables: { actorId: string } };
type Ctx = Context<Vars>;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
export const isUuid = (v: unknown): v is string => typeof v === 'string' && UUID.test(v);

const KINDS = ['chat', 'practice', 'feature'] as const;
const ORIGINS = ['new', 'partner', 'continue', 'handoff'] as const;
const MAX_TITLE = 60;
const MAX_DRAFT = 2000;
const MAX_ROOMS = 300;
/** 이 시간이 지나도 끝나지 않은 요청은 실패한 것으로 보고 다시 받는다 (모델 호출 제한 시간보다 길게) */
export const STALE_MS = 3 * 60_000;

const aad = {
  title: (roomId: string) => `rooms.title|${roomId}`,
  topic: (roomId: string) => `rooms.topic|${roomId}`,
  memo: (roomId: string) => `rooms.memo|${roomId}`,
  draft: (roomId: string) => `rooms.draft|${roomId}`,
  note: (roomId: string) => `rooms.note|${roomId}`,
  content: (messageId: string) => `messages.content|${messageId}`,
};

type RoomRow = typeof rooms.$inferSelect;
type MessageRow = typeof messages.$inferSelect;

export function createV1(options: V1Options) {
  const { db, keyring, env } = options;
  const now = options.now ?? (() => new Date());
  const v1 = new Hono<Vars>();
  const turns = createTurns(db, now);
  /** 턴을 쓸 수 없을 때의 공통 응답: 비로그인은 로그인 안내, 회원은 1크레딧 사용 확인 (노션 일반 연애상담 BM 2.3) */
  const turnBlocked = (c: Ctx, q: { reason: 'login' | 'pay'; price: number; credits: number }) =>
    q.reason === 'login' ? c.json({ error: TURNS_LOGIN_LINE, code: 'turns_login' }, 403) : c.json({ error: q.credits < q.price ? '크레딧이 부족해요.' : '무료 턴을 모두 썼어요.', code: 'turns_pay', price: q.price, credits: q.credits }, 402);

  const fail = (c: Ctx, status: 400 | 401 | 404 | 409 | 413 | 429, error: string, code?: string) => c.json(code ? { error, code } : { error }, status);

  async function readBody(c: Ctx, maxBytes = 8_000): Promise<Record<string, unknown> | Response> {
    const raw = await c.req.text();
    if (raw.length > maxBytes) return fail(c, 413, '요청이 너무 커요.');
    try {
      const body = raw ? JSON.parse(raw) : {};
      if (!body || typeof body !== 'object' || Array.isArray(body)) return fail(c, 400, 'JSON 객체가 필요해요.');
      return body as Record<string, unknown>;
    } catch {
      return fail(c, 400, 'JSON 형식이 아니에요.');
    }
  }

  /** 상대 노트: 회원이 저장한 노트는 항목별 JSON, 비로그인 초안은 한 줄이다 */
  const noteOf = (r: RoomRow): { text: string; fields: NoteFields | null } | null => {
    if (!r.noteEnc) return null;
    const raw = open(keyring, r.noteEnc, aad.note(r.id));
    if (raw.startsWith('{')) {
      const fields = cleanNote(JSON.parse(raw));
      if (fields) return { text: noteLine(fields), fields };
    }
    return { text: raw, fields: null };
  };
  const worryOf = (r: RoomRow): WorryState => ({ ...EMPTY_WORRY, ...((r.worry ?? {}) as Partial<WorryState>) });
  const roomDto = (r: RoomRow, withDraft = false) => ({
    id: r.id,
    character: r.character,
    kind: r.kind,
    title: open(keyring, r.titleEnc, aad.title(r.id)),
    origin: r.origin,
    parentId: r.parentId,
    partnerId: r.partnerId,
    pinned: r.pinned,
    createdAt: r.createdAt.toISOString(),
    updatedAt: r.updatedAt.toISOString(),
    ...(withDraft
      ? {
          draft: r.draftEnc ? open(keyring, r.draftEnc, aad.draft(r.id)) : '',
          topic: r.topicEnc ? open(keyring, r.topicEnc, aad.topic(r.id)) : null,
          // 메모는 사용자가 말한 사실의 요약이다. 본인에게만 돌려준다 (화면의 '기억 지우기'·이어서 상담에 쓰인다)
          memo: r.memoEnc ? openJson<ChatMemo>(keyring, r.memoEnc, aad.memo(r.id)) : null,
          episodes: r.episodes,
          // 특수기능 제안이 아직 열려 있는지 (닫았거나 보냈으면 선택지를 다시 보이지 않는다)
          handoffOpen: worryOf(r).shown && !worryOf(r).declined && !worryOf(r).accepted,
          practiceOpen: worryOf(r).practice === 'offered',
          // 연습방: 이 방 전용 상대 노트 (본인에게만, 다른 방에는 주지 않는다)
          ...(r.kind === 'practice' ? { note: noteOf(r)?.text ?? null, noteFields: noteOf(r)?.fields ?? null, noteConfirmed: !!r.noteConfirmedAt, notePaid: !!r.notePaidAt } : {}),
        }
      : {}),
  });

  const messageDto = (m: MessageRow) => {
    const { card, safety, evidence, noReply, handoff, handoffClosed, practiceOffer, suggestion, situation } = m.meta as { card?: string; safety?: unknown; evidence?: unknown; noReply?: boolean; handoff?: string; handoffClosed?: string; practiceOffer?: boolean; suggestion?: string; situation?: boolean };
    return {
      id: m.id,
      seq: m.seq,
      sender: m.sender,
      content: open(keyring, m.contentEnc, aad.content(m.id)),
      ...(card && card !== 'none' ? { card } : {}),
      ...(safety ? { safety } : {}),
      ...(evidence ? { evidence } : {}),
      ...(noReply ? { noReply: true } : {}),
      ...(handoff ? { handoff } : {}),
      ...(handoffClosed ? { handoffClosed } : {}),
      ...(practiceOffer ? { practiceOffer: true } : {}),
      ...(suggestion ? { suggestion } : {}),
      ...(situation ? { situation: true } : {}),
      createdAt: m.createdAt.toISOString(),
    };
  };

  const ownRoom = async (actorId: string, id: string | undefined): Promise<RoomRow | undefined> => {
    if (!isUuid(id)) return undefined;
    const [room] = await db.select().from(rooms).where(and(eq(rooms.id, id), eq(rooms.actorId, actorId)));
    return room;
  };

  const messagesOf = async (requestId: string) =>
    (await db.select().from(messages).where(eq(messages.requestId, requestId)).orderBy(asc(messages.seq))).map(messageDto);

  /* ───────────── 이용자 ───────────── */

  // 익명 이용자 발급. 토큰 원문은 이 응답에서만 볼 수 있다
  v1.post('/actors', async (c) => {
    if (rateLimited(c.req.raw, 'actors', 10)) return fail(c, 429, '잠시 뒤 다시 시도해 주세요.');
    const { token, hash } = newToken();
    const id = crypto.randomUUID();
    const t = now();
    await db.insert(actors).values({ id, kind: 'anon', tokenHash: hash, createdAt: t, lastSeenAt: t });
    return c.json({ actorId: id, token }, 201);
  });

  // 접근 코드가 맞는지만 확인하는 주소 (이용자 토큰 없이). 화면이 처음 열릴 때 쓴다
  v1.get('/ping', (c) => c.body(null, 204));

  v1.use('*', async (c, next) => {
    const header = c.req.header('authorization') ?? '';
    const token = header.startsWith('Bearer ') ? header.slice(7).trim() : '';
    if (!looksLikeToken(token)) return fail(c, 401, '이용자 확인이 필요해요.', 'unauthorized');
    const [actor] = await db.select().from(actors).where(eq(actors.tokenHash, hashToken(token)));
    if (!actor || actor.mergedInto) return fail(c, 401, '이용자 확인이 필요해요.', 'unauthorized');
    const t = now();
    if (t.getTime() - actor.lastSeenAt.getTime() > 3_600_000) await db.update(actors).set({ lastSeenAt: t }).where(eq(actors.id, actor.id));
    c.set('actorId', actor.id);
    await next();
  });

  v1.get('/me', (c) => c.json({ actorId: c.get('actorId'), kind: 'anon' }));

  // 내 데이터 전체 삭제: 방·메시지·요청·상대·출생정보·보관함·설정이 함께 지워진다 (on delete cascade)
  v1.delete('/me', async (c) => {
    await db.delete(actors).where(eq(actors.id, c.get('actorId')));
    return c.body(null, 204);
  });

  /* ───────────── 대화방 ───────────── */

  v1.get('/rooms', async (c) => {
    const actorId = c.get('actorId');
    const character = c.req.query('character');
    const where = character ? and(eq(rooms.actorId, actorId), eq(rooms.character, character)) : eq(rooms.actorId, actorId);
    const list = await db.select().from(rooms).where(where).orderBy(desc(rooms.pinned), desc(rooms.updatedAt)).limit(MAX_ROOMS);
    return c.json({ rooms: list.map((r) => roomDto(r)) });
  });

  v1.post('/rooms', async (c) => {
    const actorId = c.get('actorId');
    const body = await readBody(c);
    if (body instanceof Response) return body;
    if (!isPersonaId(body.character)) return fail(c, 400, 'character 값이 올바르지 않아요.');
    const title = typeof body.title === 'string' ? body.title.trim().slice(0, MAX_TITLE) : '';
    if (!title) return fail(c, 400, 'title 이 필요해요.');
    const kind = KINDS.find((k) => k === body.kind) ?? 'chat';
    const origin = ORIGINS.find((o) => o === body.origin) ?? 'new';
    // 방 ID 는 브라우저가 정해도 된다 (같은 만들기 요청을 다시 보내도 방이 하나만 생기게)
    if (body.id !== undefined && !isUuid(body.id)) return fail(c, 400, 'id 는 UUID 여야 해요.');
    const id = isUuid(body.id) ? body.id : crypto.randomUUID();
    let parentId: string | null = null;
    if (body.parentId !== undefined && body.parentId !== null) {
      const parent = await ownRoom(actorId, body.parentId as string);
      if (!parent) return fail(c, 400, 'parentId 가 내 대화방이 아니에요.');
      parentId = parent.id;
    }
    const topic = typeof body.topic === 'string' ? body.topic.trim().slice(0, 80) : '';
    const [{ count }] = await db.select({ count: sql<number>`count(*)::int` }).from(rooms).where(eq(rooms.actorId, actorId));
    if (count >= MAX_ROOMS) return fail(c, 409, '대화방이 너무 많아요. 쓰지 않는 방을 지운 뒤 다시 만들어 주세요.', 'room_limit');
    const t = now();
    const created = await db
      .insert(rooms)
      .values({
        id,
        actorId,
        character: body.character,
        kind,
        origin,
        parentId,
        titleEnc: seal(keyring, title, aad.title(id)),
        // 이어서 하는 상담·상대별 상담은 화면이 만든 요약 메모를 가지고 시작한다
        ...(body.memo !== undefined && body.memo !== null ? { memoEnc: sealJson(keyring, sanitizeMemo(body.memo), aad.memo(id)) } : {}),
        ...(topic ? { topicEnc: seal(keyring, topic, aad.topic(id)) } : {}),
        createdAt: t,
        updatedAt: t,
      })
      .onConflictDoNothing()
      .returning();
    if (created.length) return c.json({ room: roomDto(created[0], true) }, 201);
    const existing = await ownRoom(actorId, id);
    if (!existing) return fail(c, 409, '이미 쓰이고 있는 id 예요.', 'id_conflict');
    return c.json({ room: roomDto(existing, true) }, 200);
  });

  v1.get('/rooms/:id', async (c) => {
    const room = await ownRoom(c.get('actorId'), c.req.param('id'));
    if (!room) return fail(c, 404, '없는 대화방이에요.');
    const limit = Math.min(Math.max(Number(c.req.query('limit')) || 200, 1), 500);
    const list = await db.select().from(messages).where(eq(messages.roomId, room.id)).orderBy(desc(messages.seq)).limit(limit);
    return c.json({ room: roomDto(room, true), messages: list.reverse().map(messageDto) });
  });

  v1.patch('/rooms/:id', async (c) => {
    const room = await ownRoom(c.get('actorId'), c.req.param('id'));
    if (!room) return fail(c, 404, '없는 대화방이에요.');
    const body = await readBody(c);
    if (body instanceof Response) return body;
    const patch: Partial<typeof rooms.$inferInsert> = {};
    if (body.title !== undefined) {
      const title = typeof body.title === 'string' ? body.title.trim().slice(0, MAX_TITLE) : '';
      if (!title) return fail(c, 400, 'title 값이 올바르지 않아요.');
      patch.titleEnc = seal(keyring, title, aad.title(room.id));
    }
    if (body.pinned !== undefined) {
      if (typeof body.pinned !== 'boolean') return fail(c, 400, 'pinned 값이 올바르지 않아요.');
      patch.pinned = body.pinned;
    }
    if (body.draft !== undefined) {
      if (typeof body.draft !== 'string' || body.draft.length > MAX_DRAFT) return fail(c, 400, 'draft 값이 올바르지 않아요.');
      patch.draftEnc = body.draft ? seal(keyring, body.draft, aad.draft(room.id)) : null;
    }
    // 기억 지우기: 메모를 비운 값으로 덮어쓴다
    if (body.memo !== undefined) patch.memoEnc = sealJson(keyring, sanitizeMemo(body.memo), aad.memo(room.id));
    if (!Object.keys(patch).length) return fail(c, 400, '바꿀 값이 없어요.');
    const [updated] = await db.update(rooms).set(patch).where(eq(rooms.id, room.id)).returning();
    if (!updated) return fail(c, 404, '없는 대화방이에요.');
    return c.json({ room: roomDto(updated, true) });
  });

  // 방을 지우면 메시지·초안·메모가 즉시 함께 지워진다 (되돌릴 수 없다)
  v1.delete('/rooms/:id', async (c) => {
    const id = c.req.param('id');
    const deleted = isUuid(id) ? await db.delete(rooms).where(and(eq(rooms.id, id), eq(rooms.actorId, c.get('actorId')))).returning({ id: rooms.id }) : [];
    if (!deleted.length) return fail(c, 404, '없는 대화방이에요.');
    // 원본 상담을 지우면 그 상담에서 만든 기억도 함께 지운다 (1.9.2)
    await db.delete(memories).where(and(eq(memories.actorId, c.get('actorId')), eq(memories.roomRef, id)));
    return c.body(null, 204);
  });

  /* ───────────── 대화 연습 (노션 최종기획안 3.1, 일반 연애상담 07) ───────────── */
  const practiceUsage = async (actorId: string) => {
    const [row] = await db.select({ n: actorSettings.practiceReplies, a: actorSettings.adviceUsed }).from(actorSettings).where(eq(actorSettings.actorId, actorId));
    return { left: Math.max(0, PRACTICE_TRIAL - (row?.n ?? 0)), total: PRACTICE_TRIAL, advice: freeAdviceLeft(row?.n ?? 0, row?.a ?? 0) };
  };
  const trialLeft = async (actorId: string) => (await practiceUsage(actorId)).left;
  /** 연습 대화의 맥락: 마지막 '새 상황' 뒤의 말만 쓴다. 실제 답장은 표시를 붙여 구분한다 */
  const practiceContext = async (room: RoomRow) => {
    const recent = (await db.select().from(messages).where(eq(messages.roomId, room.id)).orderBy(desc(messages.seq)).limit(MAX_TURNS)).reverse();
    const at = recent.map((m) => !!(m.meta as { situation?: boolean }).situation).lastIndexOf(true);
    const situation = at >= 0 ? open(keyring, recent[at].contentEnc, aad.content(recent[at].id)) : null;
    const history = recent
      .slice(at + 1)
      .filter((m) => m.sender === 'user' || m.sender === 'virtual_partner' || m.sender === 'real_reply')
      .map((m) => ({ role: m.sender === 'user' ? ('user' as const) : ('assistant' as const), content: `${m.sender === 'real_reply' ? '(실제 답장) ' : ''}${open(keyring, m.contentEnc, aad.content(m.id))}` }));
    return { situation, history };
  };
  /** 연습방에 턴을 쓰지 않는 말 한 줄을 남긴다 (실제 답장·새 상황·조언) */
  const appendPractice = async (room: RoomRow, sender: 'real_reply' | 'fixed' | 'advice', content: string, meta: Record<string, unknown>) =>
    db.transaction(async (tx) => {
      const [locked] = await tx.select({ nextSeq: rooms.nextSeq }).from(rooms).where(eq(rooms.id, room.id)).for('update');
      if (!locked) return null;
      const id = crypto.randomUUID();
      const t = now();
      const [row] = await tx.insert(messages).values({ id, roomId: room.id, seq: locked.nextSeq, sender, contentEnc: seal(keyring, content, aad.content(id)), meta, createdAt: t }).returning();
      await tx.update(rooms).set({ nextSeq: locked.nextSeq + 1, updatedAt: t }).where(eq(rooms.id, room.id));
      return row;
    });
  const practiceRoom = async (c: Ctx) => {
    const room = await ownRoom(c.get('actorId'), c.req.param('id'));
    return room && room.kind === 'practice' && room.noteEnc && room.noteConfirmedAt ? room : null;
  };
  // 실제 답장 반영 / 새 상황으로 연습: 사용자가 입력·확인한 문장만 이 방의 맥락에 넣는다. 노트를 바꾸지 않고 무료이며 가상 답변으로 세지 않는다
  v1.post('/rooms/:id/practice-context', async (c) => {
    const room = await practiceRoom(c);
    if (!room) return fail(c, 404, '없는 연습방이에요.');
    const body = await readBody(c, 2000);
    if (body instanceof Response) return body;
    const content = typeof body.content === 'string' ? body.content.trim().slice(0, MAX_CHARS) : '';
    if (!content || (body.type !== 'real_reply' && body.type !== 'situation')) return fail(c, 400, '내용을 입력해 주세요.');
    const row = body.type === 'real_reply' ? await appendPractice(room, 'real_reply', content, {}) : await appendPractice(room, 'fixed', content, { situation: true });
    if (!row) return fail(c, 404, '없는 연습방이에요.');
    return c.json({ message: messageDto(row) });
  });
  // 연습 중 조언: 무료 조언이 남아 있을 때만 만든다. 정상 저장될 때 1회 쓴다. 같은 요청 ID 는 한 번만 센다
  v1.post('/rooms/:id/advice', async (c) => {
    const actorId = c.get('actorId');
    const room = await practiceRoom(c);
    if (!room || !isPracticeCounselor(room.character)) return fail(c, 404, '없는 연습방이에요.');
    const body = await readBody(c, 200);
    if (body instanceof Response) return body;
    if (!isUuid(body.requestId)) return fail(c, 400, 'requestId(UUID)가 필요해요.');
    const [dup] = await db.select().from(messages).where(and(eq(messages.roomId, room.id), eq(messages.requestId, body.requestId)));
    if (dup) return c.json({ message: messageDto(dup), usage: await practiceUsage(actorId), replayed: true });
    // 무료 조언이 없으면 일반 상담 1턴을 쓴다. 쓰기 전에 먼저 확인받는다 (노션 BM 2.2). 확인한 요청만 만든다
    const paidAdvice = (await practiceUsage(actorId)).advice <= 0;
    const adviceMember = (await accountOf(actorId)).member;
    if (paidAdvice) {
      const q = await turns.quote(actorId, room.character, adviceMember);
      if (!q.ok && (q.reason === 'login' || q.credits < q.price)) return turnBlocked(c, q);
      if (body.confirm !== true) return c.json({ error: '무료 조언을 모두 썼어요. 이번 조언은 일반 상담 1턴을 써요.', code: 'advice_turn', source: q.ok ? q.source : 'credit', price: q.ok ? 0 : q.price, credits: (await accountOf(actorId)).credits }, 402);
    }
    const { history } = await practiceContext(room);
    if (!history.some((m) => m.role === 'assistant')) return fail(c, 409, '가상 상대의 답을 받은 뒤에 물어볼 수 있어요.', 'no_reply_yet');
    const out = await practiceAdvice(room.character, CHARACTER_PROMPTS[room.character], noteOf(room)!.text, history, env, options.deps);
    if (out instanceof Response) return new Response(out.body, { status: out.status, headers: { 'content-type': 'application/json; charset=utf-8' } });
    if (out.category !== 'normal' || !out.advice) return c.json({ error: `조언은 잠깐 멈출게요. ${safetyNote(out.category === 'normal' ? 'crisis' : out.category, 'polite')}`, code: 'safety' }, 409);
    const row = await db.transaction(async (tx) => {
      const [locked] = await tx.select({ nextSeq: rooms.nextSeq }).from(rooms).where(eq(rooms.id, room.id)).for('update');
      if (!locked) return null;
      const id = crypto.randomUUID();
      const t = now();
      const [made] = await tx.insert(messages).values({ id, roomId: room.id, seq: locked.nextSeq, sender: 'advice', contentEnc: seal(keyring, out.advice, aad.content(id)), meta: { suggestion: out.suggestion, model: out.model, promptVersion: PRACTICE_PROMPT_VERSION }, requestId: body.requestId as string, createdAt: t }).returning();
      await tx.update(rooms).set({ nextSeq: locked.nextSeq + 1, updatedAt: t }).where(eq(rooms.id, room.id));
      if (paidAdvice) await turns.spend(tx, actorId, room.character, adviceMember, true);
      else await tx.insert(actorSettings).values({ actorId, adviceUsed: 1 }).onConflictDoUpdate({ target: actorSettings.actorId, set: { adviceUsed: sql`${actorSettings.adviceUsed} + 1` } });
      return made;
    });
    if (!row) return fail(c, 404, '없는 연습방이에요.');
    return c.json({ message: messageDto(row), usage: await practiceUsage(actorId), replayed: false });
  });
  /** 제안을 받은 일반 상담방에서 사용자가 직접 한 말만으로 노트 초안을 만든다. 다른 방·공통 기억은 쓰지 않는다 */
  const draftNote = async (parent: RoomRow): Promise<string | null> => {
    const said = (await db.select().from(messages).where(and(eq(messages.roomId, parent.id), eq(messages.sender, 'user'))).orderBy(desc(messages.seq)).limit(MAX_TURNS)).reverse().map((m) => open(keyring, m.contentEnc, aad.content(m.id)));
    return practiceNote(said, env, options.deps).catch(() => null);
  };
  // '새 대화창에서 연습하기': 현재 담당의 새 연습방을 무료로 만든다. 같은 수락(같은 방 ID)의 중복 탭·재시도는 한 방으로 처리한다
  v1.post('/rooms/:id/practice', async (c) => {
    const actorId = c.get('actorId');
    const parent = await ownRoom(actorId, c.req.param('id'));
    if (!parent) return fail(c, 404, '없는 대화방이에요.');
    if (parent.kind !== 'chat' || !isPracticeCounselor(parent.character)) return fail(c, 400, '이 상담방에서는 연습을 열 수 없어요.');
    const body = await readBody(c, 500);
    if (body instanceof Response) return body;
    if (!isUuid(body.id)) return fail(c, 400, 'id(UUID)가 필요해요.');
    const title = typeof body.title === 'string' && body.title.trim() ? body.title.trim().slice(0, MAX_TITLE) : '대화 연습';
    const had = await ownRoom(actorId, body.id);
    if (had && (had.kind !== 'practice' || had.parentId !== parent.id)) return fail(c, 409, '같은 ID 의 다른 대화방이 있어요.', 'id_conflict');
    let room = had;
    if (!room) {
      const t = now();
      const [made] = await db
        .insert(rooms)
        .values({ id: body.id, actorId, character: parent.character, kind: 'practice', origin: 'new', parentId: parent.id, titleEnc: seal(keyring, title, aad.title(body.id)), createdAt: t, updatedAt: t })
        .onConflictDoNothing()
        .returning();
      room = made ?? (await ownRoom(actorId, body.id));
      if (!room) return fail(c, 409, '연습방을 만들지 못했어요. 다시 시도해 주세요.');
      // 수락했으니 원래 상담방의 칩은 닫는다 (거절이 아니다 — 같은 고민에서 다시 제안할 수 있다)
      const st = worryOf(parent);
      if (st.practice === 'offered') await db.update(rooms).set({ worry: { ...st, practice: undefined } }).where(eq(rooms.id, parent.id));
    }
    // 초안이 없으면(처음이거나 앞서 실패) 만든다. 실패해도 방은 그대로 두고 같은 방에서 다시 시도한다. 비용·횟수 없음
    if (!room.noteEnc) {
      const note = await draftNote(parent);
      if (note) [room] = await db.update(rooms).set({ noteEnc: seal(keyring, note, aad.note(room.id)) }).where(eq(rooms.id, room.id)).returning();
    }
    return c.json({ room: roomDto(room, true), trial: await practiceUsage(actorId) }, had ? 200 : 201);
  });
  // '여기서 계속 이야기하기': 이 고민에서는 연습을 다시 권하지 않는다
  v1.post('/rooms/:id/practice/decline', async (c) => {
    const room = await ownRoom(c.get('actorId'), c.req.param('id'));
    if (!room) return fail(c, 404, '없는 대화방이에요.');
    await db.update(rooms).set({ worry: { ...worryOf(room), practice: 'declined' } }).where(eq(rooms.id, room.id));
    return c.body(null, 204);
  });
  // 상대 노트: confirm = 초안을 확인하고 체험을 시작한다(무료). retry = 초안을 다시 만든다(확인 전, 초안이 없을 때만)
  v1.post('/rooms/:id/note', async (c) => {
    const actorId = c.get('actorId');
    let room = await ownRoom(actorId, c.req.param('id'));
    if (!room || room.kind !== 'practice') return fail(c, 404, '없는 연습방이에요.');
    const body = await readBody(c, 200);
    if (body instanceof Response) return body;
    if (body.action === 'retry' && !room.noteEnc && room.parentId) {
      const parent = await ownRoom(actorId, room.parentId);
      const note = parent ? await draftNote(parent) : null;
      if (!note) return fail(c, 409, '초안을 만들지 못했어요. 잠시 후 다시 시도해 주세요.', 'note_failed');
      [room] = await db.update(rooms).set({ noteEnc: seal(keyring, note, aad.note(room.id)) }).where(eq(rooms.id, room.id)).returning();
    } else if (body.action === 'confirm') {
      if (!room.noteEnc) return fail(c, 409, '확인할 초안이 없어요.', 'note_required');
      if (!room.noteConfirmedAt) [room] = await db.update(rooms).set({ noteConfirmedAt: now() }).where(eq(rooms.id, room.id)).returning();
    } else if (body.action === 'save') {
      // 회원의 노트 확정·수정 (크레딧 전용): 방별 최초 확정 2크레딧, 이후 실제로 달라진 저장 1건당 1크레딧. 무변경은 무료
      const account = await accountOf(actorId);
      if (!account.member) return loginRequired(c, PRACTICE.login);
      const fields = cleanNote(body.note);
      if (!fields) return fail(c, 400, '상대 호칭·현재 관계·대화 목적을 적어 주세요.');
      const before = noteOf(room);
      const first = !room.notePaidAt;
      const changed = first || !before?.fields || noteLine(before.fields) !== noteLine(fields);
      const price = first ? NOTE_CONFIRM_PRICE : changed ? NOTE_EDIT_PRICE : 0;
      if (price > 0 && (body.confirm !== true || account.credits < price)) return paymentRequired(c, price, account.credits);
      if (price > 0) {
        const roomId = room.id;
        const saved = await db.transaction(async (tx) => {
          const paid = await tx.update(actorSettings).set({ credits: sql`${actorSettings.credits} - ${price}` }).where(and(eq(actorSettings.actorId, actorId), sql`${actorSettings.credits} >= ${price}`)).returning({ id: actorSettings.actorId });
          if (!paid.length) return null;
          const t = now();
          const [row] = await tx.update(rooms).set({ noteEnc: seal(keyring, JSON.stringify(fields), aad.note(roomId)), noteConfirmedAt: t, notePaidAt: sql`coalesce(${rooms.notePaidAt}, ${t})` }).where(eq(rooms.id, roomId)).returning();
          return row;
        });
        if (!saved) return paymentRequired(c, price, (await accountOf(actorId)).credits);
        room = saved;
      }
      return c.json({ room: roomDto(room, true), trial: await practiceUsage(actorId), charged: price, account: await accountOf(actorId) });
    } else return fail(c, 400, 'action 을 확인해 주세요.');
    return c.json({ room: roomDto(room, true), trial: await practiceUsage(actorId) });
  });

  /** 연습방에서 보낸 말 → 가상 상대의 답 한 번. 정상 저장될 때만 체험 1회를 쓴다 */
  async function practiceTurn(c: Ctx, actorId: string, room: RoomRow, requestId: string, content: string, confirm: boolean): Promise<Response> {
    if (!room.noteEnc || !room.noteConfirmedAt) return fail(c, 409, '상대 노트 초안을 먼저 확인해 주세요.', 'note_required');
    const account = await accountOf(actorId);
    if (account.member) {
      // 회원: 남은 체험분과 관계없이 다음 가상 답변 전에 노트 최초 확정이 필요하다. 로그인만으로 자동 확정·차감·전송하지 않는다
      if (!room.notePaidAt) return c.json({ error: '상대 노트를 확정하면 연습을 이어갈 수 있어요.', code: 'note_unpaid', price: NOTE_CONFIRM_PRICE, credits: account.credits }, 402);
    } else if ((await trialLeft(actorId)) <= 0) {
      // 비로그인: 세 번째 요청은 만들기 전에 막는다. 로그인 뒤에 이어 간다
      return c.json({ error: PRACTICE.login, code: 'login_required', limit: PRACTICE.limit }, 403);
    }
    // 가상 상대의 새 답변도 일반 상담 1턴이다: 담당 상담사의 전용분과 공용분을 함께 쓴다. 위험 신호가 분명한 말은 막지 않는다
    if (!strongCrisis(content)) {
      const q = await turns.quote(actorId, room.character, account.member);
      if (!q.ok && (q.reason === 'login' || !confirm || q.credits < q.price)) return turnBlocked(c, q);
    }
    const attempt = await claim(c, requestId, actorId, room.id);
    if (typeof attempt !== 'number') return attempt;
    try {
      const { situation, history } = await practiceContext(room);
      const out = await practiceReply(noteOf(room)!.text, history, content, env, options.deps, situation);
      if (out instanceof Response) {
        await finish(requestId, attempt, `practice_${out.status}`);
        return new Response(out.body, { status: out.status, headers: { 'content-type': 'application/json; charset=utf-8' } });
      }
      const safe = out.category === 'normal' && !!out.reply;
      // 위험 신호: 가상 상대의 답 대신 안전 안내를 한다. 체험 횟수를 쓰지 않는다
      const text = safe ? out.reply : `연습은 여기서 잠깐 멈출게요. ${safetyNote(out.category === 'normal' ? 'crisis' : out.category, 'polite', content)}`;
      const saved = await db.transaction(async (tx) => {
        const [locked] = await tx.select({ nextSeq: rooms.nextSeq }).from(rooms).where(eq(rooms.id, room.id)).for('update');
        if (!locked) return null;
        const t = now();
        const userId = crypto.randomUUID();
        const replyId = crypto.randomUUID();
        const rows: (typeof messages.$inferInsert)[] = [
          { id: userId, roomId: room.id, seq: locked.nextSeq, sender: 'user', contentEnc: seal(keyring, content, aad.content(userId)), meta: {}, requestId, createdAt: t },
          { id: replyId, roomId: room.id, seq: locked.nextSeq + 1, sender: safe ? 'virtual_partner' : 'fixed', contentEnc: seal(keyring, text, aad.content(replyId)), meta: safe ? { model: out.model, promptVersion: PRACTICE_PROMPT_VERSION } : { safety: { category: out.category } }, requestId, createdAt: t },
        ];
        const inserted = await tx.insert(messages).values(rows).returning();
        await tx.update(rooms).set({ nextSeq: locked.nextSeq + 2, updatedAt: t }).where(eq(rooms.id, room.id));
        // 정상 가상 답변 수는 회원도 센다 (무료 조언 적립 기준)
        if (safe) {
          await tx.insert(actorSettings).values({ actorId, practiceReplies: 1 }).onConflictDoUpdate({ target: actorSettings.actorId, set: { practiceReplies: sql`${actorSettings.practiceReplies} + 1` } });
          await turns.spend(tx, actorId, room.character, account.member, confirm);
        }
        const done = await tx
          .update(requests)
          .set({ status: 'succeeded', finishedAt: t, result: { messageIds: rows.map((r) => r.id), silent: false } })
          .where(and(eq(requests.id, requestId), eq(requests.status, 'accepted'), eq(requests.attempt, attempt)))
          .returning({ id: requests.id });
        if (!done.length) throw new Superseded();
        return inserted.sort((a, b) => a.seq - b.seq);
      });
      if (!saved) {
        await finish(requestId, attempt, 'room_deleted');
        return fail(c, 404, '없는 대화방이에요.');
      }
      return c.json({ requestId, status: 'succeeded', replayed: false, silent: false, messages: saved.map(messageDto), memo: null, trial: await practiceUsage(actorId), turns: await turns.summary(actorId, room.character, account.member) });
    } catch (error) {
      if (error instanceof Superseded) return fail(c, 409, '요청이 너무 오래 걸려 취소됐어요. 다시 보내 주세요.', 'superseded');
      await finish(requestId, attempt, 'exception').catch(() => {});
      throw error;
    }
  }

  /* ───────────── 로그인 상태와 크레딧 ───────────── */
  /** 회원인가 (토스 로그인 또는 시험용 로그인). 로그인이 필요한 기능은 이 값으로 막는다 */
  const accountOf = async (actorId: string) => {
    const [actor] = await db.select({ kind: actors.kind }).from(actors).where(eq(actors.id, actorId));
    const [row] = await db.select({ credits: actorSettings.credits, dev: actorSettings.devMember }).from(actorSettings).where(eq(actorSettings.actorId, actorId));
    return { member: actor?.kind === 'member', dev: !!row?.dev, credits: row?.credits ?? 0, devLogin: devLoginOn(env) };
  };
  v1.get('/account', async (c) => c.json(await accountOf(c.get('actorId'))));
  // 이 상담사 방에서 지금 쓸 수 있는 턴 (화면의 잔여량 표시용. 실제 사용은 답변이 저장될 때 서버가 정한다)
  v1.get('/turns', async (c) => {
    const actorId = c.get('actorId');
    const character = String(c.req.query('character') ?? '');
    const member = (await accountOf(actorId)).member;
    return c.json(character === 'saju-master' ? await seohwaTurns(actorId, member) : await turns.summary(actorId, character, member));
  });
  /**
   * 서화 자유 상담 (노션 서화 4절): 일반 상담과 별도로 최초 5턴. 비로그인 첫 답변도 포함한다 (첫 답변은 로그인 없이, 두 번째 전송부터 로그인).
   * 소진 뒤에는 1턴 1크레딧. 로그인·새 상담·재방문으로 초기화하지 않는다.
   */
  const seohwaTurns = async (actorId: string, member: boolean) => {
    const [row] = await db.select({ used: actorSettings.seohwaTurns, credits: actorSettings.credits }).from(actorSettings).where(eq(actorSettings.actorId, actorId));
    const used = row?.used ?? 0;
    const free = Math.max(0, SEOHWA_TURNS - used);
    return { member, left: member ? free : used >= 1 ? 0 : free, free, credits: row?.credits ?? 0 };
  };
  v1.post('/seohwa/chat', async (c) => {
    const actorId = c.get('actorId');
    const body = await readBody(c, 60_000);
    if (body instanceof Response) return body;
    if (body.character !== 'seohwa') return fail(c, 400, '서화 상담만 받을 수 있어요.');
    const account = await accountOf(actorId);
    const before = await seohwaTurns(actorId, account.member);
    const list = Array.isArray(body.messages) ? (body.messages as { role?: unknown; content?: unknown }[]) : [];
    const lastUser = [...list].reverse().find((m) => m?.role === 'user');
    const confirm = body.confirm === true;
    // 위험 신호가 분명한 말은 한도·로그인과 무관하게 받는다 (안전 대화는 무료)
    if (!strongCrisis(typeof lastUser?.content === 'string' ? lastUser.content : '')) {
      if (!account.member && before.left <= 0) return turnBlocked(c, { reason: 'login', price: TURNS.price, credits: before.credits });
      if (before.free <= 0 && (!confirm || before.credits < TURNS.price)) return turnBlocked(c, { reason: 'pay', price: TURNS.price, credits: before.credits });
    }
    const headers = new Headers({ 'content-type': 'application/json' });
    for (const name of ['x-access-code', 'x-forwarded-for', 'x-real-ip']) {
      const value = c.req.header(name);
      if (value) headers.set(name, value);
    }
    const { confirm: _c, ...payload } = body;
    void _c;
    const response = await handleChat(new Request('http://internal/api/chat', { method: 'POST', headers, body: JSON.stringify(payload) }), { ...options.deps, env, now });
    if (!response.ok) return new Response(response.body, { status: response.status, headers: { 'content-type': 'application/json; charset=utf-8' } });
    const out = (await response.json()) as { reply?: string; silent?: boolean; safety?: unknown };
    // 정상 답변일 때만 1턴: 무료 5턴을 먼저 쓰고, 다 썼으면 확인한 1크레딧을 쓴다
    if (out.reply && !out.silent && !out.safety) {
      await db.transaction(async (tx) => {
        await tx.insert(actorSettings).values({ actorId }).onConflictDoNothing();
        const free = await tx.update(actorSettings).set({ seohwaTurns: sql`${actorSettings.seohwaTurns} + 1` }).where(and(eq(actorSettings.actorId, actorId), sql`${actorSettings.seohwaTurns} < ${SEOHWA_TURNS}`)).returning({ id: actorSettings.actorId });
        if (!free.length && confirm) await tx.update(actorSettings).set({ credits: sql`${actorSettings.credits} - ${TURNS.price}` }).where(and(eq(actorSettings.actorId, actorId), sql`${actorSettings.credits} >= ${TURNS.price}`));
      });
    }
    return c.json({ ...out, turns: await seohwaTurns(actorId, account.member) });
  });
  /** 로그인이 필요한 기능의 공통 응답. 화면은 이 코드를 받으면 로그인 안내 시트를 연다 */
  const loginRequired = (c: Ctx, message: string) => c.json({ error: message, code: 'login_required' }, 403);
  /** 유료 확인이 필요하다: 비용과 잔액을 먼저 보여 주고, 사용자가 확정(confirm)한 요청만 실행한다 */
  const paymentRequired = (c: Ctx, price: number, credits: number) => c.json({ error: credits < price ? '크레딧이 부족해요.' : '이용 조건을 확인해 주세요.', code: credits < price ? 'insufficient_credits' : 'payment_required', price, credits }, 402);
  /**
   * 무료 1회 또는 크레딧으로 한 번 쓴다. 결과가 정상 저장되는 트랜잭션 안에서 부른다 → 실패하면 함께 되돌아간다.
   * 돌려주는 값은 차감한 크레딧(무료면 0). 잔액이 모자라면 null.
   */
  const charge = async (tx: Parameters<Parameters<typeof db.transaction>[0]>[0], actorId: string, free: 'compatFreeUsed' | 'talismanFreeUsed', price: number): Promise<number | null> => {
    await tx.insert(actorSettings).values({ actorId }).onConflictDoNothing();
    const freed = await tx.update(actorSettings).set({ [free]: true }).where(and(eq(actorSettings.actorId, actorId), eq(actorSettings[free], false))).returning({ id: actorSettings.actorId });
    if (freed.length) return 0;
    const paid = await tx.update(actorSettings).set({ credits: sql`${actorSettings.credits} - ${price}` }).where(and(eq(actorSettings.actorId, actorId), sql`${actorSettings.credits} >= ${price}`)).returning({ id: actorSettings.actorId });
    return paid.length ? price : null;
  };
  const freeLeft = async (actorId: string, free: 'compatFreeUsed' | 'talismanFreeUsed') => {
    const [row] = await db.select().from(actorSettings).where(eq(actorSettings.actorId, actorId));
    return !(row?.[free] ?? false);
  };

  // ── 서화 기본 궁합 (노션 서화 1.5·4절): 결과 요청 시 로그인, 계정 최초 1회 무료, 이후 5크레딧. 정상 결과일 때만 쓴다
  v1.post('/seohwa/compat', async (c) => {
    const actorId = c.get('actorId');
    const body = await readBody(c, 30_000);
    if (body instanceof Response) return body;
    const account = await accountOf(actorId);
    if (!account.member) return loginRequired(c, LOGIN_LINES.compat);
    const free = await freeLeft(actorId, 'compatFreeUsed');
    // 유료라면 비용 확인 전에는 실행하지 않는다
    if (!free && (body.confirm !== true || account.credits < COMPAT_PRICE)) return paymentRequired(c, COMPAT_PRICE, account.credits);
    const headers = new Headers({ 'content-type': 'application/json' });
    for (const name of ['x-access-code', 'x-forwarded-for', 'x-real-ip']) {
      const value = c.req.header(name);
      if (value) headers.set(name, value);
    }
    const response = await handleChat(new Request('http://internal/api/chat', { method: 'POST', headers, body: JSON.stringify({ character: 'seohwa', birth: body.birth, partner: body.partner, messages: body.messages }) }), { ...options.deps, env, now });
    if (!response.ok) return new Response(response.body, { status: response.status, headers: { 'content-type': 'application/json; charset=utf-8' } });
    const out = (await response.json()) as { reply?: string; safety?: unknown; compat?: unknown };
    // 안전 안내로 답했거나 궁합 결과가 없으면 무료분·크레딧을 쓰지 않는다
    if (out.safety || !out.compat || !out.reply) return c.json({ ...out, charged: null, account });
    const charged = await db.transaction((tx) => charge(tx, actorId, 'compatFreeUsed', COMPAT_PRICE));
    if (charged === null) return paymentRequired(c, COMPAT_PRICE, (await accountOf(actorId)).credits);
    return c.json({ reply: out.reply, compat: out.compat, safety: null, charged, account: await accountOf(actorId) });
  });

  /* ───────────── 이해인 선생님 (노션 이해인 3·4·5절) ─────────────
   * 기본 검사·채점·결과 열람은 화면에서 무료로 한다. 여기는 자유 상담과 상담 편지다.
   * 자유 상담은 보낼 때 로그인을 확인하고, 계정 최초 3턴 뒤에는 확인한 1크레딧을 쓴다 (일반 상담 턴과 따로).
   * 한 장 설문의 응답·건너뛰기, 편지, 안전 대화는 세지 않는다. 대화는 화면이 가진 이력을 받아 쓴다.
   */
  const haeinLeft = async (actorId: string) => {
    const [row] = await db.select({ used: actorSettings.haeinTurns, credits: actorSettings.credits }).from(actorSettings).where(eq(actorSettings.actorId, actorId));
    return { left: Math.max(0, HAEIN_TURNS - (row?.used ?? 0)), credits: row?.credits ?? 0 };
  };
  v1.post('/haein/chat', async (c) => {
    const actorId = c.get('actorId');
    const body = await readBody(c, 40_000);
    if (body instanceof Response) return body;
    const account = await accountOf(actorId);
    if (!account.member) return loginRequired(c, HAEIN_LOGIN_LINE);
    const mode: HaeinMode = body.mode === 'survey_answer' || body.mode === 'survey_skip' || body.mode === 'letter' ? body.mode : 'chat';
    const history = (Array.isArray(body.messages) ? body.messages : [])
      .slice(-16)
      .flatMap((m: unknown) => {
        const o = m as { role?: unknown; content?: unknown };
        return (o?.role === 'user' || o?.role === 'assistant') && typeof o.content === 'string' && o.content.trim() ? [{ role: o.role, content: o.content.slice(0, MAX_CHARS) } as { role: 'user' | 'assistant'; content: string }] : [];
      });
    while (history.length && history[0].role !== 'user') history.shift();
    const turnsList: typeof history = [];
    for (const m of history) if (!turnsList.length || turnsList[turnsList.length - 1].role !== m.role) turnsList.push(m);
    // 편지는 마지막이 선생님의 답이어도 된다. 그 밖에는 사용자의 말로 끝나야 한다
    const lastUser = [...turnsList].reverse().find((m) => m.role === 'user')?.content ?? '';
    if (!lastUser || (mode !== 'letter' && turnsList[turnsList.length - 1].role !== 'user')) return fail(c, 400, '보낼 말을 적어 주세요.');
    const crisis = strongCrisis(lastUser);
    const billable = mode === 'chat';
    const before = await haeinLeft(actorId);
    const confirm = body.confirm === true;
    // 유료 성향 비교 결과의 설명 1회: 그 결과 바로 뒤의 질문에 한 번, 상담 턴보다 먼저 쓴다 (노션 이해인 4.2)
    let compare: typeof haeinCompares.$inferSelect | undefined;
    if (billable && isUuid(body.compareId)) {
      const [row] = await db.select().from(haeinCompares).where(and(eq(haeinCompares.id, body.compareId), eq(haeinCompares.actorId, actorId)));
      if (row && row.paid > 0 && !row.explainUsed) compare = row;
    }
    if (billable && !crisis && !compare && before.left <= 0 && (!confirm || before.credits < TURNS.price)) return turnBlocked(c, { reason: 'pay', price: TURNS.price, credits: before.credits });
    if (rateLimited(c.req.raw, 'haein-chat', 20)) return fail(c, 429, '대화가 너무 빨라요. 잠깐 쉬었다 해요.');
    const call = resolveCaller(env, options.deps?.callModel);
    if (call instanceof Response) return new Response(call.body, { status: call.status, headers: { 'content-type': 'application/json; charset=utf-8' } });
    const str = (v: unknown, max: number) => (typeof v === 'string' && v.trim() ? v.trim().slice(0, max) : null);
    const request = haeinRequest({ mode, userName: str(body.userName, 12), userType: str(body.userType, 8), selected: str(body.selected, 600), surveyShown: body.surveyShown === true });
    // 설명에 쓸 비교 결과의 글 (사용자가 방금 본 결과). 새 사실을 더하지 않고 그 내용을 풀어 설명하게 한다
    const compareNote = compare
      ? (() => {
          const x = openJson<{ items?: { id: string; difference: string; example: string }[]; closing?: string }>(keyring, compare.contentEnc, `haein_compares.content|${compare.id}`);
          return `\n\n<compare_result>\n${JSON.stringify({ items: x.items ?? [], closing: x.closing ?? '' })}\n</compare_result>\n(앱) 사용자가 방금 본 '두 사람의 성향 비교' 결과다. 이 결과에 대한 질문이면 위 내용 안에서 풀어 설명한다.`;
        })()
      : '';
    const tail = mode === 'letter' ? '(앱) 지금까지의 대화로 상담 편지를 써 주세요.' : turnsList[turnsList.length - 1].content;
    const prior = mode === 'letter' ? (turnsList[turnsList.length - 1].role === 'user' ? [...turnsList, { role: 'assistant' as const, content: '네.' }] : turnsList) : turnsList.slice(0, -1);
    const out = await callJson<HaeinOut>(call, { model: env.ANTHROPIC_MODEL_CHAT || modelFor(env, 'light'), system: HAEIN_SYSTEM, history: prior, user: `${request}${compareNote}\n\n${tail}`, schema: haeinSchema, maxTokens: mode === 'letter' ? 1500 : 900 }, `haein-${mode}`);
    if (out instanceof Response) return c.json({ error: '답을 받지 못했어요. 다시 보내 주세요.', code: 'chat_failed' }, 502);
    const clean = (v: unknown, max: number) => (typeof v === 'string' ? v.replace(/[#*`]/g, '').trim().slice(0, max) : '');
    const safe = out.data.category !== 'safety';
    const reply = mode === 'letter' ? clean(out.data.reply, 900) : clean(out.data.reply, 460).split(/\n+/).map((t) => t.trim()).filter(Boolean).join('\n');
    if (!reply) return c.json({ error: '답을 받지 못했어요. 다시 보내 주세요.', code: 'chat_failed' }, 502);
    if (!safe) {
      const t = out.data.safety_type;
      const cat: SafetyCategory | null = t === 'self_harm' ? 'crisis' : t === 'harm_others' ? 'harm_others' : t === 'violence' ? 'violence_victim' : null;
      return c.json({ category: 'safety', reply: withSafetyNote(reply, cat ? safetyNote(cat, 'polite', lastUser) : ''), myLine: '', sayLine: '', survey: [], ending: false, charged: null, turns: before, promptVersion: HAEIN_PROMPT_VERSION });
    }
    let charged: number | null = null;
    let counted: 'explain' | null = null;
    if (billable) {
      charged = await db.transaction(async (tx) => {
        await tx.insert(actorSettings).values({ actorId }).onConflictDoNothing();
        if (compare) {
          const used = await tx.update(haeinCompares).set({ explainUsed: true }).where(and(eq(haeinCompares.id, compare.id), eq(haeinCompares.explainUsed, false))).returning({ id: haeinCompares.id });
          if (used.length) {
            counted = 'explain';
            return 0;
          }
        }
        const free = await tx.update(actorSettings).set({ haeinTurns: sql`${actorSettings.haeinTurns} + 1` }).where(and(eq(actorSettings.actorId, actorId), sql`${actorSettings.haeinTurns} < ${HAEIN_TURNS}`)).returning({ id: actorSettings.actorId });
        if (free.length) return 0;
        if (!confirm) return null;
        const paid = await tx.update(actorSettings).set({ credits: sql`${actorSettings.credits} - ${TURNS.price}` }).where(and(eq(actorSettings.actorId, actorId), sql`${actorSettings.credits} >= ${TURNS.price}`)).returning({ id: actorSettings.actorId });
        return paid.length ? TURNS.price : null;
      });
    }
    const survey = mode === 'chat' && body.surveyShown !== true && Array.isArray(out.data.survey) ? out.data.survey.map((x) => clean(x, 24)).filter(Boolean).slice(0, 3) : [];
    return c.json({ category: 'normal', reply, // 비교 결과의 설명으로 답한 때에는 '내 마음·건넬 말'을 붙이지 않는다 (그 결과의 풀이이지 새 상담이 아니다)
      myLine: mode === 'letter' || counted === 'explain' ? '' : clean(out.data.my_line, 120),
      sayLine: mode === 'letter' || counted === 'explain' ? '' : clean(out.data.say_line, 120), survey, ending: mode === 'chat' && out.data.ending === true, charged, counted, turns: await haeinLeft(actorId), promptVersion: HAEIN_PROMPT_VERSION });
  });
  v1.get('/haein/turns', async (c) => c.json(await haeinLeft(c.get('actorId'))));

  // ── 이해인 선생님 · 두 사람의 성향 비교
  mountHaeinCompare({ v1, db, keyring, env, now, deps: options.deps, isUuid, readBody, accountOf, loginRequired, paymentRequired });
  // ── 서화 결혼운 상세 풀이 (단품·종합)
  mountMarriage({ v1, db, keyring, env, now, deps: options.deps, readBody, accountOf, loginRequired, paymentRequired });
  // ── 진실우 탐정 (견적·의뢰·리포트·후속 채팅)
  mountSilwoo({ v1, db, keyring, env, now, deps: options.deps, isUuid, readBody, accountOf, loginRequired, paymentRequired });
  // ── 아르카 타로 (회차·추첨·해석·차감)
  mountTarot({ v1, db, keyring, env, now, deps: options.deps, isUuid, readBody, accountOf, loginRequired, paymentRequired });

  // ── 디지털 부적 발급 (노션 서화 1.7.4~1.7.6): 로그인 계정 최초 1회 무료, 이후 신규 발급당 2크레딧. 같은 요청은 같은 결과를 돌려준다
  const talismanDto = (t: typeof talismans.$inferSelect) => ({ id: t.id, talismanId: t.talismanId, name: t.name, hanja: t.hanja, paid: t.paid, createdAt: t.createdAt.toISOString(), ...openJson<{ wish: string; meaning: string; action: string }>(keyring, t.contentEnc, `talismans.content|${t.id}`) });
  v1.get('/seohwa/talismans', async (c) => c.json({ items: (await db.select().from(talismans).where(eq(talismans.actorId, c.get('actorId'))).orderBy(desc(talismans.createdAt))).map(talismanDto) }));
  v1.post('/seohwa/talismans', async (c) => {
    const actorId = c.get('actorId');
    const body = await readBody(c, 2000);
    if (body instanceof Response) return body;
    const type = talismanOf(body.talismanId);
    const wish = typeof body.wish === 'string' ? body.wish.replace(/\s+/g, ' ').trim().slice(0, MAX_WISH) : '';
    if (!isUuid(body.requestId) || !type || !wish) return fail(c, 400, '부적과 소망을 확인해 주세요.');
    const account = await accountOf(actorId);
    if (!account.member) return loginRequired(c, LOGIN_LINES.talisman);
    const [dup] = await db.select().from(talismans).where(and(eq(talismans.actorId, actorId), eq(talismans.requestId, body.requestId)));
    if (dup) return c.json({ talisman: talismanDto(dup), account, replayed: true });
    const free = await freeLeft(actorId, 'talismanFreeUsed');
    if (!free && (body.confirm !== true || account.credits < TALISMAN_PRICE)) return paymentRequired(c, TALISMAN_PRICE, account.credits);
    // 발급 직전에 소망을 다시 살핀다. 상대를 통제하려는 소망이나 위험 신호가 있으면 발급하지 않고 차감도 없다
    const made = await talismanCreate({ talismanId: type.id, wish, concern: typeof body.concern === 'string' ? body.concern.slice(0, 80) : '' }, env, options.deps);
    if (made instanceof Response) return new Response(made.body, { status: made.status, headers: { 'content-type': 'application/json; charset=utf-8' } });
    if (!made.safe) return c.json({ error: '이 소망으로는 부적을 쓰기 어려워요. 상대의 마음을 바꾸는 것이 아니라 내 마음과 행동을 담는 소망으로 고쳐 주세요.', code: 'wish_rejected' }, 409);
    const id = crypto.randomUUID();
    const saved = await db.transaction(async (tx) => {
      const charged = await charge(tx, actorId, 'talismanFreeUsed', TALISMAN_PRICE);
      if (charged === null) return null;
      const [row] = await tx
        .insert(talismans)
        .values({ id, actorId, requestId: body.requestId as string, compatRef: isUuid(body.compatRef) ? body.compatRef : null, talismanId: type.id, name: type.name, hanja: type.hanja, contentEnc: sealJson(keyring, { wish, meaning: made.meaning, action: made.action }, `talismans.content|${id}`), paid: charged, createdAt: now() })
        .returning();
      return row;
    });
    if (!saved) return paymentRequired(c, TALISMAN_PRICE, (await accountOf(actorId)).credits);
    return c.json({ talisman: talismanDto(saved), account: await accountOf(actorId), replayed: false }, 201);
  });
  // 시험용 로그인: 지금 이용자를 회원으로 바꾼다. 처음 한 번만 시험용 크레딧을 준다. 토스 로그인이 붙으면 이 주소는 없앤다
  v1.post('/dev/login', async (c) => {
    if (!devLoginOn(env)) return fail(c, 404, '없는 주소예요.');
    const actorId = c.get('actorId');
    await db.update(actors).set({ kind: 'member' }).where(eq(actors.id, actorId));
    await db.insert(actorSettings).values({ actorId }).onConflictDoNothing();
    await db
      .update(actorSettings)
      .set({ devMember: true, credits: sql`${actorSettings.credits} + ${DEV_LOGIN_CREDITS}` })
      .where(and(eq(actorSettings.actorId, actorId), eq(actorSettings.devMember, false)));
    await turns.markMember(actorId);
    return c.json(await accountOf(actorId));
  });
  // 시험용 로그아웃: 비로그인 상태로 돌아간다 (잔액과 기록은 그대로 둔다)
  v1.post('/dev/logout', async (c) => {
    if (!devLoginOn(env)) return fail(c, 404, '없는 주소예요.');
    await db.update(actors).set({ kind: 'anon' }).where(eq(actors.id, c.get('actorId')));
    return c.json(await accountOf(c.get('actorId')));
  });

  // 특수기능 제안에 답한다: decline = 상담사와 계속(이 고민으로는 다시 제안하지 않는다), accept = 보낼 내용을 확인하고 보냈다. 턴을 쓰지 않는다
  v1.post('/rooms/:id/handoff', async (c) => {
    const room = await ownRoom(c.get('actorId'), c.req.param('id'));
    if (!room) return fail(c, 404, '없는 대화방이에요.');
    const body = await readBody(c, 200);
    if (body instanceof Response) return body;
    if (body.action !== 'decline' && body.action !== 'accept') return fail(c, 400, 'action 을 확인해 주세요.');
    const st = worryOf(room);
    if (!st.shown) return fail(c, 409, '열린 제안이 없어요.', 'no_offer');
    const next = body.action === 'decline' ? { ...st, declined: true } : { ...st, accepted: true };
    await db.update(rooms).set({ worry: next }).where(eq(rooms.id, room.id));
    return c.json({ target: handoffOf(room.character)?.target ?? null, ...next });
  });

  /* ───────────── 메시지 전송과 답변 ───────────── */

  const finish = (id: string, attempt: number, error: string) =>
    db.update(requests).set({ status: 'failed', error, finishedAt: now() }).where(and(eq(requests.id, id), eq(requests.status, 'accepted'), eq(requests.attempt, attempt)));

  /** 요청 ID 를 선점한다. 처리할 차례면 시도 번호, 이미 끝났으면 저장된 결과, 그 밖에는 오류 응답 */
  async function claim(c: Ctx, id: string, actorId: string, roomId: string): Promise<number | Response> {
    const t = now();
    const inserted = await db.insert(requests).values({ id, actorId, roomId, kind: 'chat', status: 'accepted', createdAt: t }).onConflictDoNothing().returning({ id: requests.id });
    if (inserted.length) return 1;
    const [prev] = await db.select().from(requests).where(eq(requests.id, id));
    if (!prev || prev.actorId !== actorId || prev.roomId !== roomId || prev.kind !== 'chat') return fail(c, 409, '다른 요청에 이미 쓰인 requestId 예요.', 'request_id_conflict');
    if (prev.status === 'succeeded') {
      const result = (prev.result ?? {}) as { silent?: boolean };
      const [now_] = await db.select().from(rooms).where(eq(rooms.id, roomId));
      return c.json({
        requestId: id,
        status: 'succeeded',
        replayed: true,
        silent: !!result.silent,
        messages: await messagesOf(id),
        memo: now_?.memoEnc ? openJson<ChatMemo>(keyring, now_.memoEnc, aad.memo(roomId)) : null,
        episodes: now_?.episodes ?? {},
      });
    }
    if (prev.status === 'accepted' && t.getTime() - prev.createdAt.getTime() < STALE_MS) return fail(c, 409, '아직 답을 만들고 있어요.', 'processing');
    // 실패했거나 너무 오래 끝나지 않은 요청: 같은 ID 로 다시 받는다 (동시에 두 번 들어와도 하나만 통과)
    const retried = await db
      .update(requests)
      .set({ status: 'accepted', attempt: prev.attempt + 1, createdAt: t, error: null, finishedAt: null })
      .where(and(eq(requests.id, id), eq(requests.status, prev.status), eq(requests.attempt, prev.attempt)))
      .returning({ attempt: requests.attempt });
    return retried.length ? retried[0].attempt : fail(c, 409, '아직 답을 만들고 있어요.', 'processing');
  }

  v1.post('/rooms/:id/messages', async (c) => {
    const actorId = c.get('actorId');
    const room = await ownRoom(actorId, c.req.param('id'));
    if (!room) return fail(c, 404, '없는 대화방이에요.');
    const body = await readBody(c);
    if (body instanceof Response) return body;
    const requestId = body.requestId;
    if (!isUuid(requestId)) return fail(c, 400, 'requestId(UUID)가 필요해요.');
    const content = typeof body.content === 'string' ? body.content.trim() : '';
    if (!content) return fail(c, 400, 'content 가 필요해요.');
    if (content.length > MAX_CHARS) return fail(c, 400, `메시지는 ${MAX_CHARS}자까지 보낼 수 있어요.`, 'too_long');
    if (room.kind === 'practice') return practiceTurn(c, actorId, room, requestId, content, body.confirm === true);
    // 이번 단계는 일반 상담 4명만. 서화·타로 등은 전용 처리가 필요해 다음 차례에 연결한다
    if (!isV2Id(room.character) || room.kind !== 'chat') return fail(c, 400, '이 대화방은 아직 서버 저장 방식으로 보낼 수 없어요.', 'unsupported_room');

    // 턴: 쓸 수 있는 혜택이 없으면 답을 만들기 전에 멈춘다 (비로그인은 로그인 안내, 회원은 1크레딧 확인). 위험 신호가 분명한 말은 막지 않는다
    const member = (await accountOf(actorId)).member;
    const confirm = body.confirm === true;
    if (!strongCrisis(content)) {
      const q = await turns.quote(actorId, room.character, member);
      if (!q.ok && (q.reason === 'login' || !confirm || q.credits < q.price)) return turnBlocked(c, q);
    }
    const attempt = await claim(c, requestId, actorId, room.id);
    if (typeof attempt !== 'number') return attempt;

    try {
      // 같은 방에서 다른 답을 만들고 있으면 순서가 꼬이므로 받지 않는다
      const since = new Date(now().getTime() - STALE_MS);
      const busy = await db
        .select({ id: requests.id })
        .from(requests)
        .where(and(eq(requests.roomId, room.id), eq(requests.status, 'accepted'), ne(requests.id, requestId), gt(requests.createdAt, since)))
        .limit(1);
      if (busy.length) {
        await finish(requestId, attempt, 'room_busy');
        return fail(c, 409, '앞에 보낸 말의 답을 아직 만들고 있어요.', 'room_busy');
      }

      const recent = (await db.select().from(messages).where(eq(messages.roomId, room.id)).orderBy(desc(messages.seq)).limit(MAX_TURNS)).reverse();
      const history = recent
        .filter((m) => m.sender === 'user' || m.sender === 'character')
        .map((m) => ({ id: m.id, role: m.sender === 'user' ? 'user' : 'assistant', content: open(keyring, m.contentEnc, aad.content(m.id)) }));
      // 연속 말풍선이 다 뜨기 전에 다음 말을 보냈으면, 화면에 보인 말풍선까지만 대화에 남긴다 (노션 IA 2026-11-27)
      let trimmed: { id: string; content: string } | null = null;
      const lastTurn = history[history.length - 1];
      const seen = Number.isInteger(body.seenParts) ? (body.seenParts as number) : 0;
      if (seen >= 1 && lastTurn?.role === 'assistant') {
        const parts = splitTalk(lastTurn.content);
        if (parts.length > 1 && seen < parts.length) {
          lastTurn.content = parts.slice(0, seen).join(`\n${TALK_SPLIT}\n`);
          trimmed = { id: lastTurn.id, content: lastTurn.content };
        }
      }
      const cards = await db
        .selectDistinct({ card: sql<string | null>`${messages.meta}->>'card'` })
        .from(messages)
        .where(and(eq(messages.roomId, room.id), eq(messages.sender, 'character')));
      const memo = room.memoEnc ? openJson<ChatMemo>(keyring, room.memoEnc, aad.memo(room.id)) : undefined;
      const first = room.nextSeq === 1;
      // 성별·나이·말투는 토스 로그인(3단계) 전까지 브라우저가 보낸 값을 쓴다. 저장하지 않는다
      const ctx = (body.context && typeof body.context === 'object' ? body.context : {}) as Record<string, unknown>;
      const payload = {
        hub: ctx.hub,
        userAge: ctx.userAge,
        speech: ctx.speech,
        profile: ctx.profile,
        character: room.character,
        messages: [...history.map(({ role, content: text }) => ({ role, content: text })), { role: 'user', content }],
        memo,
        shownCards: cards.map((r) => r.card).filter((card) => !!card && card !== 'none'),
        episodes: room.episodes,
        practiceAllowed: worryOf(room).practice !== 'declined',
        ...(first ? { topic: body.topic ?? (room.topicEnc ? open(keyring, room.topicEnc, aad.topic(room.id)) : undefined), episodeId: body.episodeId } : {}),
      };
      const headers = new Headers({ 'content-type': 'application/json' });
      for (const name of ['x-access-code', 'x-forwarded-for', 'x-real-ip']) {
        const value = c.req.header(name);
        if (value) headers.set(name, value);
      }
      const response = await handleChat(new Request('http://internal/api/chat', { method: 'POST', headers, body: JSON.stringify(payload) }), { ...options.deps, env });
      if (!response.ok) {
        await finish(requestId, attempt, `chat_${response.status}`);
        return new Response(response.body, { status: response.status, headers: { 'content-type': 'application/json; charset=utf-8' } });
      }
      const out = (await response.json()) as { reply?: string; silent?: boolean; card?: string; memo?: unknown; safety?: unknown; episodes?: unknown; worry?: { kind: WorryKind; fit: boolean; requested: boolean; practiceOffer?: boolean }; meta?: { model?: string | null; promptVersion?: string } };
      const reply = typeof out.reply === 'string' ? out.reply : '';
      const silent = !!out.silent || !reply;
      const card = CARDS.find((k) => k === out.card) ?? 'none';
      const topic = first && typeof body.topic === 'string' && body.topic.length <= 80 ? body.topic.trim() : '';
      const nextMemo = sanitizeMemo(out.memo ?? memo);
      const nextEpisodes = out.episodes && typeof out.episodes === 'object' ? out.episodes : room.episodes;
      // 같은 고민 횟수와 특수기능 제안 (노션 1.3.1). 답이 정상 저장될 때만 센다. 소개 말풍선은 화면의 고정 문구이고 턴을 쓰지 않는다
      const pair = handoffOf(room.character);
      const worry = out.worry && reply ? nextWorry(worryOf(room), { ...out.worry, first, ready: !!pair?.ready }) : null;
      // 대화 연습 제안(박소영·이성현): 칩을 누르지 않고 다음 말을 보냈으면 이 고민에서는 다시 권하지 않는다. 새 고민이면 nextWorry 가 지운다
      const practiceOffer = !!worry && !!out.worry?.practiceOffer && isPracticeCounselor(room.character);
      if (worry) {
        if (worry.state.practice === 'offered') worry.state = { ...worry.state, practice: 'declined' };
        if (practiceOffer) worry.state = { ...worry.state, practice: 'offered' };
      }

      const saved = await db.transaction(async (tx) => {
        const [locked] = await tx.select({ nextSeq: rooms.nextSeq }).from(rooms).where(eq(rooms.id, room.id)).for('update');
        if (!locked) return null; // 답을 만드는 사이 방이 지워졌다
        const t = now();
        const rows: (typeof messages.$inferInsert)[] = [];
        const userId = crypto.randomUUID();
        rows.push({ id: userId, roomId: room.id, seq: locked.nextSeq, sender: 'user', contentEnc: seal(keyring, content, aad.content(userId)), meta: silent ? { noReply: true } : {}, requestId, createdAt: t });
        if (!silent) {
          const replyId = crypto.randomUUID();
          const meta = { card, ...(out.safety ? { safety: out.safety } : {}), ...(worry?.offer && pair ? { handoff: pair.target } : {}), ...(worry?.closed && pair ? { handoffClosed: pair.targetName } : {}), ...(practiceOffer ? { practiceOffer: true } : {}), model: out.meta?.model ?? null, promptVersion: out.meta?.promptVersion ?? null };
          rows.push({ id: replyId, roomId: room.id, seq: locked.nextSeq + 1, sender: 'character', contentEnc: seal(keyring, reply, aad.content(replyId)), meta, requestId, createdAt: t });
        }
        if (trimmed) await tx.update(messages).set({ contentEnc: seal(keyring, trimmed.content, aad.content(trimmed.id)) }).where(and(eq(messages.id, trimmed.id), eq(messages.roomId, room.id)));
        const inserted = await tx.insert(messages).values(rows).returning();
        // 정상 답변이 저장될 때만 1턴을 쓴다 (여러 말풍선이어도 한 번). 답 없는 전송과 안전 대화는 쓰지 않는다
        if (!silent && !out.safety) await turns.spend(tx, actorId, room.character, member, confirm);
        await tx
          .update(rooms)
          .set({
            nextSeq: locked.nextSeq + rows.length,
            updatedAt: t,
            memoEnc: sealJson(keyring, nextMemo, aad.memo(room.id)),
            ...(worry ? { worry: worry.state } : {}),
            ...(out.episodes && typeof out.episodes === 'object' ? { episodes: out.episodes } : {}),
            ...(topic ? { topicEnc: seal(keyring, topic, aad.topic(room.id)) } : {}),
          })
          .where(eq(rooms.id, room.id));
        const done = await tx
          .update(requests)
          .set({ status: 'succeeded', finishedAt: t, result: { messageIds: rows.map((r) => r.id), silent } })
          .where(and(eq(requests.id, requestId), eq(requests.status, 'accepted'), eq(requests.attempt, attempt)))
          .returning({ id: requests.id });
        // 너무 오래 걸려 같은 ID 로 다시 받은 시도가 있으면 저장하지 않는다 → 같은 말이 두 번 쌓이지 않는다
        if (!done.length) throw new Superseded();
        return inserted.sort((a, b) => a.seq - b.seq);
      });
      if (!saved) {
        await finish(requestId, attempt, 'room_deleted');
        return fail(c, 404, '없는 대화방이에요.');
      }
      // 상담 기억: 켜진 뒤에 시작한 상담에서, 평소 답변일 때만 최신 요약으로 바꿔 둔다. 실패해도 상담은 그대로다
      if (!out.safety) await remember(actorId, room.id, room.character, nextMemo, true).catch(() => {});
      return c.json({ requestId, status: 'succeeded', replayed: false, silent, messages: saved.map(messageDto), memo: nextMemo, episodes: nextEpisodes, turns: await turns.summary(actorId, room.character, member) });
    } catch (error) {
      if (error instanceof Superseded) return fail(c, 409, '요청이 너무 오래 걸려 취소됐어요. 다시 보내 주세요.', 'superseded');
      await finish(requestId, attempt, 'exception').catch(() => {});
      throw error;
    }
  });

  // 연결이 끊겼을 때 처리 결과를 다시 묻는다
  // ── 서화 오방기 (노션 서화 1.2.1): 이용자·한국 날짜당 한 건. 색은 확정할 때 서버가 정한다
  const todayDraw = async (actorId: string) => {
    const [row] = await db.select().from(obangDraws).where(and(eq(obangDraws.actorId, actorId), eq(obangDraws.kstDate, kstDate(now()))));
    return row ? { color: row.color as (typeof OBANG_COLORS)[number], slot: row.slot, date: row.kstDate } : null;
  };
  /** 방(entryId)별 배정값 0~99. 같은 방은 새로고침·재접속에도 같은 값이다. 0~29 면 오방기 제안 */
  const assigned = (actorId: string, entryId: string) => createHash('sha256').update(`obang|${actorId}|${entryId}`).digest().readUInt32BE(0) % 100;

  // ── 상담 기억 (노션 최종기획안 1.9·1.9.1·1.9.2)
  const memAad = (id: string) => `memories.summary|${id}`;
  const memoryOnSince = async (actorId: string): Promise<Date | null> => {
    const [row] = await db.select().from(actorSettings).where(eq(actorSettings.actorId, actorId));
    return row?.memoryOn ? (row.memoryChangedAt ?? new Date(0)) : null;
  };
  /**
   * 기억을 만든다(방마다 최신 한 건). 켜져 있을 때만, 고민이 있을 때만.
   * serverRoom: 서버에 저장된 방이면 켠 시각 이전에 보낸 말이 있는 방은 만들지 않는다 (동의 전 대화를 소급하지 않는다).
   */
  async function remember(actorId: string, roomRef: string, character: string, memo: { situation?: unknown; concern?: unknown }, serverRoom: boolean): Promise<boolean> {
    const since = await memoryOnSince(actorId);
    const made = memorySummaryOf(memo);
    if (!since || !made) return false;
    if (serverRoom) {
      const [early] = await db.select({ id: messages.id }).from(messages).where(and(eq(messages.roomId, roomRef), eq(messages.sender, 'user'), sql`${messages.createdAt} < ${since}`)).limit(1);
      if (early) return false;
    }
    const id = randomUUID();
    const t = now();
    const [row] = await db
      .insert(memories)
      .values({ id, actorId, roomRef, character, topic: made.topic, summaryEnc: seal(keyring, made.summary, memAad(id)), lastAt: t, createdAt: t })
      .onConflictDoNothing()
      .returning({ id: memories.id });
    if (!row) {
      const [old] = await db.select().from(memories).where(and(eq(memories.actorId, actorId), eq(memories.roomRef, roomRef)));
      if (old) await db.update(memories).set({ topic: made.topic, summaryEnc: seal(keyring, made.summary, memAad(old.id)), lastAt: t }).where(eq(memories.id, old.id));
    }
    return true;
  }
  const memoryList = async (actorId: string): Promise<MemoryItem[]> =>
    (await db.select().from(memories).where(eq(memories.actorId, actorId)).orderBy(desc(memories.lastAt))).map((m) => ({
      id: m.id,
      character: m.character,
      topic: MEMORY_TOPICS.find((k) => k === m.topic) ?? null,
      summary: open(keyring, m.summaryEnc, memAad(m.id)),
      lastAt: m.lastAt.toISOString(),
    }));
  // 꺼져 있으면 저장된 것이 없다(끌 때 지운다). 그래도 꺼진 동안에는 조회하지 않는다
  v1.get('/memories', async (c) => c.json({ items: (await memoryOnSince(c.get('actorId'))) ? await memoryList(c.get('actorId')) : [] }));
  // 서버에 대화를 저장하지 않는 방(서화 등)은 화면이 그 방의 상담 메모로 기억을 갱신한다. 켜진 뒤 시작한 방인지는 화면이 확인해 보낸다
  v1.put('/memories/room/:ref', async (c) => {
    const ref = c.req.param('ref');
    const body = await readBody(c, 1000);
    if (body instanceof Response) return body;
    if (!isUuid(ref) || typeof body.character !== 'string' || !/^[a-z][a-z-]{1,23}$/.test(body.character)) return fail(c, 400, '요청을 확인해 주세요.');
    return c.json({ saved: await remember(c.get('actorId'), ref, body.character, body, false) });
  });
  v1.delete('/memories/room/:ref', async (c) => {
    const ref = c.req.param('ref');
    if (isUuid(ref)) await db.delete(memories).where(and(eq(memories.actorId, c.get('actorId')), eq(memories.roomRef, ref)));
    return c.body(null, 204);
  });
  // 저장한 요약 수정·삭제 (마이 → 상담 기억)
  v1.put('/memories/:id', async (c) => {
    const id = c.req.param('id');
    const body = await readBody(c, 1000);
    if (body instanceof Response) return body;
    const summary = typeof body.summary === 'string' ? body.summary.replace(/\s+/g, ' ').trim().slice(0, MAX_MEMORY_SUMMARY) : '';
    if (!isUuid(id) || !summary) return fail(c, 400, '요약을 입력해 주세요.');
    const done = await db
      .update(memories)
      .set({ summaryEnc: seal(keyring, summary, memAad(id)), topic: memoryTopicOf(summary) })
      .where(and(eq(memories.id, id), eq(memories.actorId, c.get('actorId'))))
      .returning({ id: memories.id });
    if (!done.length) return fail(c, 404, '없는 기억이에요.');
    return c.json({ items: await memoryList(c.get('actorId')) });
  });
  v1.delete('/memories/:id', async (c) => {
    const id = c.req.param('id');
    const done = isUuid(id) ? await db.delete(memories).where(and(eq(memories.id, id), eq(memories.actorId, c.get('actorId')))).returning({ id: memories.id }) : [];
    if (!done.length) return fail(c, 404, '없는 기억이에요.');
    return c.body(null, 204);
  });

  // ── 설정: 상담 기억(노션 최종기획안 1.9.1)과 캐릭터별 선톡 받기(1.9.3)
  const settingsOf = async (actorId: string) => {
    const [row] = await db.select().from(actorSettings).where(eq(actorSettings.actorId, actorId));
    const prefs = await db.select().from(characterPrefs).where(eq(characterPrefs.actorId, actorId));
    return {
      memory: { shown: !!row?.memorySheetShownAt, on: row?.memoryOn ?? false },
      // 저장된 적이 없는 캐릭터는 켜짐이다 (설정 이력이 없으면 켜짐으로 표시)
      proactive: Object.fromEntries(prefs.map((p) => [p.character, p.proactive])),
    };
  };
  v1.get('/settings', async (c) => c.json(await settingsOf(c.get('actorId'))));

  // 상담 기억 시트의 최초 노출을 선점한다. 동시에 여러 번 보내도 first 는 한 번만 true 다
  v1.post('/settings/memory-sheet', async (c) => {
    const actorId = c.get('actorId');
    await db.insert(actorSettings).values({ actorId }).onConflictDoNothing();
    const claimed = await db
      .update(actorSettings)
      .set({ memorySheetShownAt: now() })
      .where(and(eq(actorSettings.actorId, actorId), sql`${actorSettings.memorySheetShownAt} is null`))
      .returning({ id: actorSettings.actorId });
    return c.json({ first: claimed.length === 1 });
  });

  // 상담 기억 켜기·끄기. 마이에서 먼저 고른 사람은 시트를 건너뛰므로 노출도 함께 기록한다
  v1.put('/settings/memory', async (c) => {
    const actorId = c.get('actorId');
    const body = await readBody(c, 200);
    if (body instanceof Response) return body;
    if (typeof body.on !== 'boolean') return fail(c, 400, 'on 값이 필요해요.');
    const t = now();
    await db
      .insert(actorSettings)
      .values({ actorId, memoryOn: body.on, memoryChangedAt: t, memorySheetShownAt: t })
      .onConflictDoUpdate({ target: actorSettings.actorId, set: { memoryOn: body.on, memoryChangedAt: t, memorySheetShownAt: sql`coalesce(${actorSettings.memorySheetShownAt}, ${t})` } });
    // 끄면(동의 철회) 저장된 공통 기억을 지체 없이 파기한다. 다시 켜도 복구되지 않는다
    if (!body.on) await db.delete(memories).where(eq(memories.actorId, actorId));
    return c.json((await settingsOf(actorId)).memory);
  });

  v1.put('/characters/:id/proactive', async (c) => {
    const actorId = c.get('actorId');
    const character = c.req.param('id');
    if (!/^[a-z][a-z-]{1,23}$/.test(character)) return fail(c, 400, '캐릭터를 확인해 주세요.');
    const body = await readBody(c, 200);
    if (body instanceof Response) return body;
    if (typeof body.on !== 'boolean') return fail(c, 400, 'on 값이 필요해요.');
    await db
      .insert(characterPrefs)
      .values({ actorId, character, proactive: body.on })
      .onConflictDoUpdate({ target: [characterPrefs.actorId, characterPrefs.character], set: { proactive: body.on } });
    return c.json({ character, on: body.on });
  });

  // 서화 첫마디와 달 인사 — 서버가 당일 위상과 본인 일지로 문구를 고른다. 실패하면 화면이 첫마디만 쓴다
  v1.get('/seohwa/opening', async (c) => {
    const branch = c.req.query('branch');
    const visit = c.req.query('visit') === 'return' ? 'return' : 'first';
    const base = seohwaOpening(now().getTime(), visit, isBranch(branch) ? branch : null);
    // 고민 질문: 상담 기억이 켜져 있고, 다른 방에서 만든 가장 최근 기억의 주제가 있을 때만 그 주제로 묻는다 (첫 방문·재방문 모두).
    // '새로운 고민 이야기하기'로 연 방(fresh)·꺼짐·미선택·기억 없음·모르는 주제면 화면의 기본 질문을 쓴다 (노션 서화 6.3 의 5번)
    const room = c.req.query('room');
    let question: string | null = null;
    let topic: string | null = null;
    if (c.req.query('fresh') !== '1' && (await memoryOnSince(c.get('actorId')))) {
      const [row] = await db.select().from(memories).where(and(eq(memories.actorId, c.get('actorId')), isUuid(room) ? ne(memories.roomRef, room) : sql`true`)).orderBy(desc(memories.lastAt)).limit(1);
      question = concernQuestion(row?.topic ?? null);
      // 오방기의 맞춤 질문에 쓴다 (노션 서화 1.2.1 「고민이 이미 확인된 경우」). 질문을 고를 수 있는 주제만 넘긴다
      topic = question ? (row?.topic ?? null) : null;
    }
    return c.json({ ...base, question, topic });
  });

  v1.get('/seohwa/obang', async (c) => {
    const actorId = c.get('actorId');
    const entry = c.req.query('entry');
    const today = await todayDraw(actorId);
    const body: ObangStatus = { today, offer: !today && isUuid(entry) && assigned(actorId, entry) < 30 };
    return c.json(body);
  });

  v1.post('/seohwa/obang', async (c) => {
    const actorId = c.get('actorId');
    const body = await readBody(c, 200);
    if (body instanceof Response) return body;
    const slot = body.slot;
    if (typeof slot !== 'number' || !Number.isInteger(slot) || slot < 0 || slot > 4) return fail(c, 400, '깃대를 다시 골라 주세요.');
    // 다섯 색은 가려져 있고 한 번씩 놓인다 → 어느 자리를 고르든 색마다 20%. 그래서 확정하는 순간에 고르게 뽑는다.
    // 같은 날 두 번째 요청(연속 탭, 다른 방 동시 요청)은 저장하지 않고 처음 결과를 돌려준다
    const color = OBANG_COLORS[randomInt(OBANG_COLORS.length)];
    const inserted = await db
      .insert(obangDraws)
      .values({ actorId, kstDate: kstDate(now()), color, slot, createdAt: now() })
      .onConflictDoNothing()
      .returning();
    const result = inserted[0] ? { color, slot, date: inserted[0].kstDate } : await todayDraw(actorId);
    if (!result) return c.json({ error: '결과를 저장하지 못했어요. 다시 시도해 주세요.' }, 500);
    return c.json({ result, existing: inserted.length === 0 });
  });

  // ── 서화 오늘의 연애운·연애 성향 기본 분석 (노션 서화 1.5·4절): 같은 조건의 결과가 있으면 다시 보여 주고, 없을 때만 새로 만든다.
  // 상담 턴과 따로 센다. 결과를 저장하지 못했거나 안전 안내로 답한 경우에는 횟수를 쓰지 않는다
  v1.post('/seohwa/reading', async (c) => {
    const actorId = c.get('actorId');
    const body = await readBody(c, 4000);
    if (body instanceof Response) return body;
    const kind = READING_KINDS.find((k) => k === body.kind) as ReadingKind | undefined;
    if (!kind) return fail(c, 400, '풀이 종류를 확인해 주세요.');
    const period = kind === 'daily' ? kstDate(now()) : 'first';
    const key = `seohwa_readings|${actorId}|${kind}|${period}`;
    type Saved = { reply: string; evidence?: unknown[] };
    const find = async () => {
      const [row] = await db.select().from(seohwaReadings).where(and(eq(seohwaReadings.actorId, actorId), eq(seohwaReadings.kind, kind), eq(seohwaReadings.period, period)));
      return row ? { sig: row.conditionSig, saved: openJson<Saved>(keyring, row.contentEnc, key) } : null;
    };
    // 같은 조건 = 같은 원국. 출생 정보의 해시로 비교한다 (원문은 남기지 않는다)
    let sig: string;
    try {
      sig = createHash('sha256').update(`reading|${JSON.stringify(parseBirth(body.birth))}`).digest('hex').slice(0, 32);
    } catch (e) {
      if (e instanceof BadRequest) return fail(c, 400, e.message);
      throw e;
    }
    const had = await find();
    if (had && (had.sig === sig || had.sig === '')) return c.json({ kind, ...had.saved, reused: true });
    // 무료분을 이미 썼고 원국이 바뀌었다 → 이전 결과를 대신 보여 주지 않고 이용 조건을 먼저 확인한다 (4절 「재열람과 추가 요청」)
    if (had) return c.json({ kind, blocked: 'free_used', reused: false });

    // 사용자가 고쳐 보낸 문장이 같은 풀이를 뜻하면 그 문장으로, 아니면 기본 문장으로 요청한다
    const text = typeof body.text === 'string' && body.text.length <= MAX_CHARS && readingKindOf(body.text) === kind ? body.text : READING_ASK[kind];
    const headers = new Headers({ 'content-type': 'application/json' });
    for (const name of ['x-access-code', 'x-forwarded-for', 'x-real-ip']) {
      const value = c.req.header(name);
      if (value) headers.set(name, value);
    }
    const response = await handleChat(new Request('http://internal/api/chat', { method: 'POST', headers, body: JSON.stringify({ character: 'seohwa', birth: body.birth, messages: [{ role: 'user', content: text }] }) }), { ...options.deps, env, now });
    if (!response.ok) return new Response(response.body, { status: response.status, headers: { 'content-type': 'application/json; charset=utf-8' } });
    const out = (await response.json()) as { reply?: string; safety?: unknown; evidence?: unknown[] };
    const reply = typeof out.reply === 'string' ? out.reply.trim() : '';
    if (!reply) return c.json({ error: '풀이를 받지 못했어요. 다시 시도해 주세요.' }, 502);
    const result: Saved = { reply, ...(Array.isArray(out.evidence) && out.evidence.length ? { evidence: out.evidence } : {}) };
    if (out.safety) return c.json({ kind, ...result, reused: false }); // 안전 안내는 결과로 저장하지 않는다
    const inserted = await db
      .insert(seohwaReadings)
      .values({ actorId, kind, period, conditionSig: sig, contentEnc: sealJson(keyring, result, key), createdAt: now() })
      .onConflictDoNothing()
      .returning({ kind: seohwaReadings.kind });
    // 거의 동시에 두 번 요청했으면 먼저 저장된 결과가 그날의 결과다
    if (!inserted.length) return c.json({ kind, ...((await find())?.saved ?? result), reused: true });
    return c.json({ kind, ...result, reused: false });
  });

  v1.get('/requests/:id', async (c) => {
    const id = c.req.param('id');
    const [request] = isUuid(id) ? await db.select().from(requests).where(and(eq(requests.id, id), eq(requests.actorId, c.get('actorId')))) : [];
    if (!request) return fail(c, 404, '없는 요청이에요.');
    const stale = request.status === 'accepted' && now().getTime() - request.createdAt.getTime() >= STALE_MS;
    const status = stale ? 'failed' : request.status;
    return c.json({
      requestId: request.id,
      status,
      roomId: request.roomId,
      ...(status === 'failed' ? { error: stale ? 'timeout' : request.error } : {}),
      ...(status === 'succeeded' ? { silent: !!(request.result as { silent?: boolean } | null)?.silent, messages: await messagesOf(request.id) } : {}),
    });
  });

  return v1;
}

class Superseded extends Error {}
