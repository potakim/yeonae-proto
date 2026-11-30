/**
 * 이번 턴에 보낼 참고 사례 고르기 (노션 ver.2 「개발 전달 메모」).
 *
 * 한 턴에 0개 또는 1개만 고른다. 애매하면 0개다 — 사례 없이도 캐릭터는 바로 답할 수 있다.
 *  ① 현재 위험, "그냥 들어줘", 좋은 소식·후일담, 너무 짧은 말 → 0개
 *  ② 예고한 이야기를 다시 청하면 → 예고했던 바로 그 사례
 *  ③ 감사·작별 → 직전에 골랐지만 쓰지 않은 사례(예고·한 장면 후보). 없으면 0개
 *  ④ 고민 버튼에 연결된 id 가 있으면 그 사례 (첫 발화에서만)
 *  ⑤ 자유 입력: 이번 발화(+직전 발화)를 situation·example_input 과 글자 2-gram 으로 대조.
 *     1등 점수가 낮거나 2등과 비슷하면 0개
 *
 * 프로토타입의 1차 구현이다. 실서비스는 임베딩 검색이나 경량 모델 분류로 바꿀 수 있고,
 * 그때도 이 함수의 입출력(사례 id 0~1개)은 그대로 둔다.
 */
import type { Episode, EpisodeState } from './types.js';

export type PickReason = 'resume' | 'closing' | 'pinned' | 'match';
export interface Pick {
  episode: Episode;
  reason: PickReason;
  score?: number;
}

/** 해결책·사례 없이 들어 주기만 바라는 말 */
const LISTEN_ONLY = /(그냥|조언\s*말고|해결책\s*말고|얘기만|말만)\s*.{0,6}들어\s*(줘|주|달)|들어만\s*(줘|주)|조언은?\s*(됐|필요\s*없|안\s*해도)/;
/** 보낼 문장만 달라는 말 — 사례를 붙이면 "한 줄만"이 깨진다 */
const LINE_ONLY = /(한\s*(줄|문장)만|문장만|그\s*말만|긴\s*얘기\s*말고)/;
/** 좋은 소식·가벼운 후일담 */
const GOOD_NEWS = /(ㅋㅋ|ㅎㅎ).{0,30}(왔어|했어|됐어|붙었어|받았어|만났어)|먼저\s*(전화|연락|톡).{0,6}(왔|했)어|(붙었|합격했|화해했|잘\s*됐|잘\s*풀렸)어/;
/** 감사 — 조언 뒤의 짧은 인사 */
export const THANKS = /^(.{0,12})(고마워|고맙|감사|땡큐)(.{0,12})$/;
/** 대화를 마치겠다는 말 */
export const GOODBYE = /(자러\s*갈|잘게|이만\s*(갈|할)|여기까지\s*할|그만\s*할게|다음에\s*(또\s*)?(올게|얘기)|나\s*갈게|들어가\s*볼게)/;
/** 예고한 이야기를 다시 청함 */
export const RESUME = /(그때|아까|지난번|저번).{0,14}(얘기|이야기)|예고한\s*(얘기|이야기)|(얘기|이야기).{0,8}(뭐였|들려\s*줘|해\s*줘|마저)/;
/** 캐릭터 자기 얘기를 거절함 */
export const NO_STORY = /(네|니|너|소영\s*씨|성현이?|고은이?|기훈이?\s*형?)\s*(얘기|이야기)는?\s*(됐|괜찮|안\s*해도|말고)/;
/** 답장 자체를 원치 않음 — 서버가 모델을 부르지 않고 조용히 끝낸다 */
export const NO_REPLY = /(답장|대답|답)\s*(은|는)?\s*(하지\s*마|안\s*해도\s*돼|보내지\s*마|필요\s*없어)/;

const norm = (s: string) => s.replace(/[①-⑳㉑-㉟]/g, '').replace(/[^가-힣a-zA-Z0-9]/g, '');
function grams(s: string): Set<string> {
  const t = norm(s);
  const out = new Set<string>();
  for (let i = 0; i < t.length - 1; i++) out.add(t.slice(i, i + 2));
  return out;
}

interface Indexed {
  ep: Episode;
  g: Set<string>;
}
const cache = new WeakMap<Episode[], { items: Indexed[]; idf: Map<string, number> }>();
function index(episodes: Episode[]) {
  let hit = cache.get(episodes);
  if (!hit) {
    const items = episodes.map((ep) => ({ ep, g: grams(`${ep.situation} ${ep.example_input}`) }));
    const df = new Map<string, number>();
    for (const it of items) for (const g of it.g) df.set(g, (df.get(g) ?? 0) + 1);
    const idf = new Map<string, number>();
    for (const [g, n] of df) idf.set(g, Math.log(1 + items.length / n));
    hit = { items, idf };
    cache.set(episodes, hit);
  }
  return hit;
}

/** 자유 입력 점수 — 겹친 2-gram 의 idf 합을 발화 쪽 idf 합으로 나눈 값(0~1). 직전 발화는 절반만 반영 */
export function scoreEpisodes(episodes: Episode[], userText: string, prevUserText = ''): { id: string; score: number }[] {
  const { items, idf } = index(episodes);
  const now = grams(userText);
  const prev = grams(prevUserText);
  // 원고에 없는 2-gram 도 분모에는 넣는다 (무관한 말일수록 점수가 내려가게)
  const unseen = Math.log(1 + items.length);
  const w = (g: string) => idf.get(g) ?? unseen;
  let total = 0;
  for (const g of now) total += w(g);
  for (const g of prev) if (!now.has(g)) total += 0.5 * w(g);
  if (total <= 0) return [];
  return items
    .map(({ ep, g }) => {
      let s = 0;
      for (const x of now) if (g.has(x)) s += w(x);
      for (const x of prev) if (!now.has(x) && g.has(x)) s += 0.5 * w(x);
      return { id: ep.id, score: s / total };
    })
    .sort((a, b) => b.score - a.score);
}

export const MATCH_MIN = 0.22; // 이보다 낮으면 관련성이 약하다고 본다
export const MATCH_MARGIN = 1.15; // 1등이 2등보다 이만큼은 앞서야 한다 (비슷하면 0개)

export interface SelectInput {
  userText: string;
  prevUserText?: string;
  /** 고민 버튼에 연결된 사례 id (첫 발화에서만 보낸다) */
  pinnedId?: string | null;
  state: EpisodeState;
  /** 현재 위험 신호 (서버 규칙이 잡은 경우) */
  risk?: boolean;
}

export function selectEpisode(episodes: Episode[], input: SelectInput): Pick | null {
  const text = input.userText.trim();
  const byId = (id: string | null | undefined) => (id ? (episodes.find((e) => e.id === id) ?? null) : null);
  const told = new Set(input.state.told);
  if (input.risk) return null;

  // ② 예고한 이야기를 다시 청함 → 가장 최근에 예고한 그 사례
  if (RESUME.test(text)) {
    const id = [...input.state.teased].reverse().find((t) => !told.has(t));
    const ep = byId(id);
    return ep ? { episode: ep, reason: 'resume' } : null;
  }
  // ③ 감사·작별 → 직전에 골랐지만 쓰지 않은 사례만. 자기 얘기를 거절했으면 없음
  if (NO_STORY.test(text)) return null;
  if (GOODBYE.test(text) || THANKS.test(text)) {
    const ep = byId(input.state.pending);
    return ep && !told.has(ep.id) && !input.state.teased.includes(ep.id) ? { episode: ep, reason: 'closing' } : null;
  }
  // ① 사례 없이 답할 턴
  if (LISTEN_ONLY.test(text) || LINE_ONLY.test(text) || GOOD_NEWS.test(text)) return null;
  // ④ 고민 버튼
  const pinned = byId(input.pinnedId);
  if (pinned && !told.has(pinned.id)) return { episode: pinned, reason: 'pinned' };
  // ⑤ 자유 입력
  if (norm(text).length < 8) return null;
  const ranked = scoreEpisodes(episodes, text, input.prevUserText).filter((r) => !told.has(r.id));
  const [first, second] = ranked;
  if (!first || first.score < MATCH_MIN) return null;
  if (second && first.score < second.score * MATCH_MARGIN) return null;
  const ep = byId(first.id);
  return ep ? { episode: ep, reason: 'match', score: first.score } : null;
}

/** 브라우저가 보낸 사례 상태 정리 — 이 캐릭터의 id 만 남긴다 */
export function sanitizeEpisodeState(v: unknown, episodes: Episode[]): EpisodeState {
  const ids = new Set(episodes.map((e) => e.id));
  const o = (v && typeof v === 'object' ? v : {}) as Record<string, unknown>;
  const list = (x: unknown) => (Array.isArray(x) ? [...new Set(x.filter((i): i is string => typeof i === 'string' && ids.has(i)))].slice(-48) : []);
  return { teased: list(o.teased), told: list(o.told), pending: typeof o.pending === 'string' && ids.has(o.pending) ? o.pending : null };
}

/** 모델이 보고한 사용 여부를 반영해 다음 상태를 만든다. 선택만 된 사례는 미사용(pending)이다 */
export function nextEpisodeState(state: EpisodeState, picked: Episode | null, use: 'none' | 'teased' | 'told'): EpisodeState {
  if (!picked) return state;
  const add = (list: string[], id: string) => (list.includes(id) ? list : [...list, id]);
  if (use === 'told') return { teased: state.teased, told: add(state.told, picked.id), pending: state.pending === picked.id ? null : state.pending };
  if (use === 'teased') return { teased: add(state.teased, picked.id), told: state.told, pending: state.pending === picked.id ? null : state.pending };
  return { ...state, pending: picked.id };
}
