import { useState } from 'react';
import BirthForm from './BirthForm';
import { defaultBirth } from '../lib/birth-defaults';
import type { SajuInput } from '../lib/saju';

/**
 * 05 궁합 분기의 상대 정보 입력 (노션 서화 1.2·1.5). 궁합 요청을 보낸 뒤 '상대방 정보 입력하기'를 눌러야 열린다.
 * '상대방의 생년월일'로 구분하고 본인 정보를 복사해 넣지 않는다. 실명은 받지 않는다 (부를 이름만, 선택).
 */
export default function CompatSheet({
  myGender,
  busy,
  error,
  onSubmit,
  onUnknown,
  onClose,
}: {
  myGender: SajuInput['gender'];
  busy: boolean;
  error: string | null;
  onSubmit: (partner: SajuInput, label: string) => void;
  /** 생일을 몰라요 — 궁합을 계산하지 않고 본인 상담으로 돌아간다 */
  onUnknown: () => void;
  onClose: () => void;
}) {
  const [partner, setPartner] = useState<SajuInput>(() => ({ ...defaultBirth(myGender === 'female' ? 'male' : 'female'), year: 0, month: 0, day: 0 }));
  const [label, setLabel] = useState('');
  const [local, setLocal] = useState<string | null>(null);
  const submit = () => {
    if (!partner.year || !partner.month || !partner.day) return setLocal('상대방의 생년월일을 입력해 주세요.');
    setLocal(null);
    onSubmit(partner, label.trim());
  };
  return (
    <div className="sheet-backdrop" onClick={() => !busy && onClose()}>
      <div className="sheet compat-sheet" role="dialog" aria-modal="true" aria-label="상대방의 생년월일" onClick={(e) => e.stopPropagation()}>
        <div className="sheet-handle" />
        <h3>상대방의 생년월일</h3>
        <p className="hint">두 사람의 사주를 맞춰 보는 데만 써요. 이름은 필요 없어요.</p>
        <div className="field">
          <label>부를 이름 (선택, 실명 말고 10자 이내)</label>
          <input className="text-input" maxLength={10} placeholder="예: 그 사람" value={label} onChange={(e) => setLabel(e.target.value)} />
        </div>
        <BirthForm idPrefix="상대" value={partner} onChange={setPartner} />
        {(local || error) && <p className="error">{local || error}</p>}
        <div className="memory-actions">
          <button className="btn-primary" disabled={busy} onClick={submit}>
            {busy ? '서화가 두 사람 사주를 맞춰 보는 중이야… (20~40초)' : '궁합 보기'}
          </button>
          <button className="btn-secondary" disabled={busy} onClick={onUnknown}>
            생일을 몰라요
          </button>
          <button className="btn-text" disabled={busy} onClick={onClose}>
            닫기
          </button>
        </div>
      </div>
    </div>
  );
}
