import { useState } from 'react';
import { byId } from '../data/characters';
import { ARCA_COUNSEL } from '../data/tarot/lines';
import { Avatar } from './CharacterRow';

const COUNSELORS = ['hub-f', 'seonghyun', 'hub-m', 'soeun'];

/**
 * 이 고민으로 상담하기 (노션 아르카 2.2): 전달 항목에서 '내 질문'과 '결과 요약'은 기본 선택, '해석 전체'는 기본 해제.
 * 요약은 고칠 수 있다. 초안 아래에 박소영을 먼저 추천하고, '다른 캐릭터와 대화하기'로 네 명 중에서 고를 수 있다.
 * 고른 상담사의 대화방 입력창에 초안만 채운다. 보내는 것은 사용자가 그 방에서 직접 한다.
 */
export default function ArcaCounselSheet({ question, summary, full, onPick, onClose }: { question: string; summary: string; full: string; onPick: (characterId: string, text: string) => void; onClose: () => void }) {
  const [useQ, setUseQ] = useState(true);
  const [useS, setUseS] = useState(true);
  const [useF, setUseF] = useState(false);
  const [sum, setSum] = useState(summary);
  const [others, setOthers] = useState(false);
  const draft = [useQ && question ? `타로에 물어본 고민: ${question}` : '', useS && sum.trim() ? `타로 결과 요약: ${sum.trim()}` : '', useF && full ? `타로 해석 전체: ${full}` : ''].filter(Boolean).join('\n');
  const rec = byId(ARCA_COUNSEL.recommended);
  return (
    <div className="sheet-backdrop" onClick={onClose}>
      <div className="sheet" role="dialog" aria-modal="true" aria-label={ARCA_COUNSEL.open} onClick={(e) => e.stopPropagation()}>
        <div className="sheet-handle" />
        <h3>{ARCA_COUNSEL.open}</h3>
        <div className="form">
          <label className="check">
            <input type="checkbox" checked={useQ} onChange={(e) => setUseQ(e.target.checked)} /> 내 질문
          </label>
          <p className="hint">{question}</p>
          <label className="check">
            <input type="checkbox" checked={useS} onChange={(e) => setUseS(e.target.checked)} /> 결과 요약
          </label>
          <textarea className="question" rows={3} maxLength={300} value={sum} onChange={(e) => setSum(e.target.value)} aria-label="결과 요약" />
          <label className="check">
            <input type="checkbox" checked={useF} onChange={(e) => setUseF(e.target.checked)} /> 해석 전체
          </label>
        </div>
        {rec && (
          <div className="arca-rec">
            <Avatar c={rec} size={44} />
            <div>
              <strong>{rec.name}</strong>
              <span>{rec.roleLine}</span>
            </div>
          </div>
        )}
        <div className="memory-actions">
          <button className="btn-primary" disabled={!draft} onClick={() => onPick(ARCA_COUNSEL.recommended, draft)}>
            {ARCA_COUNSEL.primary}
          </button>
          {others ? (
            <div className="arca-chips">
              {COUNSELORS.map((id) => (
                <button key={id} disabled={!draft} onClick={() => onPick(id, draft)}>
                  {byId(id)?.name}
                </button>
              ))}
            </div>
          ) : (
            <button className="btn-text" onClick={() => setOthers(true)}>
              {ARCA_COUNSEL.others}
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
