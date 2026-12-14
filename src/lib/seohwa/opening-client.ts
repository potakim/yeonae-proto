/** 서화 첫마디와 달 인사를 서버에서 받는다. 서버가 없거나 실패하면 null — 화면은 첫마디만 쓴다 (달 문구만 생략) */
import type { SessionStore } from '../sessions/store';

type Feature = <T>(method: 'GET' | 'POST', path: string, body?: unknown) => Promise<T> | null;

/** question: 상담 기억으로 확인된 주제가 있을 때의 재방문 질문 (없으면 null → 화면의 기본 질문) */
export async function fetchOpening(store: SessionStore, visit: 'first' | 'return', branch: string | null, roomId?: string, fresh = false): Promise<{ lines: string[]; question: string | null; topic: string | null } | null> {
  const f = (store as { feature?: Feature }).feature;
  if (typeof f !== 'function') return null;
  try {
    const r = await f.call(store, 'GET', `/v1/seohwa/opening?visit=${visit}${branch ? `&branch=${encodeURIComponent(branch)}` : ''}${roomId ? `&room=${roomId}` : ''}${fresh ? '&fresh=1' : ''}`);
    const lines = (r as { lines?: unknown } | null)?.lines;
    const question = (r as { question?: unknown } | null)?.question;
    const topic = (r as { topic?: unknown } | null)?.topic;
    return Array.isArray(lines) && lines.length > 0 && lines.every((x) => typeof x === 'string') ? { lines: lines as string[], question: typeof question === 'string' && question ? question : null, topic: typeof topic === 'string' && topic ? topic : null } : null;
  } catch {
    return null;
  }
}

/** 방마다 처음 보여 준 인사를 기억한다 — 다시 열어도 그날의 달 문구가 바뀌지 않게 */
const KEY = 'yeonae.seohwa.opening';
const readAll = (): Record<string, string[]> => {
  try {
    const v = JSON.parse(localStorage.getItem(KEY) ?? '{}') as Record<string, string[]>;
    return v && typeof v === 'object' ? v : {};
  } catch {
    return {};
  }
};
export const savedOpening = (roomId: string): string[] | null => readAll()[roomId] ?? null;
export function saveOpening(roomId: string, lines: string[]): void {
  try {
    const all = readAll();
    all[roomId] = lines;
    const keys = Object.keys(all);
    for (const k of keys.slice(0, Math.max(0, keys.length - 40))) delete all[k]; // 오래된 방부터 정리
    localStorage.setItem(KEY, JSON.stringify(all));
  } catch {
    /* 저장이 막힌 환경 */
  }
}
