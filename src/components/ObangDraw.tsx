import { useState } from 'react';
import { OBANG, OBANG_LINES, POLE_NAMES, type ObangResult } from '../lib/seohwa/obang';

/** 깃대의 가로 위치(%) — 나무통 그림(745×684)에서 잰 값 */
const POLE_X = [32.2, 40.5, 49.7, 59.1, 67.5];

/**
 * 오방기 뽑기 (노션 서화 1.2.1 의 02-B·확인 얼럿·02-C). 색은 '이 깃발로 할게요'를 눌러 서버가 확정한 뒤에만 보인다.
 * result 가 있으면 뽑기 없이 풀이만 보여 준다 (오늘 결과 다시 보기).
 */
export default function ObangDraw({
  result: initial = null,
  confirm,
  onDone,
  onSkip,
}: {
  result?: ObangResult | null;
  confirm: (slot: number) => Promise<ObangResult>;
  /** 풀이를 보고 상담으로 돌아간다 */
  onDone: (r: ObangResult) => void;
  /** 뽑지 않고 돌아간다 */
  onSkip: () => void;
}) {
  const [picked, setPicked] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<ObangResult | null>(initial);

  const settle = async () => {
    if (picked === null || busy) return; // 확정 즉시 중복 입력을 막는다
    setBusy(true);
    setError(null);
    try {
      setResult(await confirm(picked));
      setPicked(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : '결과를 저장하지 못했어요. 다시 시도해 주세요.');
    } finally {
      setBusy(false);
    }
  };

  if (result) {
    const o = OBANG[result.color];
    return (
      <div className="obang" role="region" aria-label="오방기 풀이">
        <h2 className="obang-title">{o.title}</h2>
        <img className="obang-flag" src={o.image} alt={o.title} />
        <p className="obang-line">{o.reading}</p>
        <p className="obang-line">{o.question}</p>
        <button className="btn-primary" onClick={() => onDone(result)}>
          서화와 이야기하기
        </button>
        <p className="obang-foot">재미로 보는 전통 놀이예요. 앞일을 예고하지 않아요.</p>
      </div>
    );
  }

  return (
    <div className="obang" role="region" aria-label="오방기 뽑기">
      <p className="obang-line">{OBANG_LINES.pick}</p>
      <div className={`obang-barrel${picked !== null ? ' dim' : ''}`}>
        <img src="/seohwa/flag-barrel.webp" alt="깃대 다섯 개가 꽂힌 나무통. 깃발은 흰 천으로 감싸 색이 보이지 않아요" />
        {POLE_X.map((x, i) => (
          <button key={i} className={`obang-pole${picked === i ? ' on' : ''}`} style={{ left: `${x}%` }} aria-label={POLE_NAMES[i]} aria-pressed={picked === i} onClick={() => setPicked(i)} />
        ))}
      </div>
      <p className="obang-guide">{OBANG_LINES.pickGuide}</p>
      <button className="btn-text" onClick={onSkip}>
        그냥 이야기할래요
      </button>
      {error && <p className="error">{error}</p>}
      {picked !== null && (
        <div className="confirm-backdrop clear" onClick={() => !busy && setPicked(null)}>
          <div className="confirm" role="alertdialog" aria-modal="true" aria-label={OBANG_LINES.confirmTitle} onClick={(e) => e.stopPropagation()}>
            <strong>{OBANG_LINES.confirmTitle}</strong>
            <p>{OBANG_LINES.confirmBody}</p>
            <div className="confirm-actions">
              <button disabled={busy} onClick={() => setPicked(null)}>
                다시 고르기
              </button>
              <button className="primary" disabled={busy} onClick={() => void settle()}>
                이 깃발로 할게요
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
