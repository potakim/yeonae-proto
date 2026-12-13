/** 비로그인 연습 체험의 남은 횟수 (서버가 알려 준 값의 사본). 모르면 null */
import { useSyncExternalStore } from 'react';

let left: number | null = null;
const subs = new Set<() => void>();
export function setPracticeTrial(n: number): void {
  left = n;
  subs.forEach((f) => f());
}
export const usePracticeTrial = (): number | null =>
  useSyncExternalStore(
    (f) => (subs.add(f), () => void subs.delete(f)),
    () => left,
    () => left,
  );
