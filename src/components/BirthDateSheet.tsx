import { useState } from 'react';
import { calculateSaju, type SajuInput } from '../lib/saju';

/**
 * 생년월일 변경 (노션 서화 1장·최종기획안 1.9.3): 서화 프로필 줄의 ☰ 에서 연다.
 * 생년월일과 양력·음력만 고친다. 출생 시각·성별 등 고치지 않은 정보는 그대로 둔다.
 * 취소하거나 날짜가 잘못됐으면 기존 값을 유지한다. 저장만으로 질문을 보내거나 풀이를 실행하지 않는다.
 */
export default function BirthDateSheet({ value, onSave, onClose }: { value: SajuInput; onSave: (next: SajuInput) => void; onClose: () => void }) {
  const [year, setYear] = useState(String(value.year));
  const [month, setMonth] = useState(String(value.month));
  const [day, setDay] = useState(String(value.day));
  const [isLunar, setIsLunar] = useState(value.isLunar);
  const [isLeapMonth, setIsLeapMonth] = useState(value.isLeapMonth);
  const [error, setError] = useState<string | null>(null);
  const digits = (s: string) => s.replace(/\D/g, '').slice(0, 4);
  const save = () => {
    const next: SajuInput = { ...value, year: Number(year), month: Number(month), day: Number(day), isLunar, isLeapMonth: isLunar && isLeapMonth };
    if (!next.year || !next.month || !next.day) return setError('생년월일을 입력해 주세요.');
    try {
      calculateSaju(next);
    } catch (e) {
      return setError(e instanceof RangeError ? '날짜를 다시 확인해 주세요.' : e instanceof Error ? e.message : '날짜를 다시 확인해 주세요.');
    }
    onSave(next);
  };
  return (
    <div className="sheet-backdrop" onClick={onClose}>
      <div className="sheet" role="dialog" aria-modal="true" aria-label="생년월일 변경" onClick={(e) => e.stopPropagation()}>
        <div className="sheet-handle" />
        <h3>생년월일 변경</h3>
        <div className="form">
          <div className="field">
            <label>달력</label>
            <div className="segmented">
              <button className={!isLunar ? 'active' : ''} onClick={() => setIsLunar(false)}>
                양력
              </button>
              <button className={isLunar ? 'active' : ''} onClick={() => setIsLunar(true)}>
                음력
              </button>
            </div>
            {isLunar && (
              <label className="check">
                <input type="checkbox" checked={isLeapMonth} onChange={(e) => setIsLeapMonth(e.target.checked)} />
                윤달이에요
              </label>
            )}
          </div>
          <div className="field">
            <label>생년월일</label>
            <div className="row3">
              <div className="suffix-input">
                <input inputMode="numeric" aria-label="년" value={year} onChange={(e) => setYear(digits(e.target.value))} />
                <span>년</span>
              </div>
              <div className="suffix-input">
                <input inputMode="numeric" aria-label="월" value={month} onChange={(e) => setMonth(digits(e.target.value))} />
                <span>월</span>
              </div>
              <div className="suffix-input">
                <input inputMode="numeric" aria-label="일" value={day} onChange={(e) => setDay(digits(e.target.value))} />
                <span>일</span>
              </div>
            </div>
          </div>
        </div>
        <p className="hint">태어난 시간과 성별은 그대로 둬요. 저장하면 다음 풀이부터 바뀐 날짜로 봐요.</p>
        {error && <p className="error">{error}</p>}
        <div className="memory-actions">
          <button className="btn-primary" onClick={save}>
            저장
          </button>
          <button className="btn-text" onClick={onClose}>
            취소
          </button>
        </div>
      </div>
    </div>
  );
}
