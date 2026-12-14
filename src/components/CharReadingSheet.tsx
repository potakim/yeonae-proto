import readings from '../data/seohwa/char-readings.json';
import type { PillarKey } from '../lib/saju';

/** 원국의 한 칸 */
export interface ChartCell {
  pillar: PillarKey;
  row: 'stem' | 'branch';
  hanja: string;
}
type Entry = { ko: string; name: string; common: string; positions: Record<string, string> };
const STEMS = readings.stems as Record<string, Entry>;
const BRANCHES = readings.branches as Record<string, Entry>;
const POS: Record<PillarKey, [string, string]> = { hour: ['시간', '시지'], day: ['일간', '일지'], month: ['월간', '월지'], year: ['연간', '연지'] };

/** 칸의 자리 이름 (연간·월지 등) */
export const positionOf = (c: ChartCell): string => POS[c.pillar][c.row === 'stem' ? 0 : 1];
/** 한자로 문구를 찾는다 (辛·申처럼 발음이 같은 글자를 구분). 없으면 null — 다른 자리 문구로 대신하지 않는다 */
export function readingOf(c: ChartCell): { entry: Entry; position: string; text: string } | null {
  const entry = (c.row === 'stem' ? STEMS : BRANCHES)[c.hanja];
  const position = positionOf(c);
  const text = entry?.positions[position];
  return entry && text ? { entry, position, text } : null;
}
/**
 * 자리별 추천 질문 — 노션 서화 3절 「여덟 칸별 노출 예시」의 문장 그대로다.
 * 노션에는 예시 화면의 여덟 칸에 하나씩만 있어서, 같은 자리에는 같은 질문을 쓴다 (연주는 어린 시절, 월주는 일과 사람들 앞, 일주는 연애, 시주는 오래 만난 뒤의 생활).
 */
export const CELL_QUESTIONS: Record<string, string> = {
  일간: '좋아하는 사람이랑 가까워지려면 어떤 데이트가 좋을까?',
  시간: '앞으로 연인과 어떤 생활을 바라는지 어떻게 알아볼까?',
  월간: '일할 때의 내 모습이 연애에도 드러날까?',
  연간: '어릴 때 배운 태도가 지금의 연애에 어떻게 이어질까?',
  시지: '오래 만나는 사이에도 지키고 싶은 내 생활은 뭘까?',
  일지: '상대에게 좋은 마음을 어떻게 표현하면 자연스러울까?',
  월지: '사람들 앞에서의 내 모습이 썸을 탈 때도 나올까?',
  연지: '어릴 때 익숙했던 관계 방식이 연애에도 영향을 줄까?',
};
/** 선택한 글자와 자리 표시 — 질문 앞에 붙여 보낸다. 예: [일지 午 · 오화] */
export const cellTagOf = (c: ChartCell): string => {
  const r = readingOf(c);
  return r ? `[${r.position} ${c.hanja} · ${r.entry.name}]` : '';
};
/** 보낸 질문 앞의 글자 표시([일지 午 · 오화])에서 그 칸을 되찾는다. 표시가 없거나 모르는 글자면 null */
export function cellFromTag(text: string): ChartCell | null {
  const m = /^\[(시간|시지|일간|일지|월간|월지|연간|연지) (\S+) · /.exec(text.trim());
  if (!m) return null;
  const pillar = (Object.keys(POS) as PillarKey[]).find((k) => POS[k].includes(m[1]));
  if (!pillar) return null;
  const cell: ChartCell = { pillar, row: POS[pillar][0] === m[1] ? 'stem' : 'branch', hanja: m[2] };
  return readingOf(cell) ? cell : null;
}
/** '서화에게 더 물어보기'로 입력창에 채울 질문 초안: 선택한 글자·자리와 추천 질문 */
export const askDraftOf = (c: ChartCell): string => {
  const r = readingOf(c);
  return r ? `${cellTagOf(c)} ${CELL_QUESTIONS[r.position]}` : '';
};

/**
 * 글자 풀이 바텀시트 (노션 서화 1.4·2절). 문구는 미리 정리한 원문 그대로다 — AI 로 다시 만들지 않는다.
 * '쉽게 말하면'(글자의 공통 뜻)과 '네 사주에서는'(누른 자리의 문구 하나만)을 보여 준다.
 */
export default function CharReadingSheet({ cell, onAsk, onClose }: { cell: ChartCell; onAsk: (draft: string) => void; onClose: () => void }) {
  const r = readingOf(cell);
  return (
    <div className="sheet-backdrop light" onClick={onClose}>
      <div className="sheet reading-sheet" role="dialog" aria-label="글자 풀이" onClick={(e) => e.stopPropagation()}>
        <div className="sheet-handle" />
        {r ? (
          <>
            <h3>
              <b className="reading-han">{cell.hanja}</b> {r.entry.ko} · {r.entry.name}
              <em className="reading-pos">
                {r.position}
                {cell.pillar === 'day' && cell.row === 'stem' ? ' · 나' : ''}
              </em>
            </h3>
            <h4>쉽게 말하면</h4>
            <p>{r.entry.common}</p>
            <h4>네 사주에서는</h4>
            <p>{r.text}</p>
            <h4>추천 질문</h4>
            <p>{CELL_QUESTIONS[r.position]}</p>
            <button className="btn-secondary" onClick={() => onAsk(askDraftOf(cell))}>
              서화에게 더 물어보기
            </button>
            <p className="hint">누르면 입력창에 질문이 채워져요. 고쳐서 보낼 수 있어요.</p>
          </>
        ) : (
          <>
            <h3>풀이를 불러오지 못했어요</h3>
            <button className="btn-secondary" onClick={onClose}>
              닫기
            </button>
          </>
        )}
      </div>
    </div>
  );
}
