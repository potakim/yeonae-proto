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
import { LOGIN_LINES, TAROT_FOLLOW_FREE, TAROT_PRICE } from '../../src/data/pricing.js';
import { TAROT_DECK_SIZE, TAROT_SPEC, isTarotProduct, type TarotCardRef, type TarotProduct } from '../../src/data/tarot/cards.js';
import { kstDate } from '../../src/lib/seohwa/obang.js';
import { normalizeQuestion } from '../../src/lib/tarot-normalize.js';
import { ARCA_PROMPT_VERSION, ARCA_SAFETY_LINE, ARCA_STATUSES, ARCA_SYSTEM, arcaSchema, arcaUserMessage, bubblesOf, cardsOf, checkReading, readingBubbles, revealLines, type ArcaOut, type ArcaStatus } from '../arca/prompt.js';
import { openJson, sealJson, type Keyring } from '../crypto.js';
import type { Db } from '../db/client.js';
import { actorSettings, tarotRounds } from '../db/schema.js';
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
    const all = cardsOf(r.cards);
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
    const question = typed.length ? typed : from?.confirmedAt ? partsOf(from) : [];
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
    const cards = cardsOf(r.cards);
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
}
class Replayed extends Error {}
