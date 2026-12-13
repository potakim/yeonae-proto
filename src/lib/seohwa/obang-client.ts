/**
 * 오방기 상태 조회·확정. 서버 저장이 켜져 있으면 서버가 하루 한 번과 색을 확정한다.
 * 서버가 없는 곳(로컬 미리보기)에서는 이 기기에 저장한다 — 이 경우 한도는 보장되지 않는다.
 */
import type { SessionStore } from '../sessions/store';
import { OBANG_COLORS, isObangColor, kstDate, type ObangResult, type ObangStatus } from './obang';

const LOCAL_KEY = 'yeonae.obang.v1';
type Feature = <T>(method: 'GET' | 'POST', path: string, body?: unknown) => Promise<T> | null;
const featureOf = (store: SessionStore): Feature | null => {
  const f = (store as { feature?: Feature }).feature;
  return typeof f === 'function' ? f.bind(store) : null;
};

function localToday(now: number): ObangResult | null {
  try {
    const v = JSON.parse(localStorage.getItem(LOCAL_KEY) ?? 'null') as Partial<ObangResult> | null;
    return v && v.date === kstDate(now) && isObangColor(v.color) && typeof v.slot === 'number' ? { color: v.color, slot: v.slot, date: v.date } : null;
  } catch {
    return null;
  }
}
/** 방 ID 로 정하는 배정값 0~99 (서버 없는 환경용. 서버가 있으면 서버 값이 기준) */
const localAssigned = (entryId: string) => [...entryId].reduce((h, ch) => (h * 31 + ch.charCodeAt(0)) >>> 0, 7) % 100;

export async function obangStatus(store: SessionStore, entryId: string, now = Date.now()): Promise<ObangStatus> {
  const remote = featureOf(store)?.<ObangStatus>('GET', `/v1/seohwa/obang?entry=${encodeURIComponent(entryId)}`);
  if (remote) return remote;
  const today = localToday(now);
  return { today, offer: !today && localAssigned(entryId) < 30 };
}

export async function obangConfirm(store: SessionStore, slot: number, now = Date.now()): Promise<{ result: ObangResult; existing: boolean }> {
  const remote = featureOf(store)?.<{ result: ObangResult; existing: boolean }>('POST', '/v1/seohwa/obang', { slot });
  if (remote) return remote;
  const had = localToday(now);
  if (had) return { result: had, existing: true };
  const result: ObangResult = { color: OBANG_COLORS[Math.floor(Math.random() * OBANG_COLORS.length)], slot, date: kstDate(now) };
  try {
    localStorage.setItem(LOCAL_KEY, JSON.stringify(result));
  } catch {
    /* 저장이 막힌 환경 */
  }
  return { result, existing: false };
}
