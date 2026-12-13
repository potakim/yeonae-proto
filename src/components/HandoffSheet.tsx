import { useState } from 'react';
import { MAX_CHARS } from '../lib/ai/chat';

export interface HandoffTarget {
  id: string;
  name: string;
  note: string;
}

/**
 * 연애상담으로 이어가기 (노션 서화 1.6): 전달할 내용을 직접 확인·수정하고 상담사를 고른 뒤 보낸다.
 * 다른 상담사에게는 여기서 보낸 문장만 간다. 생년월일은 넘기지 않는다. 취소하면 아무것도 보내지 않는다.
 */
export default function HandoffSheet({
  draft,
  targets,
  onSend,
  onClose,
}: {
  draft: string;
  /** 첫 번째가 추천 상담사 */
  targets: HandoffTarget[];
  onSend: (targetId: string, text: string) => void;
  onClose: () => void;
}) {
  const [text, setText] = useState(draft.slice(0, MAX_CHARS));
  const [target, setTarget] = useState(targets[0]?.id ?? '');
  return (
    <div className="sheet-backdrop" onClick={onClose}>
      <div className="sheet handoff-sheet" role="dialog" aria-modal="true" aria-label="연애상담으로 이어가기" onClick={(e) => e.stopPropagation()}>
        <h3>연애상담으로 이어가기</h3>
        <p className="hint">아래 내용만 상담사에게 보내요. 생년월일은 넘기지 않아요. 보내기 전에 고칠 수 있어요.</p>
        <textarea className="text-input" rows={6} maxLength={MAX_CHARS} value={text} onChange={(e) => setText(e.target.value)} aria-label="전달할 내용" />
        <div className="handoff-targets" role="radiogroup" aria-label="상담사 선택">
          {targets.map((t, i) => (
            <label key={t.id} className={target === t.id ? 'on' : ''}>
              <input type="radio" name="handoff-target" checked={target === t.id} onChange={() => setTarget(t.id)} />
              <span>
                <strong>
                  {t.name}
                  {i === 0 && <em> 추천</em>}
                </strong>
                <small>{t.note}</small>
              </span>
            </label>
          ))}
        </div>
        <p className="hint">일반 연애상담의 이용 횟수를 써요. 이동하거나 내용을 고치는 것만으로는 쓰지 않아요.</p>
        <button className="btn-primary" disabled={!text.trim() || !target} onClick={() => onSend(target, text.trim())}>
          보내기
        </button>
        <button className="btn-text" onClick={onClose}>
          취소
        </button>
      </div>
    </div>
  );
}
