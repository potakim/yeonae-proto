/**
 * /v1/kakao — 진실우 탐정의 카톡 조사 (노션 최종기획안 진실우 0~3절).
 *  - 자료 선택 전에 로그인을 확인한다. 통계는 기기에서 집계하고, 서버에는 집계값만 온다 (카톡 원문·장면은 받지 않는다).
 *  - 서버가 조사 구간·무료분·차감액을 정한다. 양측을 비교할 수 있는 지표가 하나도 없으면 의뢰를 받지 않는다 (무료 미리보기·보완만).
 *  - 리포트가 정상 저장될 때 한 번만 확정한다. 같은 의뢰 ID 는 저장된 리포트를 돌려준다.
 *  - 후속 채팅: 유료 보고서의 기존 결과 설명 1회 → 일반 맞춤 답변 1크레딧. 추천·안전 대화는 차감하지 않는다.
 */
import { and, desc, eq, sql } from 'drizzle-orm';
import type { Context, Hono } from 'hono';
import { safetyNote, strongCrisis, withSafetyNote, type Category } from '../../src/lib/ai/chat.js';
import { FREE_FIRST_CREDITS, KAKAO_FOLLOW_PRICE, KAKAO_TIER, MIN_REPLY_SAMPLES, SILWOO_LINES, comparableOf, definitionOf, tierOf, type SilwooSpan, type SilwooStats } from '../../src/lib/kakao/silwoo.js';
import { openJson, sealJson, type Keyring } from '../crypto.js';
import type { Db } from '../db/client.js';
import { actorSettings, kakaoCases } from '../db/schema.js';
import { callJson, modelFor, rateLimited, resolveCaller, type Env, type HandlerDeps } from '../llm.js';
import { SILWOO_PROMPT_VERSION, SILWOO_SYSTEM, reportContext, silwooChatSchema, silwooReportSchema, type SilwooChatOut, type SilwooReportText } from '../silwoo/prompt.js';

type Ctx = Context<{ Variables: { actorId: string } }>;
type Account = { member: boolean; dev: boolean; credits: number; devLogin: boolean };
export interface SilwooMount {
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
type Case = typeof kakaoCases.$inferSelect;
interface Content {
  stats: SilwooStats;
  question: string | null;
  report: SilwooReportText;
}
class NeedPay extends Error {}
/** 글 안의 숫자들 (천 단위 쉼표 제거). 날짜의 월·일(11/17)도 각각 숫자로 본다 */
export const numbersOf = (t: string): string[] => (t.replace(/(\d),(\d)/g, '$1$2').match(/\d+(?:\.\d+)?/g) ?? []).map((n) => String(Number(n)));

const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) && v >= 0 && v < 1e7 ? Math.floor(v) : null);
const day = (v: unknown): string | null => (typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v) ? v : null);
/** 기기에서 온 집계값을 모양과 범위만 확인해 다시 만든다 (숫자 외의 것은 받지 않는다) */
export function parseStats(raw: unknown): SilwooStats | null {
  const o = (raw ?? {}) as Record<string, any>;
  const pair = (p: unknown) => {
    const x = (p ?? {}) as Record<string, unknown>;
    const me = num(x.me);
    const them = num(x.them);
    return me === null || them === null ? null : { me, them };
  };
  const reply = (p: unknown) => {
    const x = (p ?? {}) as Record<string, unknown>;
    const n = num(x.n);
    return n === null ? null : { n, medianMin: x.medianMin === null ? null : num(x.medianMin) };
  };
  const from = day(o.period?.from);
  const to = day(o.period?.to);
  const days = num(o.period?.days);
  const valid = num(o.valid);
  const messages = pair(o.messages);
  const starts = pair(o.starts);
  const questions = pair(o.questions);
  const lastMessage = pair(o.lastMessage);
  const me = reply(o.replies?.me);
  const them = reply(o.replies?.them);
  const ex = { others: num(o.excluded?.others) ?? 0, deleted: num(o.excluded?.deleted) ?? 0, noTime: num(o.excluded?.noTime) ?? 0 };
  if (!from || !to || days === null || valid === null || !messages || !starts || !questions || !lastMessage || !me || !them) return null;
  // 서로 맞지 않는 값은 받지 않는다: 두 사람의 메시지 합은 유효 메시지 수를 넘을 수 없고, 선톡·답장 수는 메시지 수를 넘을 수 없다
  if (messages.me + messages.them > valid || starts.me + starts.them > valid || me.n > messages.me || them.n > messages.them || from > to) return null;
  // 기간 비교(선택): 두 구간의 날짜가 분석 기간 안에 있고 숫자가 전체보다 크지 않을 때만 받는다. 어긋나면 비교만 버린다
  const span = (p: unknown): SilwooSpan | null => {
    const x = (p ?? {}) as Record<string, any>;
    const f = day(x.from);
    const t = day(x.to);
    const m = pair(x.messages);
    const st = pair(x.starts);
    const rm = reply(x.replies?.me);
    const rt = reply(x.replies?.them);
    if (!f || !t || !m || !st || !rm || !rt || f > t || f < from || t > to) return null;
    if (m.me > messages.me || m.them > messages.them || st.me > starts.me || st.them > starts.them || rm.n > me.n || rt.n > them.n) return null;
    return { from: f, to: t, messages: m, starts: st, replies: { me: { n: rm.n, medianMin: rm.n >= MIN_REPLY_SAMPLES ? rm.medianMin : null }, them: { n: rt.n, medianMin: rt.n >= MIN_REPLY_SAMPLES ? rt.medianMin : null } } };
  };
  let recent: SilwooStats['recent'] = null;
  if (o.recent) {
    const last = span(o.recent.last);
    const prev = span(o.recent.prev);
    if (last && prev && prev.to < last.from) {
      const a = comparableOf(last);
      const metrics = comparableOf(prev).filter((k) => a.includes(k));
      if (metrics.length) recent = { last, prev, metrics };
    }
  }
  return { period: { from, to, days }, valid, excluded: ex, messages, starts, replies: { me, them }, questions, lastMessage, recent };
}

export function mountSilwoo(x: SilwooMount): void {
  const { v1, db, keyring, env, now, isUuid } = x;
  const aad = (id: string) => `kakao_cases.content|${id}`;
  const contentOf = (r: Case) => openJson<Content>(keyring, r.contentEnc, aad(r.id));
  const dto = (r: Case) => ({ id: r.id, tier: r.tier, validCount: r.validCount, benefit: r.benefit, charged: r.paid, explainLeft: r.paid > 0 && !r.explainUsed ? 1 : 0, at: r.createdAt.toISOString(), ...contentOf(r) });
  const own = async (actorId: string, id: string | undefined): Promise<Case | undefined> => {
    if (!isUuid(id)) return undefined;
    const [row] = await db.select().from(kakaoCases).where(and(eq(kakaoCases.id, id), eq(kakaoCases.actorId, actorId)));
    return row;
  };
  const fail = (c: Ctx, status: 400 | 404 | 409 | 429, error: string, code?: string) => c.json(code ? { error, code } : { error }, status);
  const text = (v: unknown, max: number) => (typeof v === 'string' ? v.replace(/[#*`]/g, '').replace(/\s*\n\s*/g, ' ').trim().slice(0, max) : '');

  /**
   * 견적: 조사 구간과 이번에 실제로 차감할 크레딧. 첫 조사는 일반 조사 한도까지 무료, 심층은 차액만.
   * 양측 비교 지표가 없으면 eligible=false (무료 미리보기·보완만). 30,000개를 넘으면 범위를 줄여 다시 산정한다.
   */
  const quoteOf = async (actorId: string, stats: SilwooStats, credits: number) => {
    const comparable = comparableOf(stats);
    const tier = tierOf(stats.valid);
    const [s] = await db.select({ used: actorSettings.kakaoFreeUsed }).from(actorSettings).where(eq(actorSettings.actorId, actorId));
    const freeFirst = !s?.used;
    if (tier === 'oversized') return { eligible: false as const, reason: 'oversized' as const, comparable, tier, freeFirst };
    if (!comparable.length) return { eligible: false as const, reason: 'insufficient' as const, comparable, tier, freeFirst };
    const price = KAKAO_TIER[tier].price;
    const applied = freeFirst ? Math.min(price, FREE_FIRST_CREDITS) : 0;
    const charge = price - applied;
    return { eligible: true as const, comparable, tier, label: KAKAO_TIER[tier].label, price, benefit: freeFirst ? ('free_first' as const) : ('credits' as const), benefitApplied: applied, charge, balanceBefore: credits, balanceAfter: credits - charge, freeFirst };
  };

  v1.post('/kakao/quote', async (c) => {
    const actorId = c.get('actorId');
    const body = await x.readBody(c, 4000);
    if (body instanceof Response) return body;
    const account = await x.accountOf(actorId);
    if (!account.member) return x.loginRequired(c, SILWOO_LINES.login);
    const stats = parseStats(body.stats);
    if (!stats) return fail(c, 400, '자료를 다시 확인해 주세요.', 'bad_stats');
    return c.json({ quote: await quoteOf(actorId, stats, account.credits) });
  });

  v1.get('/kakao/cases', async (c) => c.json({ items: (await db.select().from(kakaoCases).where(eq(kakaoCases.actorId, c.get('actorId'))).orderBy(desc(kakaoCases.createdAt)).limit(50)).map(dto) }));
  v1.get('/kakao/cases/:id', async (c) => {
    const r = await own(c.get('actorId'), c.req.param('id'));
    return r ? c.json({ case: dto(r) }) : fail(c, 404, '없는 조사예요.');
  });

  // 조사 의뢰: 사용자가 의뢰서를 확인한 뒤에만 온다. 리포트의 글 부분을 만들고, 저장될 때 무료분 또는 크레딧을 한 번 확정한다
  v1.post('/kakao/cases', async (c) => {
    const actorId = c.get('actorId');
    const body = await x.readBody(c, 8000);
    if (body instanceof Response) return body;
    const account = await x.accountOf(actorId);
    if (!account.member) return x.loginRequired(c, SILWOO_LINES.login);
    if (!isUuid(body.id)) return fail(c, 400, '의뢰를 다시 확인해 주세요.');
    const had = await own(actorId, body.id);
    if (had) return c.json({ case: dto(had), replayed: true, account });
    const stats = parseStats(body.stats);
    if (!stats) return fail(c, 400, '자료를 다시 확인해 주세요.', 'bad_stats');
    const q = await quoteOf(actorId, stats, account.credits);
    if (!q.eligible) return fail(c, 409, q.reason === 'oversized' ? '자료가 너무 커요. 분석 기간을 줄여 다시 산정해 주세요.' : '두 사람을 비교할 수 있는 단서가 아직 부족해요. 자료를 더 추가해 주세요.', q.reason);
    // 의뢰서에서 확인한 금액과 다르면(그 사이 무료분을 썼다) 다시 확인받는다. 유료는 확인한 요청만 진행한다
    if (q.charge > 0 && (body.confirm !== true || account.credits < q.charge || (typeof body.charge === 'number' && body.charge !== q.charge))) return x.paymentRequired(c, q.charge, account.credits);
    if (rateLimited(c.req.raw, 'kakao-case', 10)) return fail(c, 429, '조사가 너무 잦아요. 잠깐 쉬었다 해요.');
    const question = text(body.question, 200) || null;
    const call = resolveCaller(env, x.deps?.callModel);
    if (call instanceof Response) return new Response(call.body, { status: call.status, headers: { 'content-type': 'application/json; charset=utf-8' } });
    const runtime = { phase: 'REPORT_READY', auth: { logged_in: true }, quote: { verified: true, tier: q.tier, tier_price_credits: q.price, benefit_type: q.benefit, benefit_credits_applied: q.benefitApplied, final_charge_credits: q.charge }, incoming_handoff: { user_approved_question: question }, report_context: reportContext(body.id, stats, question), chat: { first_explanation_included: true } };
    const out = await callJson<SilwooReportText & { safety_type?: string }>(call, { model: env.ANTHROPIC_MODEL_CHAT || modelFor(env, 'light'), system: SILWOO_SYSTEM, user: `<runtime_context>\n${JSON.stringify(runtime)}\n</runtime_context>\n\n(앱) 리포트의 글 부분을 써 주세요.`, schema: silwooReportSchema, maxTokens: 3000 }, 'silwoo-report');
    const failed = () => c.json({ error: '조사를 마치지 못했어요. 무료분과 크레딧은 쓰지 않았어요. 다시 의뢰해 주세요.', code: 'report_failed' }, 502);
    if (out instanceof Response) return failed();
    const report: SilwooReportText = {
      finding: text(out.data.finding, 200),
      evidence: (Array.isArray(out.data.evidence) ? out.data.evidence : []).map((e) => text(e, 200)).filter(Boolean).slice(0, 2),
      answer: question ? text(out.data.answer, 400) : '',
      insight: text(out.data.insight, 300),
      alternative: text(out.data.alternative, 300),
      unknown: text(out.data.unknown, 300),
      questions: (Array.isArray(out.data.questions) ? out.data.questions : []).map((e) => text(e, 80)).filter(Boolean).slice(0, 2),
    };
    if (!report.finding || report.evidence.length < 2 || !report.insight) return failed();
    try {
      const saved = await db.transaction(async (tx) => {
        await tx.insert(actorSettings).values({ actorId }).onConflictDoNothing();
        if (q.benefit === 'free_first') {
          const used = await tx.update(actorSettings).set({ kakaoFreeUsed: true }).where(and(eq(actorSettings.actorId, actorId), eq(actorSettings.kakaoFreeUsed, false))).returning({ id: actorSettings.actorId });
          if (!used.length) throw new NeedPay();
        }
        if (q.charge > 0) {
          const paid = await tx.update(actorSettings).set({ credits: sql`${actorSettings.credits} - ${q.charge}` }).where(and(eq(actorSettings.actorId, actorId), sql`${actorSettings.credits} >= ${q.charge}`)).returning({ id: actorSettings.actorId });
          if (!paid.length) throw new NeedPay();
        }
        const [row] = await tx
          .insert(kakaoCases)
          .values({ id: body.id as string, actorId, roomRef: isUuid(body.roomRef) ? body.roomRef : null, tier: q.tier, validCount: stats.valid, benefit: q.benefit, paid: q.charge, contentEnc: sealJson(keyring, { stats, question, report, promptVersion: SILWOO_PROMPT_VERSION }, aad(body.id as string)), createdAt: now() })
          .returning();
        return row;
      });
      return c.json({ case: dto(saved), replayed: false, account: await x.accountOf(actorId) }, 201);
    } catch (e) {
      if (e instanceof NeedPay) {
        const again = await quoteOf(actorId, stats, (await x.accountOf(actorId)).credits);
        return x.paymentRequired(c, again.eligible ? again.charge : q.price, (await x.accountOf(actorId)).credits);
      }
      throw e;
    }
  });

  // 후속 채팅: 저장된 리포트의 집계값으로만 답한다. 기록 밖 질문은 서화를 한 번, 행동·답장 연습은 상담사를 권한다
  v1.post('/kakao/cases/:id/chat', async (c) => {
    const actorId = c.get('actorId');
    const body = await x.readBody(c, 20_000);
    if (body instanceof Response) return body;
    const account = await x.accountOf(actorId);
    if (!account.member) return x.loginRequired(c, SILWOO_LINES.login);
    const row = await own(actorId, c.req.param('id'));
    if (!row) return fail(c, 404, '없는 조사예요.');
    const content = text(body.content, 500);
    if (!content) return fail(c, 400, '보낼 말을 적어 주세요.');
    const confirm = body.confirm === true;
    const explain = row.paid > 0 && !row.explainUsed;
    const crisis = strongCrisis(content);
    if (crisis) return c.json({ intent: 'safety', offer: 'none', reply: withSafetyNote('고객님, 방금 하신 말이 마음에 걸려요. 지금 스스로를 해칠 생각이 드시나요?', safetyNote('crisis', 'polite', content)), charged: null, counted: null, account });
    // 지표의 뜻·세는 기준을 묻는 말: 정해 둔 설명으로 답하고 차감하지 않는다 (노션 0.2·3절)
    const definition = definitionOf(content);
    if (definition) return c.json({ intent: 'definition', offer: 'none', reply: definition, charged: null, counted: null, account });
    if (!explain && (!confirm || account.credits < KAKAO_FOLLOW_PRICE)) return x.paymentRequired(c, KAKAO_FOLLOW_PRICE, account.credits);
    if (rateLimited(c.req.raw, 'kakao-chat', 20)) return fail(c, 429, '대화가 너무 빨라요. 잠깐 쉬었다 해요.');
    const saved = contentOf(row);
    const history = (Array.isArray(body.history) ? body.history : [])
      .slice(-12)
      .flatMap((m: unknown) => {
        const o = m as { role?: unknown; content?: unknown };
        return (o?.role === 'user' || o?.role === 'assistant') && typeof o.content === 'string' && o.content.trim() ? [{ role: o.role, content: o.content.slice(0, 600) } as { role: 'user' | 'assistant'; content: string }] : [];
      });
    while (history.length && history[0].role !== 'user') history.shift();
    while (history.length && history[history.length - 1].role !== 'assistant') history.pop();
    const turns: typeof history = [];
    for (const m of history) if (!turns.length || turns[turns.length - 1].role !== m.role) turns.push(m);
    const seohwaShown = body.seohwaShown === true;
    const seohwaDeclined = body.seohwaDeclined === true;
    const counselorDeclined = body.counselorDeclined === true;
    const runtime = {
      phase: 'FOLLOWUP_CHAT',
      auth: { logged_in: true },
      report_context: { ...reportContext(row.id, saved.stats, saved.question), first_findings: saved.report },
      chat: { first_explanation_included: true, first_explanation_delivered: true, followup_turn_price_credits: KAKAO_FOLLOW_PRICE, followup_turn_authorized: true, counselor_offer_declined: counselorDeclined, seohwa_offer_allowed: !seohwaShown && !seohwaDeclined, seohwa_offer_shown: seohwaShown, seohwa_offer_declined: seohwaDeclined },
    };
    const call = resolveCaller(env, x.deps?.callModel);
    if (call instanceof Response) return new Response(call.body, { status: call.status, headers: { 'content-type': 'application/json; charset=utf-8' } });
    const out = await callJson<SilwooChatOut>(call, { model: env.ANTHROPIC_MODEL_CHAT || modelFor(env, 'light'), system: SILWOO_SYSTEM, history: turns, user: `<runtime_context>\n${JSON.stringify(runtime)}\n</runtime_context>\n\n<user_input>\n${content}\n</user_input>`, schema: silwooChatSchema, maxTokens: 1500 }, 'silwoo-chat');
    const reply = out instanceof Response ? '' : text(out.data.reply, 520);
    if (out instanceof Response || !reply) return c.json({ error: '답을 받지 못했어요. 다시 보내 주세요.', code: 'chat_failed' }, 502);
    const intent = out.data.intent_class;
    if (intent === 'safety') {
      const t = out.data.safety_type;
      const cat: Category | null = t === 'self_harm' ? 'crisis' : t === 'harm_others' ? 'harm_others' : t === 'violence' ? 'violence_victim' : null;
      return c.json({ intent, offer: 'none', reply: withSafetyNote(reply, cat ? safetyNote(cat, 'polite', content) : ''), charged: null, counted: null, account });
    }
    let offer = out.data.offer;
    if (offer === 'seohwa' && (seohwaShown || seohwaDeclined)) offer = 'none';
    if (offer === 'counselor' && counselorDeclined) offer = 'none';
    // 기록에 근거한 답(혼합 포함)만 센다. 기록 밖 질문의 소개와 상담사 추천은 무료다
    const billable = intent === 'record_grounded' || intent === 'mixed';
    try {
      const counted = await db.transaction(async (tx) => {
        if (!billable) return { kind: null, paid: 0 };
        const used = explain ? await tx.update(kakaoCases).set({ explainUsed: true }).where(and(eq(kakaoCases.id, row.id), eq(kakaoCases.explainUsed, false))).returning({ id: kakaoCases.id }) : [];
        if (used.length) return { kind: 'explain' as const, paid: 0 };
        if (!confirm) throw new NeedPay();
        const paid = await tx.update(actorSettings).set({ credits: sql`${actorSettings.credits} - ${KAKAO_FOLLOW_PRICE}` }).where(and(eq(actorSettings.actorId, actorId), sql`${actorSettings.credits} >= ${KAKAO_FOLLOW_PRICE}`)).returning({ id: actorSettings.actorId });
        if (!paid.length) throw new NeedPay();
        return { kind: 'credit' as const, paid: KAKAO_FOLLOW_PRICE };
      });
      // 짚은 단서: 기록 단서의 숫자는 집계값에 있는 것만 통과시킨다 (없는 숫자가 섞이면 그 단서를 버린다)
      const known = numbersOf(JSON.stringify(runtime.report_context));
      const clues = billable
        ? (Array.isArray(out.data.clues) ? out.data.clues : [])
            .map((k) => ({ kind: k?.kind === 'guess' ? ('guess' as const) : ('record' as const), text: text(k?.text, 60) }))
            .filter((k) => k.text && (k.kind === 'guess' || numbersOf(k.text).every((n) => known.includes(n))))
            .slice(0, 3)
        : [];
      const topics = (Array.isArray(out.data.next_topics) ? out.data.next_topics : []).map((t) => text(t, 40)).filter((t) => t && t !== content).slice(0, 2);
      return c.json({ intent, remaining: out.data.remaining_intent, offer, reply, clues, topics, charged: counted.paid, counted: counted.kind, account: await x.accountOf(actorId) });
    } catch (e) {
      if (e instanceof NeedPay) return x.paymentRequired(c, KAKAO_FOLLOW_PRICE, (await x.accountOf(actorId)).credits);
      throw e;
    }
  });
}
