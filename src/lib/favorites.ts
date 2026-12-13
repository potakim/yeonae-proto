import { useCallback, useState } from 'react';

// 즐겨찾기 (화면설계서 v0.2 §4.1). 프로토타입은 localStorage, 실서비스는 favorites 테이블.
const KEY = 'yeonae.favorites';
const DEFAULT: string[] | null = null; // 한 번도 고른 적 없으면 null

function read(): string[] | null {
  try {
    const v = JSON.parse(localStorage.getItem(KEY) ?? 'null');
    return Array.isArray(v) ? v : DEFAULT;
  } catch {
    return DEFAULT;
  }
}

/** 처음에는 즐겨찾기가 비어 있다 (성별을 묻지 않으므로 기본으로 고정하는 상담사가 없다 — 노션 최종기획안 1.1) */
export function useFavorites() {
  const [stored, setStored] = useState<string[] | null>(read);
  const ids = stored ?? [];
  const toggle = useCallback(
    (id: string) => {
      setStored((prev) => {
        const cur = prev ?? [];
        const next = cur.includes(id) ? cur.filter((x) => x !== id) : [...cur, id].slice(-5);
        try {
          localStorage.setItem(KEY, JSON.stringify(next));
        } catch {
          /* ignore */
        }
        return next;
      });
    },
    [],
  );
  return { ids, toggle, has: (id: string) => ids.includes(id) };
}
