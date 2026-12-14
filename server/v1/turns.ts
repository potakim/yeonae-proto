/**
 * 일반 상담 턴 집계 (노션 일반 연애상담 BM 2.1~2.3, 최종기획안 1.2·1.3).
 *  - 비로그인: 상담사 4명 공용 5턴. 처음 답을 받은 상담사에서 다른 상담사로 한 번만 옮길 수 있다 (원래 상담사로 돌아가는 것도 두 번째 변경이다).
 *  - 회원: 그 상담사 전용 4턴 → 오늘의 공용 3턴(가입 다음 날부터, 자정에 만료) → 최초 공용 3턴 → 1턴 1크레딧.
 *    박소영·이성현의 연습방은 담당 상담사의 전용분을 함께 쓴다.
 *  - 답변이 정상 저장되는 트랜잭션에서만 1턴을 쓴다. 실패·재시도·안전 대화·답 없는 전송은 쓰지 않는다.
 * 쓰는 순서(전용 → 일일 → 최초 공용 → 크레딧)는 노션에 없어 앱이 정했다: 만료되는 것을 먼저 쓴다.
 */
import { and, eq, sql } from 'drizzle-orm';
import { TURNS } from '../../src/data/pricing.js';
import { kstDate } from '../../src/lib/seohwa/obang.js';
import type { Db } from '../db/client.js';
import { actorSettings, counselorTurns } from '../db/schema.js';

type Tx = Parameters<Parameters<Db['transaction']>[0]>[0];
export type TurnSource = 'anon' | 'dedicated' | 'daily' | 'shared' | 'credit';
export interface TurnSummary {
  member: boolean;
  /** 이 상담사 방에서 지금 무료로 쓸 수 있는 턴 */
  left: number;
  /** 회원: 전용·오늘·최초 공용의 잔여 */
  dedicated?: number;
  daily?: number;
  shared?: number;
  /** 비로그인: 상담사 변경을 아직 쓸 수 있는가, 지금 이어 갈 수 있는 상담사 */
  canSwitch?: boolean;
  counselor?: string | null;
  credits: number;
}
export type TurnQuote = { ok: true; source: TurnSource } | { ok: false; reason: 'login' | 'pay'; price: number; credits: number };

export function createTurns(db: Db, now: () => Date) {
  const row = async (actorId: string, q: Db | Tx = db) => (await q.select().from(actorSettings).where(eq(actorSettings.actorId, actorId)))[0];
  const usedOf = async (actorId: string, character: string, q: Db | Tx = db) => (await q.select().from(counselorTurns).where(and(eq(counselorTurns.actorId, actorId), eq(counselorTurns.character, character))))[0]?.used ?? 0;
  const today = () => kstDate(now());
  /** 비로그인: 이 상담사와 이어 갈 수 있는가 (첫 상담사, 또는 한 번 옮긴 상담사) */
  const anonAllowed = (s: { anonFirst: string | null; anonSecond: string | null } | undefined, character: string) => !s?.anonFirst || (s.anonSecond ? s.anonSecond === character : true);

  async function summary(actorId: string, character: string, member: boolean): Promise<TurnSummary> {
    const s = await row(actorId);
    const credits = s?.credits ?? 0;
    if (!member) {
      const left = anonAllowed(s, character) ? Math.max(0, TURNS.anon - (s?.anonTurns ?? 0)) : 0;
      return { member, left, canSwitch: !!s?.anonFirst && !s.anonSecond, counselor: s?.anonSecond ?? s?.anonFirst ?? null, credits };
    }
    const dedicated = Math.max(0, TURNS.dedicated - (await usedOf(actorId, character)));
    const daily = s?.memberSince && today() > s.memberSince ? Math.max(0, TURNS.daily - (s.dailyDate === today() ? s.dailyUsed : 0)) : 0;
    const shared = Math.max(0, TURNS.shared - (s?.sharedUsed ?? 0));
    return { member, left: dedicated + daily + shared, dedicated, daily, shared, credits };
  }

  /** 답을 만들기 전에 본다: 쓸 수 있는 혜택이 있는가. 없으면 로그인 안내(비로그인) 또는 1크레딧 확인(회원) */
  async function quote(actorId: string, character: string, member: boolean): Promise<TurnQuote> {
    const sum = await summary(actorId, character, member);
    if (!member) return sum.left > 0 ? { ok: true, source: 'anon' } : { ok: false, reason: 'login', price: TURNS.price, credits: sum.credits };
    // 만료가 가까운 것부터: 오늘의 공용분(자정에 사라진다) → 전용 최초분 → 공용 최초분 (노션 유료 상품 BM 6절·10.1)
    if (sum.daily) return { ok: true, source: 'daily' };
    if (sum.dedicated) return { ok: true, source: 'dedicated' };
    if (sum.shared) return { ok: true, source: 'shared' };
    return { ok: false, reason: 'pay', price: TURNS.price, credits: sum.credits };
  }

  /** 답변이 저장되는 트랜잭션 안에서 1턴을 쓴다. 쓴 혜택을 돌려준다. 쓸 것이 없으면 null (크레딧은 confirm 일 때만) */
  async function spend(tx: Tx, actorId: string, character: string, member: boolean, confirm: boolean): Promise<TurnSource | null> {
    await tx.insert(actorSettings).values({ actorId }).onConflictDoNothing();
    const hit = async (set: Record<string, unknown>, where: ReturnType<typeof sql>) => (await tx.update(actorSettings).set(set).where(and(eq(actorSettings.actorId, actorId), where)).returning({ id: actorSettings.actorId })).length > 0;
    if (!member) {
      const s = await row(actorId, tx);
      if (!anonAllowed(s, character)) return null;
      const ok = await hit(
        { anonTurns: sql`${actorSettings.anonTurns} + 1`, ...(!s?.anonFirst ? { anonFirst: character } : s.anonFirst !== character && !s.anonSecond ? { anonSecond: character } : {}) },
        sql`${actorSettings.anonTurns} < ${TURNS.anon}`,
      );
      return ok ? 'anon' : null;
    }
    const d = today();
    // 날짜가 바뀌었으면 오늘 것으로 새로 센다 (어제 남은 것은 넘어오지 않는다)
    await tx.update(actorSettings).set({ dailyDate: d, dailyUsed: 0 }).where(and(eq(actorSettings.actorId, actorId), sql`${actorSettings.dailyDate} is distinct from ${d}`));
    // 만료가 가까운 것부터 쓴다: 오늘의 공용분 → 전용 최초분 → 공용 최초분. 가입 당일에는 오늘의 공용분이 없어 전용분부터 쓴다
    if (await hit({ dailyUsed: sql`${actorSettings.dailyUsed} + 1` }, sql`${actorSettings.memberSince} is not null and ${actorSettings.memberSince} < ${d} and ${actorSettings.dailyUsed} < ${TURNS.daily}`)) return 'daily';
    await tx.insert(counselorTurns).values({ actorId, character, used: 0 }).onConflictDoNothing();
    const own = await tx.update(counselorTurns).set({ used: sql`${counselorTurns.used} + 1` }).where(and(eq(counselorTurns.actorId, actorId), eq(counselorTurns.character, character), sql`${counselorTurns.used} < ${TURNS.dedicated}`)).returning({ used: counselorTurns.used });
    if (own.length) return 'dedicated';
    if (await hit({ sharedUsed: sql`${actorSettings.sharedUsed} + 1` }, sql`${actorSettings.sharedUsed} < ${TURNS.shared}`)) return 'shared';
    if (confirm && (await hit({ credits: sql`${actorSettings.credits} - ${TURNS.price}` }, sql`${actorSettings.credits} >= ${TURNS.price}`))) return 'credit';
    return null;
  }

  /** 회원이 된 날을 한 번만 적는다 (일일 지급의 기준) */
  const markMember = (actorId: string) => db.update(actorSettings).set({ memberSince: today() }).where(and(eq(actorSettings.actorId, actorId), sql`${actorSettings.memberSince} is null`));

  return { summary, quote, spend, markMember };
}
