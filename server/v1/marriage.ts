/**
 * /v1/seohwa/marriage — 서화 결혼운 상세 풀이 (노션 서화 1.5.2 · 4절 「결혼운 이용량」).
 *  - 상세 상품은 별도 선택 → 로그인 → 범위와 가격·잔액 확인 → 명시적 동의 → 정상 저장 순으로만 차감한다. 상담 턴과 겹쳐 세지 않는다.
 *  - 같은 조건(같은 원국·같은 조회 기간)의 결과는 다시 만들지 않는다. 항목 펼치기·다시 보기는 무료다.
 *  - 종합 리포트는 이미 산 단품 값을 뺀 값으로 남은 항목을 채운다.
 */
import { createHash } from 'node:crypto';
import { and, desc, eq, sql } from 'drizzle-orm';
import type { Context, Hono } from 'hono';
import { todayKst, toLlmPayload } from '../../src/lib/saju.js';
import { MARRIAGE_ITEMS, MARRIAGE_LINES, fullPriceAfter, isMarriageItem, type MarriageEntry, type MarriageItemId, type MarriageReport } from '../../src/lib/seohwa/marriage.js';
import { parseBirth, safeSaju } from '../birth.js';
import { openJson, sealJson, type Keyring } from '../crypto.js';
import type { Db } from '../db/client.js';
import { actorSettings, seohwaMarriage } from '../db/schema.js';
import { BadRequest, callJson, modelFor, rateLimited, resolveCaller, type Env, type HandlerDeps } from '../llm.js';
import { MARRIAGE_PROMPT_VERSION, marriageFacts, marriageSchema, marriageSystem, type MarriageOut } from '../seohwa/marriage.js';

type Ctx = Context<{ Variables: { actorId: string } }>;
type Account = { member: boolean; dev: boolean; credits: number; devLogin: boolean };
export interface MarriageMount {
  v1: Hono<{ Variables: { actorId: string } }>;
  db: Db;
  keyring: Keyring;
  env: Env;
  now: () => Date;
  deps?: HandlerDeps;
  readBody: (c: Ctx, maxBytes?: number) => Promise<Record<string, unknown> | Response>;
  accountOf: (actorId: string) => Promise<Account>;
  loginRequired: (c: Ctx, message: string) => Response;
  paymentRequired: (c: Ctx, price: number, credits: number) => Response;
}
type Row = typeof seohwaMarriage.$inferSelect;
interface Content {
  baseDate: string;
  hourKnown: boolean;
  years: number[];
  spouseLine: string;
  items: Partial<Record<MarriageItemId, MarriageEntry>>;
  promptVersion: string;
}
class NeedPay extends Error {}

export function mountMarriage(m: MarriageMount): void {
  const { v1, db, keyring, env, now } = m;
  const fail = (c: Ctx, status: 400 | 404 | 409 | 429 | 502, error: string, code?: string) => c.json({ error, ...(code ? { code } : {}) }, status);
  const keyOf = (r: { actorId: string; conditionSig: string; period: string }) => `seohwa_marriage|${r.actorId}|${r.conditionSig}|${r.period}`;
  const ownedOf = (r: Row | undefined) => (r?.owned ? (r.owned.split(',').filter(isMarriageItem) as MarriageItemId[]) : []);
  const dto = (r: Row): MarriageReport => {
    const content = openJson<Content>(keyring, r.contentEnc, keyOf(r));
    return { period: r.period, baseDate: content.baseDate, hourKnown: content.hourKnown, years: content.years, spouseLine: content.spouseLine, owned: ownedOf(r), full: r.fullReport, items: content.items, paid: r.paid };
  };
  /** 출생 정보 → 원국·조건 해시·연도별 근거 */
  const prepare = (birth: unknown) => {
    const input = parseBirth(birth);
    const saju = safeSaju(input);
    const today = todayKst(now());
    const facts = marriageFacts(saju, today);
    return { saju, today, facts, sig: createHash('sha256').update(`marriage|${JSON.stringify(input)}`).digest('hex').slice(0, 32) };
  };
  const find = async (actorId: string, sig: string, period: string) => (await db.select().from(seohwaMarriage).where(and(eq(seohwaMarriage.actorId, actorId), eq(seohwaMarriage.conditionSig, sig), eq(seohwaMarriage.period, period))))[0];
  const offer = (owned: MarriageItemId[], full: boolean) => ({ items: MARRIAGE_ITEMS.map((i) => ({ id: i.id, price: i.price, owned: full || owned.includes(i.id) })), fullPrice: full ? 0 : fullPriceAfter(owned) });

  // 지금 조건의 결과와 가격. 열어 보는 것만으로는 로그인·차감이 없다
  v1.post('/seohwa/marriage/state', async (c) => {
    const body = await m.readBody(c, 4000);
    if (body instanceof Response) return body;
    try {
      const p = prepare(body.birth);
      const row = await find(c.get('actorId'), p.sig, p.facts.period);
      // 같은 조건의 결과가 없는데 다른 조건(출생 정보·조회 기간)으로 본 결과가 있으면, 무엇이 달라졌는지 알려 새 풀이인지 확인받게 한다 (노션 유료 상품 BM 2절)
      let changed: { period: string; birth: boolean } | null = null;
      if (!row) {
        const [old] = await db.select().from(seohwaMarriage).where(eq(seohwaMarriage.actorId, c.get('actorId'))).orderBy(desc(seohwaMarriage.updatedAt)).limit(1);
        if (old) changed = { period: old.period, birth: old.conditionSig !== p.sig };
      }
      return c.json({ period: p.facts.period, ...offer(ownedOf(row), row?.fullReport ?? false), report: row ? dto(row) : null, changed });
    } catch (e) {
      if (e instanceof BadRequest) return fail(c, 400, e.message);
      throw e;
    }
  });

  // 보관함: 내가 산 결혼운 풀이
  v1.get('/seohwa/marriage', async (c) => c.json({ items: (await db.select().from(seohwaMarriage).where(eq(seohwaMarriage.actorId, c.get('actorId'))).orderBy(desc(seohwaMarriage.updatedAt)).limit(20)).map((r) => ({ ...dto(r), at: r.updatedAt.toISOString() })) }));

  v1.post('/seohwa/marriage/buy', async (c) => {
    const actorId = c.get('actorId');
    const body = await m.readBody(c, 6000);
    if (body instanceof Response) return body;
    const item: MarriageItemId | 'full' | null = body.item === 'full' ? 'full' : isMarriageItem(body.item) ? body.item : null;
    if (!item) return fail(c, 400, '풀이 항목을 확인해 주세요.', 'bad_item');
    if (item !== 'full' && MARRIAGE_ITEMS.find((i) => i.id === item)!.price === null) return fail(c, 400, '이 항목은 종합 결혼운에서 볼 수 있어요.', 'full_only');
    const account = await m.accountOf(actorId);
    if (!account.member) return m.loginRequired(c, MARRIAGE_LINES.login);
    let p: ReturnType<typeof prepare>;
    try {
      p = prepare(body.birth);
    } catch (e) {
      if (e instanceof BadRequest) return fail(c, 400, e.message);
      throw e;
    }
    const before = await find(actorId, p.sig, p.facts.period);
    const owned = ownedOf(before);
    const had = before ? openJson<Content>(keyring, before.contentEnc, keyOf(before)) : null;
    // 이미 가진 항목: 다시 만들지도 차감하지도 않는다
    const want = (item === 'full' ? MARRIAGE_ITEMS.map((i) => i.id) : [item]).filter((id) => !had?.items[id]);
    if (before && !want.length) return c.json({ report: dto(before), ...offer(owned, before.fullReport), charged: 0, replayed: true, account });
    const price = item === 'full' ? fullPriceAfter(owned) : (MARRIAGE_ITEMS.find((i) => i.id === item)!.price as number);
    if (body.confirm !== true || account.credits < price) return m.paymentRequired(c, price, account.credits);
    if (rateLimited(c.req.raw, 'seohwa-marriage', 10)) return fail(c, 429, '요청이 너무 잦아요. 잠깐 쉬었다 해요.');
    const call = resolveCaller(env, m.deps?.callModel);
    if (call instanceof Response) return new Response(call.body, { status: call.status, headers: { 'content-type': 'application/json; charset=utf-8' } });
    const saju = toLlmPayload(p.saju, p.today);
    const question = typeof body.question === 'string' && body.question.trim() ? body.question.trim().slice(0, 300) : null;
    const prior = Object.fromEntries(Object.entries(had?.items ?? {}).map(([k, v]) => [k, v!.text])) as Partial<Record<MarriageItemId, string>>;
    const out = await callJson<MarriageOut>(call, { model: env.ANTHROPIC_MODEL_CHAT || modelFor(env, 'light'), system: marriageSystem({ saju, facts: p.facts, items: want, prior, priorSpouseLine: had?.spouseLine ?? null, question }), user: question ?? '결혼운 상세 풀이를 봐 줘.', schema: marriageSchema, maxTokens: 700 + want.length * 450 }, 'seohwa-marriage');
    const failed = () => c.json({ error: '풀이를 받지 못했어요. 크레딧은 쓰지 않았어요.', code: 'reading_failed' }, 502);
    if (out instanceof Response) return failed();
    if (out.data.safety_type !== 'none') return failed();
    const clean = (v: unknown, max: number) => (typeof v === 'string' ? v.replace(/[#*`<>]/g, '').replace(/\s+/g, ' ').trim().slice(0, max) : '');
    const written: Partial<Record<MarriageItemId, MarriageEntry>> = {};
    for (const x of Array.isArray(out.data.items) ? out.data.items : []) {
      if (!isMarriageItem(x?.id) || !want.includes(x.id) || written[x.id]) continue;
      let text = clean(x.text, 320);
      // 근거가 없는 해는 말하지 않는다: 만남 신호도 혼인 근거도 없는 연도가 시기 풀이에 나오면 받지 않는다
      if (x.id === 'timing') {
        const said = [...text.matchAll(/((?:19|20)\d{2})\s*년/g)].map((y) => Number(y[1]));
        if (said.some((y) => !p.facts.facts.some((f) => f.year === y && (f.candidate || f.meeting_signal)))) text = '';
        if (text && !p.facts.candidates.length) text = `${MARRIAGE_LINES.noYear} ${text}`;
      }
      if (text) written[x.id] = { text, basis: (Array.isArray(x.basis) ? x.basis : []).map((b) => clean(b, 40)).filter(Boolean).slice(0, 2) };
    }
    if (want.some((id) => !written[id])) return failed();
    const spouseLine = had?.spouseLine || clean(out.data.spouse_line, 70);
    if (!spouseLine) return failed();
    const content: Content = { baseDate: saju.referenceDate, hourKnown: saju.input.hourKnown, years: p.facts.candidates, spouseLine, items: { ...(had?.items ?? {}), ...written }, promptVersion: MARRIAGE_PROMPT_VERSION };
    const nextOwned = [...new Set([...owned, ...want])];
    const key = { actorId, conditionSig: p.sig, period: p.facts.period };
    try {
      await db.transaction(async (tx) => {
        if (price > 0) {
          const paid = await tx.update(actorSettings).set({ credits: sql`${actorSettings.credits} - ${price}` }).where(and(eq(actorSettings.actorId, actorId), sql`${actorSettings.credits} >= ${price}`)).returning({ id: actorSettings.actorId });
          if (!paid.length) throw new NeedPay();
        }
        await tx
          .insert(seohwaMarriage)
          .values({ ...key, owned: nextOwned.join(','), fullReport: item === 'full', paid: price, contentEnc: sealJson(keyring, content, keyOf(key)), createdAt: now(), updatedAt: now() })
          .onConflictDoUpdate({ target: [seohwaMarriage.actorId, seohwaMarriage.conditionSig, seohwaMarriage.period], set: { owned: nextOwned.join(','), ...(item === 'full' ? { fullReport: true } : {}), paid: sql`${seohwaMarriage.paid} + ${price}`, contentEnc: sealJson(keyring, content, keyOf(key)), updatedAt: now() } });
      });
    } catch (e) {
      if (e instanceof NeedPay) return m.paymentRequired(c, price, (await m.accountOf(actorId)).credits);
      throw e;
    }
    const row = (await find(actorId, p.sig, p.facts.period))!;
    return c.json({ report: dto(row), ...offer(ownedOf(row), row.fullReport), charged: price, replayed: false, account: await m.accountOf(actorId) }, 201);
  });
}
