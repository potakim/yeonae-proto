/**
 * 이용자 설정 — 상담 기억(노션 최종기획안 1.9.1)과 캐릭터별 선톡 받기(1.9.3).
 * 서버 저장이 켜져 있으면 서버가 기준이고, 이 기기에는 화면용 사본만 둔다. 서버가 없으면 이 기기에만 저장한다.
 * 상담 기억은 지금 '설정과 노출 여부'만 저장한다. 요약을 만들고 쓰는 일은 아직 없다.
 */
import { useSyncExternalStore } from 'react';
import type { SessionStore } from './sessions/store';

export interface Settings {
  /** onAt: 이 기기에서 켜짐을 처음 확인한 시각(ms). 그 뒤에 시작한 상담만 기억으로 만든다 */
  memory: { shown: boolean; on: boolean; onAt?: number };
  /** 저장된 캐릭터만 들어 있다. 없으면 켜짐 */
  proactive: Record<string, boolean>;
}
const KEY = 'yeonae.settings.v1';
const EMPTY: Settings = { memory: { shown: false, on: false }, proactive: {} };

type Feature = <T>(method: 'GET' | 'POST' | 'PUT', path: string, body?: unknown) => Promise<T> | null;
const featureOf = (store: SessionStore): Feature | null => {
  const f = (store as { feature?: Feature }).feature;
  return typeof f === 'function' ? f.bind(store) : null;
};

let cache: Settings | null = null;
const subs = new Set<() => void>();
const read = (): Settings => {
  if (cache) return cache;
  try {
    const v = JSON.parse(localStorage.getItem(KEY) ?? 'null') as Partial<Settings> | null;
    cache = v && typeof v === 'object' ? { memory: { shown: !!v.memory?.shown, on: !!v.memory?.on, ...(v.memory?.on && typeof v.memory.onAt === 'number' ? { onAt: v.memory.onAt } : {}) }, proactive: { ...(v.proactive ?? {}) } } : EMPTY;
  } catch {
    cache = EMPTY;
  }
  return cache;
};
const write = (next: Settings) => {
  cache = next;
  try {
    localStorage.setItem(KEY, JSON.stringify(next));
  } catch {
    /* 저장이 막힌 환경 */
  }
  subs.forEach((f) => f());
};

export const getSettings = read;
export function useSettings(): Settings {
  return useSyncExternalStore(
    (f) => (subs.add(f), () => void subs.delete(f)),
    read,
    () => EMPTY,
  );
}
/** 내 데이터 삭제 때 이 기기의 사본도 지운다 */
export function clearSettings(): void {
  cache = EMPTY;
  try {
    localStorage.removeItem(KEY);
  } catch {
    /* ignore */
  }
  subs.forEach((f) => f());
}

/** 서버 값으로 이 기기의 사본을 맞춘다 (앱을 열 때·설정 화면을 열 때). 실패하면 사본을 그대로 쓴다 */
export async function syncSettings(store: SessionStore): Promise<Settings> {
  try {
    const remote = await featureOf(store)?.<Settings>('GET', '/v1/settings');
    // 다른 기기에서 켰으면 이 기기에서는 지금부터 시작한 상담만 기억한다
    if (remote) write({ memory: { shown: !!remote.memory?.shown, on: !!remote.memory?.on, ...(remote.memory?.on ? { onAt: read().memory.onAt ?? Date.now() } : {}) }, proactive: { ...(remote.proactive ?? {}) } });
  } catch {
    /* 서버에 닿지 않으면 사본 유지 */
  }
  return read();
}

/**
 * 상담 기억 시트를 지금 보여 줘야 하는지. 서버가 최초 노출을 선점하므로 동시에 여러 번 보내도 한 번만 true 다.
 * 확인에 실패하면 시트 없이 보낸다 (기억은 꺼진 채) — 시트가 전송을 막지 않게.
 */
export async function claimMemorySheet(store: SessionStore): Promise<boolean> {
  const s = read();
  if (s.memory.shown) return false;
  let first = true;
  try {
    const remote = await featureOf(store)?.<{ first: boolean }>('POST', '/v1/settings/memory-sheet');
    if (remote) first = remote.first;
  } catch {
    return false;
  }
  write({ ...read(), memory: { ...read().memory, shown: true } });
  return first;
}

/** 상담 기억 켜기·끄기. 저장에 실패하면 이전 값으로 되돌리고 오류를 던진다 */
export async function setMemory(store: SessionStore, on: boolean): Promise<void> {
  const before = read();
  write({ ...before, memory: { shown: true, on, ...(on ? { onAt: before.memory.on && before.memory.onAt ? before.memory.onAt : Date.now() } : {}) } });
  try {
    await featureOf(store)?.('PUT', '/v1/settings/memory', { on });
  } catch (e) {
    write(before);
    throw e;
  }
}

export const proactiveOf = (s: Settings, character: string): boolean => s.proactive[character] ?? true;
/** 이 캐릭터의 선톡 받기. 전환 즉시 저장하고, 실패하면 이전 상태로 되돌린다 */
export async function setProactive(store: SessionStore, character: string, on: boolean): Promise<void> {
  const before = read();
  write({ ...before, proactive: { ...before.proactive, [character]: on } });
  try {
    await featureOf(store)?.('PUT', `/v1/characters/${encodeURIComponent(character)}/proactive`, { on });
  } catch (e) {
    write(before);
    throw e;
  }
}
