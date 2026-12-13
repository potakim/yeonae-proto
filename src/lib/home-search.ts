/**
 * 홈 검색 (9차 리뷰 12) — 입력한 단어와 맞는 상담사·고민 주제만 남긴다.
 * 이름·소개·하는 일·분류·프로필 질문을 본다. 검색어를 지우면 원래 목록으로 돌아간다.
 */
import { CATEGORY_LABEL, SECTIONS, nameOf, type Character } from '../data/characters';
import { CONCERN_TOPICS } from '../data/concerns';

const norm = (s: string) => s.toLowerCase().replace(/\s+/g, '');

export interface HomeSearchResult {
  characters: Character[];
  concerns: string[];
}

export function searchHome(query: string, characters: Character[], hub: '형' | '언니' | null): HomeSearchResult {
  const q = norm(query);
  if (!q) return { characters: [], concerns: [] };
  const hay = (c: Character) =>
    norm(
      [
        nameOf(c, hub),
        c.name,
        c.tagline,
        c.roleLine,
        CATEGORY_LABEL[c.category],
        SECTIONS.find((s) => s.key === c.category)?.title ?? '',
        ...(c.does ?? []),
        ...(c.chips ?? []),
        ...(c.asks ?? []).map((a) => a.label),
      ].join(' '),
    );
  return {
    characters: characters.filter((c) => hay(c).includes(q)),
    concerns: CONCERN_TOPICS.flatMap((t) => (norm(t.topic).includes(q) ? t.items : t.items.filter((x) => norm(x).includes(q)))),
  };
}
