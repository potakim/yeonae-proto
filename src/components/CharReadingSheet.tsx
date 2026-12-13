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
/** '서화에게 더 물어보기'로 입력창에 채울 질문 초안 */
export const askDraftOf = (c: ChartCell): string => {
  const r = readingOf(c);
  return r ? `내 ${r.position}에 있는 ${r.entry.name}(${c.hanja}) 얘기를 더 듣고 싶어. 내 연애에서는 어떻게 나타나?` : '';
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
