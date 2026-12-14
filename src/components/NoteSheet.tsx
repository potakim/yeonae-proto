import { useState } from 'react';
import { MAX_NOTE_FIELD, NOTE_KEYS, NOTE_LABELS, type NoteFields } from '../data/practice';

/**
 * 상대 노트 설정·수정 (노션 3.1.1). 열람·입력·취소는 무료다.
 * 저장할 때만 비용이 든다: 방별 최초 확정 2크레딧, 이후 실제로 달라진 저장 1건당 1크레딧. 무변경은 무료.
 * 비용과 전후 잔액을 먼저 보여 주고, 다시 눌러야 저장과 차감을 함께 확정한다.
 */
export default function NoteSheet({
  first,
  initial,
  busy,
  pay,
  error,
  onSave,
  onClose,
}: {
  /** 이 방의 최초 확정인가 */
  first: boolean;
  initial: NoteFields;
  busy: boolean;
  /** 서버가 알려 준 비용과 잔액 (확인 단계) */
  pay: { price: number; credits: number } | null;
  error: string | null;
  onSave: (fields: NoteFields, confirm: boolean) => void;
  onClose: () => void;
}) {
  const [f, setF] = useState<NoteFields>(initial);
  const ok = !!f.alias.trim() && !!f.relation.trim() && !!f.goal.trim();
  const short = !!pay && pay.credits < pay.price;
  return (
    <div className="sheet-backdrop" onClick={() => !busy && onClose()}>
      <div className="sheet note-sheet" role="dialog" aria-modal="true" aria-label={first ? '상대 노트 설정' : '상대 노트 수정'} onClick={(e) => e.stopPropagation()}>
        <h3>{first ? '상대 노트 설정' : '상대 노트 수정'}</h3>
        <p className="hint">이 연습방에서만 써요. 실명·연락처·사진은 적지 않아도 돼요. 바꾼 내용은 다음 가상 답변부터 반영돼요.</p>
        {NOTE_KEYS.map((k) => (
          <label key={k} className="handoff-field">
            {NOTE_LABELS[k].label}
            {!NOTE_LABELS[k].required && <span className="hint"> (선택)</span>}
            <input className="text-input" value={f[k]} maxLength={MAX_NOTE_FIELD} placeholder={NOTE_LABELS[k].hint} onChange={(e) => setF({ ...f, [k]: e.target.value })} />
          </label>
        ))}
        {pay ? (
          <p className="talisman-pay">
            {short
              ? `크레딧이 부족해요. 보유 ${pay.credits}크레딧 · 필요 ${pay.price}크레딧. 충전은 준비 중이에요.`
              : `${first ? '상대 노트 설정' : '상대 노트 수정'} · ${pay.price}크레딧을 써요. 보유 ${pay.credits} → ${pay.credits - pay.price}크레딧`}
          </p>
        ) : (
          <p className="hint">{first ? '최초 확정은 2크레딧이에요. 저장 전에 비용과 잔액을 다시 보여 드려요.' : '내용이 달라졌을 때만 저장 1건당 1크레딧이에요. 바뀐 것이 없으면 무료예요.'}</p>
        )}
        {error && <p className="hint">{error}</p>}
        <button className="btn-primary" disabled={!ok || busy || short} onClick={() => onSave(f, !!pay)}>
          {busy ? '저장하는 중…' : pay ? `${pay.price}크레딧으로 저장하기` : '저장하기'}
        </button>
        <button className="btn-text" disabled={busy} onClick={onClose}>
          취소
        </button>
      </div>
    </div>
  );
}
