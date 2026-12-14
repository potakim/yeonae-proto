/**
 * 상담 기억의 화면 쪽 연결. 서버 저장이 켜져 있을 때만 동작한다(서버가 없으면 기억을 만들지 않는다).
 * 사본을 메모리에만 둔다 — 기억 내용은 이 기기의 저장소에 따로 남기지 않는다.
 */
import { useSyncExternalStore } from 'react';
import type { SessionStore } from './sessions/store';
import { getSettings } from './settings-client';
import type { MemoryItem } from './memory';

type Feature = <T>(method: 'GET' | 'POST' | 'PUT' | 'DELETE', path: string, body?: unknown) => Promise<T> | null;
const featureOf = (store: SessionStore): Feature | null => {
  const f = (store as { feature?: Feature }).feature;
  return typeof f === 'function' ? f.bind(store) : null;
};
let items: MemoryItem[] = [];
const subs = new Set<() => void>();
const set = (next: MemoryItem[]) => {
  items = next;
  subs.forEach((f) => f());
};
export const useMemories = (): MemoryItem[] =>
  useSyncExternalStore(
    (f) => (subs.add(f), () => void subs.delete(f)),
    () => items,
    () => items,
  );
export const clearMemories = () => set([]);
/** 지금 가진 사본에 이 캐릭터의 기억이 있는가 (상담 기억이 꺼져 있으면 사본이 비어 있다) */
export const hasMemoryOf = (character: string): boolean => getSettings().memory.on && items.some((m) => m.character === character);

export async function syncMemories(store: SessionStore): Promise<MemoryItem[]> {
  if (!getSettings().memory.on) {
    set([]);
    return items;
  }
  try {
    const r = await featureOf(store)?.<{ items: MemoryItem[] }>('GET', '/v1/memories');
    if (r) set(Array.isArray(r.items) ? r.items : []);
  } catch {
    /* 닿지 않으면 사본 유지 */
  }
  return items;
}
/**
 * 서버에 대화를 저장하지 않는 방(서화 등)의 기억 갱신. 켜져 있고, 켠 뒤에 시작한 방일 때만 보낸다 (동의 전 대화를 소급하지 않는다).
 * firstUserAt: 그 방에서 처음 보낸 말의 시각. 모르면(예전 방) 보내지 않는다.
 */
export function rememberRoom(store: SessionStore, roomId: string, character: string, memo: { situation?: string; concern?: string }, firstUserAt: number | undefined): void {
  const m = getSettings().memory;
  if (!m.on || !m.onAt || !firstUserAt || firstUserAt < m.onAt || !memo.concern) return;
  void featureOf(store)
    ?.('PUT', `/v1/memories/room/${roomId}`, { character, situation: memo.situation, concern: memo.concern })
    ?.then(() => syncMemories(store))
    .catch(() => {});
}
export async function editMemory(store: SessionStore, id: string, summary: string): Promise<void> {
  const r = await featureOf(store)?.<{ items: MemoryItem[] }>('PUT', `/v1/memories/${id}`, { summary });
  if (r) set(r.items);
}
export async function deleteMemory(store: SessionStore, id: string): Promise<void> {
  await featureOf(store)?.('DELETE', `/v1/memories/${id}`);
  set(items.filter((x) => x.id !== id));
}
/** 다른 캐릭터와 새 상담을 시작할 때 참고로 넘길 직전 상담의 요약 한 줄 (무료 범위: 직전 상담의 주제·핵심 요약). 없으면 null */
export const latestMemoryFact = (exceptRoom?: string): string | null => {
  void exceptRoom;
  return getSettings().memory.on && items[0] ? `[지난 고민] ${items[0].summary}`.slice(0, 60) : null;
};
