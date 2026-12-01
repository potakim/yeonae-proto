import { useEffect, useRef } from 'react';

/**
 * Esc 한 번에 지금 열린 화면 한 겹만 닫는다 (9차 리뷰 17).
 * active 가 false 면 듣지 않는다 — 위에 다른 시트가 열려 있을 때 아래 화면까지 닫히지 않게.
 */
export function useEscape(active: boolean, onEscape: () => void): void {
  const fn = useRef(onEscape);
  useEffect(() => {
    fn.current = onEscape;
  });
  useEffect(() => {
    if (!active) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || e.defaultPrevented || e.isComposing) return;
      e.preventDefault();
      fn.current();
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [active]);
}
