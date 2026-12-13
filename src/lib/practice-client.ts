/** 비로그인 연습 체험의 남은 횟수와 무료 조언 (서버가 알려 준 값의 사본). 모르면 null */
import { useSyncExternalStore } from 'react';

export interface PracticeUsage {
  left: number;
  /** 남은 무료 조언 */
  advice: number | null;
}
let usage: PracticeUsage | null = null;
const subs = new Set<() => void>();
export function setPracticeUsage(next: { left: number; advice?: number }): void {
  usage = { left: next.left, advice: typeof next.advice === 'number' ? next.advice : (usage?.advice ?? null) };
  subs.forEach((f) => f());
}
export const usePracticeUsage = (): PracticeUsage | null =>
  useSyncExternalStore(
    (f) => (subs.add(f), () => void subs.delete(f)),
    () => usage,
    () => usage,
  );
