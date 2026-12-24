/**
 * /v1/tarot — 아르카 타로 (노션 최종기획안 아르카 1·3·5절, 7.6~7.8).
 *  - 로그인 전에는 질문 접수·회차 생성·추첨·공개·해석을 받지 않는다 (질문은 화면의 초안으로만 남는다).
 *  - 회차는 로그인과 이용 조건 확인 뒤에 만든다. 서버가 78장 중 중복 없이 추첨해 저장하고, 다시 열거나 다시 읽어도 같은 배열이다.
 *  - 무료분·크레딧은 해석이 검사를 통과해 저장되는 트랜잭션에서 한 번만 확정한다. 보완 요청·범위 밖·안전 안내·실패는 쓰지 않는다.
 */
import { and, desc, eq, gt, isNotNull, isNull, sql } from 'drizzle-orm';
import type { Context, Hono } from 'hono';
import { randomInt } from 'node:crypto';
import { safetyNote, strongCrisis, withSafetyNote, type Category } from '../../src/lib/ai/chat.js';
import { LOGIN_LINES, TAROT_FOLLOW_FREE, TAROT_FOLLOW_PRICE, TAROT_PRICE } from '../../src/data/pricing.js';
import { ARCA_DAILY_TOPIC, compactParts } from '../../src/data/tarot/lines.js';
import { TAROT_DECK_SIZE, TAROT_SPEC, isTarotProduct, type TarotCardRef, type TarotProduct } from '../../src/data/tarot/cards.js';
import { kstDate } from '../../src/lib/seohwa/obang.js';
import { normalizeQuestion } from '../../src/lib/tarot-normalize.js';
import { ARCA_ACTIONS, ARCA_BIRTHDAY_DEEP_LINE, ARCA_BIRTHDAY_LINE, ARCA_INTENTS, arcaFollowMessage, arcaFollowSchema, zodiacOf, type ArcaAction, type ArcaFollowOut, type ArcaIntent, arcaSystemOf, arcaUserMessageNext } from '../arca/prompt.js';
import { ARCA_PROMPT_VERSION, ARCA_SAFETY_LINE, ARCA_STATUSES, ARCA_SYSTEM, arcaSchema, arcaUserMessage, bubblesOf, cardsOf, checkReading, readingBubbles, revealLines, type ArcaOut, type ArcaStatus } from '../arca/prompt.js';
import { openJson, sealJson, type Keyring } from '../crypto.js';
import type { Db } from '../db/client.js';
import { actorSettings, tarotRounds, tarotTurns } from '../db/schema.js';
import { parseBirth } from '../birth.js';
import { calculateSaju } from '../../src/lib/saju.js';
import { callJson, modelFor, rateLimited, resolveCaller, type Env, type HandlerDeps } from '../llm.js';

type Ctx = Context<{ Variables: { actorId: string } }>;
type Account = { member: boolean; dev: boolean; credits: number; devLogin: boolean };
export interface TarotMount {
  v1: Hono<{ Variables: { actorId: string } }>;
  db: Db;
  keyring: Keyring;
  env: Env;
  now: () => Date;
  deps?: HandlerDeps;
  isUuid: (v: unknown) => v is string;
  readBody: (c: Ctx, maxBytes?: number) => Promise<Record<string, unknown> | Response>;
  accountOf: (actorId: string) => Promise<Account>;
  loginRequired: (c: Ctx, message: string) => Response;
  paymentRequired: (c: Ctx, price: number, credits: number) => Response;
}

type Round = typeof tarotRounds.$inferSelect;
type Benefit = 'daily_free' | 'first_free' | 'credits';
const MAX_PARTS = 3;
/** 확정하지 않은 회차를 이어 쓰는 시간. 공개한 카드를 버리고 새로 뽑는 것을 막는다 */
const REUSE_MS = 24 * 3600_000;
class NeedPay extends Error {}

export function mountTarot(x: TarotMount): void {
  const { v1, db, keyring, env, now, isUuid } = x;
  const aadQ = (id: string) => `tarot_rounds.question|${id}`;
  const aadR = (id: string) => `tarot_rounds.reading|${id}`;
  const partsOf = (r: Round): string[] => (r.questionEnc ? openJson<string[]>(keyring, r.questionEnc, aadQ(r.id)) : []);
  const readingOf = (r: Round): string | null => (r.readingEnc ? openJson<{ reply: string }>(keyring, r.readingEnc, aadR(r.id)).reply : null);
  /** 다음 한국 자정 (오늘의 연애운이 다시 열리는 시각) */
  const nextMidnight = () => new Date(Date.parse(`${kstDate(now())}T00:00:00+09:00`) + 24 * 3600_000).toISOString();

  const dto = (r: Round) => {
    const spec = TAROT_SPEC[r.product as TarotProduct];
    const all = cardsOf(r.cards, r.product as TarotProduct);
    const kept = r.product === 'extend' ? 1 : 0;
    return {
      id: r.id,
      product: r.product,
      originId: r.originId,
      pick: spec.pick,
      of: spec.of,
      count: spec.cards,
      /** 확장: 이미 가진 첫 카드 수 */
      kept,
      revealed: !!r.revealedAt,
      // 공개 전에는 새로 뽑은 카드를 내려보내지 않는다 (확장의 첫 카드는 이미 본 카드다)
      cards: r.revealedAt ? all : all.slice(0, kept),
      lines: r.revealedAt ? revealLines(r.product === 'extend' ? all.slice(kept) : all) : [],
      question: partsOf(r),
      lastStatus: r.lastStatus,
      reading: readingOf(r),
      benefit: r.benefit,
      price: r.price,
      charged: r.paid,
      done: !!r.confirmedAt,
      createdAt: r.createdAt.toISOString(),
    };
  };
  const own = async (actorId: string, id: string | undefined): Promise<Round | undefined> => {
    if (!isUuid(id)) return undefined;
    const [row] = await db.select().from(tarotRounds).where(and(eq(tarotRounds.id, id), eq(tarotRounds.actorId, actorId)));
    return row;
  };
  const settingsOf = async (actorId: string) => (await db.select().from(actorSettings).where(eq(actorSettings.actorId, actorId)))[0];
  const dailyDone = async (actorId: string) =>
    (await db.select({ id: tarotRounds.id }).from(tarotRounds).where(and(eq(tarotRounds.actorId, actorId), eq(tarotRounds.product, 'daily'), eq(tarotRounds.kstDate, kstDate(now())), isNotNull(tarotRounds.confirmedAt))).limit(1)).length > 0;
  /** 지금 이 상품을 쓰면 적용되는 혜택과 금액. 오늘의 연애운을 이미 봤으면 null */
  const quote = async (actorId: string, product: TarotProduct): Promise<{ benefit: Benefit; price: number } | null> => {
    if (product === 'daily') return (await dailyDone(actorId)) ? null : { benefit: 'daily_free', price: 0 };
    if (product === 'question' && !(await settingsOf(actorId))?.tarotFreeUsed) return { benefit: 'first_free', price: 0 };
    return { benefit: 'credits', price: TAROT_PRICE[product] };
  };
  const dailyUsed = (c: Ctx) => c.json({ error: '오늘의 연애운은 이미 봤어요. 한국시간 자정에 다시 열려요.', code: 'daily_used', nextAt: nextMidnight() }, 409);
  const fail = (c: Ctx, status: 400 | 404 | 409 | 429, error: string, code?: string) => c.json(code ? { error, code } : { error }, status);
  const questionOf = (v: unknown): string => (typeof v === 'string' ? normalizeQuestion(v).text : '');
  const draw = (count: number, keep: TarotCardRef[] = []): TarotCardRef[] => {
    const out = [...keep];
    while (out.length < count) {
      const id = randomInt(TAROT_DECK_SIZE);
      if (!out.some((c) => c.id === id)) out.push({ id, reversed: randomInt(100) < 35 });
    }
    return out;
  };

  /** 지금 무엇을 무료로 볼 수 있는지 (상품 선택 화면용). 금액은 안내용이고, 회차를 만들 때 서버가 다시 정한다 */
  v1.get('/tarot/state', async (c) => {
    const actorId = c.get('actorId');
    const s = await settingsOf(actorId);
    return c.json({
      daily: { used: await dailyDone(actorId), nextAt: nextMidnight() },
      firstFree: !s?.tarotFreeUsed,
      follow: { freeLeft: Math.max(0, TAROT_FOLLOW_FREE - (s?.tarotFollowTurns ?? 0)) },
      prices: TAROT_PRICE,
    });
  });

  /**
   * 품질 비교 도구 (시험 서버 전용): 정해 준 카드와 고민으로 리딩만 만든다. 회차를 만들지 않고 저장·차감도 하지 않는다.
   * variant 가 'next' 면 후보 구성으로 읽는다.
   */
  v1.post('/dev/arca-reading', async (c) => {
    if (!(env.DEV_LOGIN === '1' && !!env.INTERPRET_ACCESS_CODE)) return fail(c, 404, '없는 주소예요.');
    const body = (await c.req.json().catch(() => ({}))) as Record<string, unknown>;
    const product = body.product as TarotProduct;
    if (!TAROT_SPEC[product]) return fail(c, 400, 'product 가 맞지 않아요.');
    const refs = (Array.isArray(body.cards) ? body.cards : []).map((x) => x as { id?: unknown; reversed?: unknown }).filter((x) => Number.isInteger(x.id) && (x.id as number) >= 0 && (x.id as number) < TAROT_DECK_SIZE).map((x) => ({ id: x.id as number, reversed: x.reversed === true }));
    if (refs.length !== TAROT_SPEC[product].cards) return fail(c, 400, `카드는 ${TAROT_SPEC[product].cards}장이어야 해요.`);
    const parts = (Array.isArray(body.parts) ? body.parts : []).filter((p): p is string => typeof p === 'string').map((p) => normalizeQuestion(p).text).filter(Boolean).slice(0, 3);
    if (rateLimited(c.req.raw, 'tarot-read', 20)) return fail(c, 429, '대화가 너무 빨라요. 잠깐 쉬었다 해요.');
    const call = resolveCaller(env, x.deps?.callModel);
    if (call instanceof Response) return call;
    const model = env.ANTHROPIC_MODEL_CHAT || modelFor(env, 'light');
    const variant = body.variant === 'next' ? ('next' as const) : null;
    const cards = cardsOf(refs, product);
    const max = TAROT_SPEC[product].replyMax;
    const out = await callJson<ArcaOut>(call, { model, system: arcaSystemOf(variant), user: variant ? arcaUserMessageNext({ product, cards, parts, zodiac: typeof body.zodiac === 'string' ? body.zodiac : null }) : arcaUserMessage({ stage: 'reading', product, cards, parts }), schema: arcaSchema, maxTokens: 600 + max * 3 }, 'arca-quality');
    if (out instanceof Response) return out;
    const bubbles = readingBubbles(out.data, max);
    return c.json({ status: statusOf(out.data.status), cards: cards.map((k) => ({ name: k.name, orientation: k.orientation, position: k.position })), bubbles, check: checkReading(out.data, cards, bubbles.join('\n')), variant: variant ?? 'current', model });
  });

  /** 모델 호출 한 번. 형식이 틀리면 Response (502) */
  const ask = async (stage: 'check' | 'reading', input: Omit<Parameters<typeof arcaUserMessage>[0], 'stage'>, maxTokens: number) => {
    const call = resolveCaller(env, x.deps?.callModel);
    if (call instanceof Response) return call;
    const model = env.ANTHROPIC_MODEL_CHAT || modelFor(env, 'light');
    return callJson<ArcaOut>(call, { model, system: ARCA_SYSTEM, user: arcaUserMessage({ stage, ...input }), schema: arcaSchema, maxTokens }, `arca-${stage}`);
  };
  const noteOf = (t: string | undefined, text: string): string => {
    const cat: Category | null = t === 'self_harm' ? 'crisis' : t === 'harm_others' ? 'harm_others' : t === 'violence' ? 'violence_victim' : null;
    return cat ? safetyNote(cat, 'polite', text) : '';
  };
  const statusOf = (v: unknown): ArcaStatus => (ARCA_STATUSES.includes(v as ArcaStatus) ? (v as ArcaStatus) : 'need_question');
  const passThrough = (r: Response) => new Response(r.body, { status: r.status, headers: { 'content-type': 'application/json; charset=utf-8' } });

  // 카드를 고르기 전에 보낸 질문을 확인한다 (1절 흐름도의 「질문 확인」): 읽을 수 있는 연애 고민이면 상품 선택으로 넘어간다. 차감 없음
  v1.post('/tarot/check', async (c) => {
    const actorId = c.get('actorId');
    const body = await x.readBody(c, 6000);
    if (body instanceof Response) return body;
    if (!(await x.accountOf(actorId)).member) return x.loginRequired(c, LOGIN_LINES.tarot);
    const parts = (Array.isArray(body.parts) ? body.parts : []).map(questionOf).filter(Boolean).slice(-MAX_PARTS);
    if (!parts.length) return fail(c, 400, '질문을 적어 주세요.');
    const text = parts.join('\n');
    if (strongCrisis(text)) return c.json({ status: 'safety', reply: withSafetyNote(ARCA_SAFETY_LINE, safetyNote('crisis', 'polite', text)) });
    if (rateLimited(c.req.raw, 'tarot-check', 20)) return fail(c, 429, '대화가 너무 빨라요. 잠깐 쉬었다 해요.');
    const r = await ask('check', { parts }, 500);
    if (r instanceof Response) return passThrough(r);
    const status = statusOf(r.data.status);
    if (status === 'reading') return c.json({ status: 'ok', reply: '' });
    const reply = bubblesOf(r.data.reply, 320).join(' ');
    return c.json({ status, reply: status === 'safety' ? withSafetyNote(reply || ARCA_SAFETY_LINE, noteOf(r.data.safety_type, text)) : reply });
  });

  // 회차 만들기: 로그인 → 무료분 또는 이용 동의 확인 → 추첨해 저장. 카드는 공개 전까지 내려보내지 않는다
  v1.post('/tarot/rounds', async (c) => {
    const actorId = c.get('actorId');
    const body = await x.readBody(c, 6000);
    if (body instanceof Response) return body;
    const product = body.product;
    if (!isUuid(body.id) || !isTarotProduct(product)) return fail(c, 400, '상품을 확인해 주세요.');
    const account = await x.accountOf(actorId);
    if (!account.member) return x.loginRequired(c, LOGIN_LINES.tarot);
    const typed = (Array.isArray(body.question) ? body.question : [body.question]).map(questionOf).filter(Boolean).slice(-MAX_PARTS);
    const had = await own(actorId, body.id);
    if (had) return c.json({ round: dto(had), replayed: true });
    // 추가 카드·확장: 원본 회차의 고민을 그대로 이어 쓴다 (같은 고민을 다시 묻지 않는다). 새 고민을 보냈으면 그것을 쓴다
    const from = await own(actorId, typeof body.originId === 'string' ? body.originId : undefined);
    // 추가 카드: 기존 고민을 300자 이내로 줄여 다시 쓴다. 넘치면 오래된 내용부터 줄인다 (노션 아르카 7.6)
    const question = from?.confirmedAt ? [...compactParts(partsOf(from)), ...typed].slice(-MAX_PARTS) : typed;
    const attach = async (r: Round): Promise<Round> => {
      if (!question.length || r.questionEnc || r.confirmedAt) return r;
      const [next] = await db.update(tarotRounds).set({ questionEnc: sealJson(keyring, question, aadQ(r.id)) }).where(eq(tarotRounds.id, r.id)).returning();
      return next ?? r;
    };

    let origin: Round | undefined;
    if (product === 'extend') {
      origin = from;
      // 확장은 정상 저장된 자유 질문 한 장에만 붙인다 (오늘의 연애운은 확장하지 않는다)
      if (!origin || origin.product !== 'question' || !origin.confirmedAt) return fail(c, 400, '확장할 수 있는 리딩이 아니에요.', 'not_extendable');
      const [dup] = await db.select({ id: tarotRounds.id }).from(tarotRounds).where(and(eq(tarotRounds.actorId, actorId), eq(tarotRounds.originId, origin.id), eq(tarotRounds.product, 'extend'), isNotNull(tarotRounds.confirmedAt)));
      if (dup) return fail(c, 409, '이 리딩은 이미 확장했어요.', 'already_extended');
    }
    // 확정하지 않은 같은 상품의 회차가 있으면 그 회차를 이어 쓴다 (선택을 바꾸거나 다시 들어와도 새로 뽑지 않는다)
    const open = await db
      .select()
      .from(tarotRounds)
      .where(
        and(
          eq(tarotRounds.actorId, actorId),
          eq(tarotRounds.product, product),
          isNull(tarotRounds.confirmedAt),
          product === 'daily' ? eq(tarotRounds.kstDate, kstDate(now())) : gt(tarotRounds.createdAt, new Date(now().getTime() - REUSE_MS)),
          ...(origin ? [eq(tarotRounds.originId, origin.id)] : []),
        ),
      )
      .orderBy(desc(tarotRounds.createdAt))
      .limit(1);
    if (open[0] && !(product === 'daily' && (await dailyDone(actorId)))) return c.json({ round: dto(await attach(open[0])), replayed: true });

    const q = await quote(actorId, product);
    if (!q) return dailyUsed(c);
    // 유료라면 비용을 확인한 요청만 회차를 만든다. 이때는 아직 차감하지 않는다
    if (q.price > 0 && (body.confirm !== true || account.credits < q.price)) return x.paymentRequired(c, q.price, account.credits);
    const spec = TAROT_SPEC[product];
    const [row] = await db
      .insert(tarotRounds)
      .values({
        id: body.id,
        actorId,
        roomRef: isUuid(body.roomRef) ? body.roomRef : null,
        product,
        originId: origin?.id ?? (from?.confirmedAt ? from.id : null),
        kstDate: kstDate(now()),
        cards: draw(spec.cards, origin ? [origin.cards[0]] : []),
        benefit: q.benefit,
        price: q.price,
        questionEnc: question.length ? sealJson(keyring, question, aadQ(body.id)) : null,
        createdAt: now(),
      })
      .returning();
    return c.json({ round: dto(row), replayed: false }, 201);
  });

  // 보관함 (2.2 「오늘은 여기까지」: 마이 → 보관함 → 타로에서 카드·방향·질문·날짜를 보고 무료로 다시 연다). 해석이 저장된 회차만
  v1.get('/tarot/rounds', async (c) => {
    const rows = await db.select().from(tarotRounds).where(and(eq(tarotRounds.actorId, c.get('actorId')), isNotNull(tarotRounds.confirmedAt))).orderBy(desc(tarotRounds.confirmedAt)).limit(100);
    return c.json({ items: rows.map((r) => ({ id: r.id, product: r.product, cards: cardsOf(r.cards, r.product as TarotProduct), question: partsOf(r), reading: readingOf(r), charged: r.paid, at: r.confirmedAt!.toISOString() })) });
  });

  v1.get('/tarot/rounds/:id', async (c) => {
    const r = await own(c.get('actorId'), c.req.param('id'));
    return r ? c.json({ round: dto(r) }) : fail(c, 404, '없는 회차예요.');
  });

  // 카드 공개: 저장해 둔 배열 그대로. 여러 번 눌러도 같은 카드다. 공개만으로는 차감하지 않는다
  v1.post('/tarot/rounds/:id/reveal', async (c) => {
    const actorId = c.get('actorId');
    if (!(await x.accountOf(actorId)).member) return x.loginRequired(c, LOGIN_LINES.tarot);
    const r = await own(actorId, c.req.param('id'));
    if (!r) return fail(c, 404, '없는 회차예요.');
    if (r.revealedAt) return c.json({ round: dto(r) });
    const [next] = await db.update(tarotRounds).set({ revealedAt: now() }).where(and(eq(tarotRounds.id, r.id), isNull(tarotRounds.revealedAt))).returning();
    return c.json({ round: dto(next ?? (await own(actorId, r.id))!) });
  });

  // 해석: 접수한 고민과 이번 회차의 카드로 읽는다. 검사를 통과해 저장될 때만 무료분·크레딧을 한 번 확정한다
  v1.post('/tarot/rounds/:id/read', async (c) => {
    const actorId = c.get('actorId');
    const body = await x.readBody(c, 6000);
    if (body instanceof Response) return body;
    const account = await x.accountOf(actorId);
    if (!account.member) return x.loginRequired(c, LOGIN_LINES.tarot);
    let r = await own(actorId, c.req.param('id'));
    if (!r) return fail(c, 404, '없는 회차예요.');
    const cards = cardsOf(r.cards, r.product as TarotProduct);
    // 이미 저장된 결과는 다시 열어도 추가 차감이 없다
    if (r.confirmedAt) return c.json({ status: 'reading', reply: readingOf(r), cards, charged: r.paid, benefit: r.benefit, replayed: true, account });
    if (!r.revealedAt) return fail(c, 409, '카드를 먼저 공개해 주세요.', 'not_revealed');

    // 새로 보낸 글: 보완 답변은 앞의 고민에 잇고, 범위 밖 안내 뒤에 보낸 글은 새 고민으로 본다
    const added = questionOf(body.question);
    let parts = partsOf(r);
    // 같은 글을 다시 보낸 것(실패 뒤 다시 읽기)은 한 번만 잇는다
    if (added && parts[parts.length - 1] !== added) {
      parts = (r.lastStatus === 'out_of_scope' ? [added] : [...parts, added]).slice(-MAX_PARTS);
      [r] = await db.update(tarotRounds).set({ questionEnc: sealJson(keyring, parts, aadQ(r.id)) }).where(eq(tarotRounds.id, r.id)).returning();
    }
    // 오늘의 연애운은 질문을 받지 않는다: 보낸 고민이 없으면 '오늘의 관계 조언'으로 읽는다 (노션 유료 상품 BM 5절)
    if (!parts.length && r.product === 'daily') {
      parts = [ARCA_DAILY_TOPIC];
      [r] = await db.update(tarotRounds).set({ questionEnc: sealJson(keyring, parts, aadQ(r.id)) }).where(eq(tarotRounds.id, r.id)).returning();
    }
    if (!parts.length) return fail(c, 400, '고민을 적어 주세요.', 'no_question');
    const text = parts.join('\n');
    const mark = (status: ArcaStatus) => db.update(tarotRounds).set({ lastStatus: status }).where(eq(tarotRounds.id, r!.id));
    if (strongCrisis(text)) {
      await mark('safety');
      return c.json({ status: 'safety', reply: withSafetyNote(ARCA_SAFETY_LINE, safetyNote('crisis', 'polite', text)), charged: null, account });
    }

    // 모델을 부르기 전에 이용 조건을 다시 본다 (그 사이 무료분을 다른 회차에서 썼을 수 있다)
    let benefit = r.benefit as Benefit;
    let price = r.price;
    if (benefit === 'daily_free' && (await dailyDone(actorId))) return dailyUsed(c);
    if (benefit === 'first_free' && (await settingsOf(actorId))?.tarotFreeUsed) {
      benefit = 'credits';
      price = TAROT_PRICE.question;
      if (body.confirm !== true) return x.paymentRequired(c, price, account.credits);
      await db.update(tarotRounds).set({ benefit, price }).where(eq(tarotRounds.id, r.id));
    }
    if (benefit === 'credits' && account.credits < price) return x.paymentRequired(c, price, account.credits);
    if (rateLimited(c.req.raw, 'tarot-read', 20)) return fail(c, 429, '대화가 너무 빨라요. 잠깐 쉬었다 해요.');

    const product = r.product as TarotProduct;
    const max = TAROT_SPEC[product].replyMax;
    const failed: string[] = [];
    for (let attempt = 0; attempt < 2; attempt++) {
      const out = await ask('reading', { product, cards, parts }, 600 + max * 3);
      if (out instanceof Response) return c.json({ error: '카드를 읽지 못했어요', code: 'read_failed' }, 502);
      const status = statusOf(out.data.status);
      if (status !== 'reading') {
        await mark(status);
        const reply = bubblesOf(out.data.reply, 320).join(' ');
        return c.json({ status, reply: status === 'safety' ? withSafetyNote(reply || ARCA_SAFETY_LINE, noteOf(out.data.safety_type, text)) : reply, charged: null, account });
      }
      const reply = readingBubbles(out.data, max).join('\n');
      const why = checkReading(out.data, cards, reply);
      if (why) {
        failed.push(why);
        console.warn(`[arca] 출력 검사 실패 #${attempt + 1}: ${why} (round ${r.id})`);
        continue;
      }
      try {
        const saved = await db.transaction(async (tx) => {
          await tx.insert(actorSettings).values({ actorId }).onConflictDoNothing();
          if (benefit === 'first_free') {
            const used = await tx.update(actorSettings).set({ tarotFreeUsed: true }).where(and(eq(actorSettings.actorId, actorId), eq(actorSettings.tarotFreeUsed, false))).returning({ id: actorSettings.actorId });
            if (!used.length) throw new NeedPay();
          } else if (benefit === 'credits' && price > 0) {
            const paid = await tx.update(actorSettings).set({ credits: sql`${actorSettings.credits} - ${price}` }).where(and(eq(actorSettings.actorId, actorId), sql`${actorSettings.credits} >= ${price}`)).returning({ id: actorSettings.actorId });
            if (!paid.length) throw new NeedPay();
          }
          const [row] = await tx
            .update(tarotRounds)
            .set({ readingEnc: sealJson(keyring, { reply, promptVersion: ARCA_PROMPT_VERSION }, aadR(r!.id)), paid: benefit === 'credits' ? price : 0, confirmedAt: now(), lastStatus: 'reading' })
            .where(and(eq(tarotRounds.id, r!.id), isNull(tarotRounds.confirmedAt)))
            .returning();
          // 거의 동시에 두 번 요청했으면 먼저 저장된 결과가 이 회차의 결과다 (이번 차감은 되돌린다)
          if (!row) throw new Replayed();
          return row;
        });
        return c.json({ status: 'reading', reply, cards, charged: saved.paid, benefit, replayed: false, account: await x.accountOf(actorId) });
      } catch (e) {
        if (e instanceof NeedPay) return x.paymentRequired(c, benefit === 'first_free' ? TAROT_PRICE.question : price, (await x.accountOf(actorId)).credits);
        if (e instanceof Replayed) {
          const done = (await own(actorId, r.id))!;
          return c.json({ status: 'reading', reply: readingOf(done), cards, charged: done.paid, benefit: done.benefit, replayed: true, account: await x.accountOf(actorId) });
        }
        // 오늘의 연애운을 같은 날 다른 회차에서 먼저 확정했다 (유일 색인)
        if (benefit === 'daily_free' && (await dailyDone(actorId))) return dailyUsed(c);
        throw e;
      }
    }
    console.warn(`[arca] 해석 실패 (round ${r.id}): ${failed.join(' / ')}`);
    return c.json({ error: '카드를 읽지 못했어요', code: 'read_failed' }, 502);
  });

  /* ───────────── 후속 채팅 (기획안 7.4·7.7·7.8) ─────────────
   * 리딩이 저장된 회차에 이어서 묻는다. 새 카드를 뽑지 않는다.
   * 차감 순서: 유료 결과의 기존 내용 설명 1회 → 무료 5턴 → 1턴 1크레딧. 정상 후속 답변이 저장될 때만 1턴을 확정한다.
   * 반박·불만족에 대한 보완, 생일 입력 제안과 입력 직후의 해석, 추가 리딩·상담·궁합 제안, 종료 인사, 범위 밖·안전 안내는 차감하지 않는다.
   */
  type Turn = { status: ArcaFollowOut['status']; intent: ArcaIntent | null; action: ArcaAction; reply: string };
  const aadT = (id: string) => `tarot_turns.content|${id}`;
  const followLeft = async (actorId: string) => Math.max(0, TAROT_FOLLOW_FREE - ((await settingsOf(actorId))?.tarotFollowTurns ?? 0));
  v1.post('/tarot/chat', async (c) => {
    const actorId = c.get('actorId');
    const body = await x.readBody(c, 20_000);
    if (body instanceof Response) return body;
    const account = await x.accountOf(actorId);
    if (!account.member) return x.loginRequired(c, LOGIN_LINES.tarot);
    const content = questionOf(body.content);
    if (!isUuid(body.requestId) || !content) return fail(c, 400, '보낼 말을 적어 주세요.');
    const round = await own(actorId, typeof body.roundId === 'string' ? body.roundId : undefined);
    if (!round?.confirmedAt) return fail(c, 404, '이어 갈 리딩이 없어요.', 'no_round');
    const [dup] = await db.select().from(tarotTurns).where(and(eq(tarotTurns.id, body.requestId), eq(tarotTurns.actorId, actorId)));
    if (dup) return c.json({ ...openJson<Turn>(keyring, dup.contentEnc, aadT(dup.id)), charged: dup.paid, counted: dup.counted, replayed: true, account, follow: { freeLeft: await followLeft(actorId) } });
    if (strongCrisis(content)) return c.json({ status: 'safety', intent: null, action: 'none', reply: withSafetyNote(ARCA_SAFETY_LINE, safetyNote('crisis', 'polite', content)), charged: null, counted: null, account, follow: { freeLeft: await followLeft(actorId) } });

    // 이용 조건: 쓸 수 있는 무료분이 없으면 비용을 확인한 요청만 모델을 부른다
    const explain = (round.paid ?? 0) > 0 && !round.explainUsed;
    const free = await followLeft(actorId);
    if (!explain && free <= 0 && (body.confirm !== true || account.credits < TAROT_FOLLOW_PRICE)) return x.paymentRequired(c, TAROT_FOLLOW_PRICE, account.credits);
    if (rateLimited(c.req.raw, 'tarot-chat', 20)) return fail(c, 429, '대화가 너무 빨라요. 잠깐 쉬었다 해요.');

    // 별자리: 이 대화에서 직접 알려 준 생일만 쓴다 (다른 방의 생년월일은 가져오지 않는다)
    let zodiac: string | null = null;
    if (body.birth && typeof body.birth === 'object') {
      try {
        const solar = calculateSaju(parseBirth({ ...(body.birth as object), hour: null, minute: 0, gender: 'female' })).solarDate;
        zodiac = zodiacOf(solar.month, solar.day);
      } catch {
        return fail(c, 400, '생일을 다시 확인해 주세요.', 'bad_birth');
      }
    }
    const history = (Array.isArray(body.history) ? body.history : [])
      .slice(-12)
      .flatMap((m: unknown) => {
        const o = m as { role?: unknown; content?: unknown };
        return (o?.role === 'user' || o?.role === 'assistant') && typeof o.content === 'string' && o.content.trim() ? [{ role: o.role, content: o.content.slice(0, 700) } as { role: 'user' | 'assistant'; content: string }] : [];
      });
    // 이력은 user 로 시작해 assistant 로 끝나야 이번 글을 붙일 수 있다
    while (history.length && history[0].role !== 'user') history.shift();
    while (history.length && history[history.length - 1].role !== 'assistant') history.pop();
    const turns: typeof history = [];
    for (const m of history) if (!turns.length || turns[turns.length - 1].role !== m.role) turns.push(m);

    const call = resolveCaller(env, x.deps?.callModel);
    if (call instanceof Response) return passThrough(call);
    const model = env.ANTHROPIC_MODEL_CHAT || modelFor(env, 'light');
    const submitted = body.birthSubmitted === true && !!zodiac;
    const user = arcaFollowMessage({ cards: cardsOf(round.cards, round.product as TarotProduct), reading: readingOf(round) ?? '', zodiac, birthdayDeclined: body.birthdayDeclined === true, astrologyUsed: body.astrologyUsed === true, birthdaySubmitted: submitted, text: content });
    let out = await callJson<ArcaFollowOut>(call, { model, system: ARCA_SYSTEM, history: turns, user, schema: arcaFollowSchema, maxTokens: 900 }, 'arca-follow');
    if (out instanceof Response) return c.json({ error: '답을 받지 못했어요. 다시 보내 주세요.', code: 'chat_failed' }, 502);
    // 생일을 물을 수 없는 상황(별자리가 있거나 거절함)인데 생일 제안으로 답해 본문이 비었으면 한 번 다시 받는다
    if (out.data.action === 'birthday' && (zodiac || body.birthdayDeclined === true) && !String(out.data.reply ?? '').trim()) {
      out = await callJson<ArcaFollowOut>(call, { model, system: ARCA_SYSTEM, history: turns, user: `${user}\n\n(앱) 생일은 다시 묻지 않는다. action 은 "none" 으로 두고, 기존 카드만으로 더 깊이 읽은 해석을 reply 에 쓴다.`, schema: arcaFollowSchema, maxTokens: 900 }, 'arca-follow');
      if (out instanceof Response) return c.json({ error: '답을 받지 못했어요. 다시 보내 주세요.', code: 'chat_failed' }, 502);
    }
    const status = (['reading', 'out_of_scope', 'safety'] as const).includes(out.data.status) ? out.data.status : 'reading';
    const intent = ARCA_INTENTS.includes(out.data.intent) ? out.data.intent : 'COUNSELING_CONTINUE';
    let action: ArcaAction = status === 'reading' && ARCA_ACTIONS.includes(out.data.action) ? out.data.action : 'none';
    // 별자리가 있거나 생일 입력을 거절했으면 생일을 다시 묻지 않는다
    if (action === 'birthday' && (zodiac || body.birthdayDeclined === true)) action = 'none';
    // 반박·불만족·심층 리딩 요청인데 별자리가 없고 거절한 적도 없으면 생일 입력을 제안한다 (7.8 의 세 가지 트리거. 모델이 빠뜨려도 화면은 제안한다)
    const wantsZodiac = intent === 'READING_DISAGREEMENT' || intent === 'READING_DISSATISFACTION' || intent === 'READING_DEEPEN';
    if (status === 'reading' && action === 'none' && wantsZodiac && !zodiac && body.birthdayDeclined !== true && !submitted) action = 'birthday';
    let reply = bubblesOf(out.data.reply, 320).join('\n');
    if (action === 'birthday') reply = [reply, intent === 'READING_DEEPEN' ? ARCA_BIRTHDAY_DEEP_LINE : ARCA_BIRTHDAY_LINE].filter(Boolean).join('\n');
    if (!reply.trim() || /<\/?request|<\/?user_input|앱 연결 규칙/.test(reply)) return c.json({ error: '답을 받지 못했어요. 다시 보내 주세요.', code: 'chat_failed' }, 502);
    if (status === 'safety') return c.json({ status, intent: null, action: 'none', reply: withSafetyNote(reply, noteOf(out.data.safety_type, content)), charged: null, counted: null, account, follow: { freeLeft: free } });

    // 턴을 세는 답: 정상 후속 답변(action none)이고 반박·불만족 보완이나 생일 입력 직후의 해석이 아닐 때
    const billable = status === 'reading' && action === 'none' && intent !== 'READING_DISAGREEMENT' && intent !== 'READING_DISSATISFACTION' && !submitted;
    const turn: Turn = { status, intent, action, reply };
    try {
      const saved = await db.transaction(async (tx) => {
        let counted: 'explain' | 'free' | 'credit' | null = null;
        let paid = 0;
        if (billable) {
          await tx.insert(actorSettings).values({ actorId }).onConflictDoNothing();
          const usedExplain = explain ? await tx.update(tarotRounds).set({ explainUsed: true }).where(and(eq(tarotRounds.id, round.id), eq(tarotRounds.explainUsed, false))).returning({ id: tarotRounds.id }) : [];
          if (usedExplain.length) counted = 'explain';
          else {
            const usedFree = await tx.update(actorSettings).set({ tarotFollowTurns: sql`${actorSettings.tarotFollowTurns} + 1` }).where(and(eq(actorSettings.actorId, actorId), sql`${actorSettings.tarotFollowTurns} < ${TAROT_FOLLOW_FREE}`)).returning({ id: actorSettings.actorId });
            if (usedFree.length) counted = 'free';
            else {
              if (body.confirm !== true) throw new NeedPay();
              const usedCredit = await tx.update(actorSettings).set({ credits: sql`${actorSettings.credits} - ${TAROT_FOLLOW_PRICE}` }).where(and(eq(actorSettings.actorId, actorId), sql`${actorSettings.credits} >= ${TAROT_FOLLOW_PRICE}`)).returning({ id: actorSettings.actorId });
              if (!usedCredit.length) throw new NeedPay();
              counted = 'credit';
              paid = TAROT_FOLLOW_PRICE;
            }
          }
        }
        await tx.insert(tarotTurns).values({ id: body.requestId as string, actorId, roundId: round.id, contentEnc: sealJson(keyring, turn, aadT(body.requestId as string)), paid, counted, createdAt: now() });
        return { counted, paid };
      });
      return c.json({ ...turn, zodiac, charged: saved.paid, counted: saved.counted, replayed: false, account: await x.accountOf(actorId), follow: { freeLeft: await followLeft(actorId) } });
    } catch (e) {
      if (e instanceof NeedPay) return x.paymentRequired(c, TAROT_FOLLOW_PRICE, (await x.accountOf(actorId)).credits);
      throw e;
    }
  });
}
class Replayed extends Error {}
