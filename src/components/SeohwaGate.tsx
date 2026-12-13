import { useEffect, useRef, useState } from 'react';

/**
 * 01 신당 입장 (노션 서화 1.2): 인물이 없는 어두운 신당과 꺼진 촛불 → '입장한다' → 촛불 두 개가 켜지고
 * → 서화가 탁자 뒤로 걸어온다 → 채팅으로. 별도 기능 선택은 없다.
 * 움직임을 줄이도록 설정한 기기에서는 연출 없이 바로 넘어간다.
 */
export default function SeohwaGate({ note, onEntered }: { note: string; onEntered: () => void }) {
  const [step, setStep] = useState<'off' | 'on' | 'walk'>('off');
  const done = useRef(onEntered);
  done.current = onEntered;
  useEffect(() => {
    if (step === 'off') return;
    const t = setTimeout(() => (step === 'on' ? setStep('walk') : done.current()), step === 'on' ? 1100 : 1500);
    return () => clearTimeout(t);
  }, [step]);
  const enter = () => {
    const calm = typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (calm) onEntered();
    else setStep('on');
  };
  return (
    <div className={`shrine step-${step}`} role="region" aria-label="신당 입장">
      <img className="shrine-bg off" src="/seohwa/room-off.webp" alt="" />
      <img className="shrine-bg on" src="/seohwa/room-on.webp" alt="" />
      <img className="shrine-bg walk" src="/seohwa/room-walk.webp" alt="" />
      <div className="shrine-panel">
        {step === 'off' ? (
          <>
            <p className="shrine-name">월광신당</p>
            <p className="shrine-note">{note}</p>
            <button className="btn-primary" onClick={enter}>
              입장한다
            </button>
            <p className="shrine-foot">무당 서화는 AI 캐릭터예요. 경력과 신당은 가상 설정이에요.</p>
          </>
        ) : (
          <p className="shrine-line" aria-live="polite">
            {step === 'walk' ? '그래, 올 줄 알았어.' : ''}
          </p>
        )}
      </div>
    </div>
  );
}
