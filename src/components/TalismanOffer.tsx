import { useEffect, useRef, useState } from 'react';
import { MAX_WISH, TALISMAN_GENERAL, TALISMAN_GROUPS, TALISMAN_LINES, talismanOf } from '../data/seohwa/talismans';

/**
 * 궁합 결과 아래의 부적 제안 (노션 서화 1.7). 상태는 궁합 결과와 함께 대화 기록에 저장된다.
 *  - 추천 상태: (없음)=아직 제안 안 함 / pending=제안을 받는 중 / offered=추천 1개 / needsChoice=용도 고르기 / selected=소망 확인 / dismissed=거절 / blocked=안전 우선으로 중단
 *  - 자동 제안은 같은 궁합 결과에서 한 번뿐이다. 거절하면 다시 권하지 않고, 사용자가 '부적 용도 고르기'를 직접 누를 때만 다시 연다.
 *  - 제안·용도 선택·소망 수정·취소는 무료다. 발급은 로그인 계정 기준이라 로그인이 붙은 뒤에 연다.
 */
export interface TalismanState {
  state: 'pending' | 'offered' | 'needsChoice' | 'selected' | 'dismissed' | 'blocked' | 'issued';
  /** 발급 결과 (issued) */
  issued?: { id: string; meaning: string; action: string; paid: number };
  /** 서화의 제안 대사 또는 확인 질문 */
  message?: string;
  recommendedId?: string | null;
  alternativeIds?: string[];
  concernSummary?: string;
  /** 사용자가 고른 부적 */
  talismanId?: string;
  /** 사용자가 확인·수정한 소망 */
  wish?: string;
}
export interface TalismanSuggestRes {
  safe: boolean;
  recommendedId: string | null;
  alternativeIds: string[];
  needsClarification: boolean;
  concernSummary: string;
  message: string;
}

export default function TalismanOffer({
  value,
  auto,
  suggest,
  onChange,
  issue,
  onContinue,
}: {
  value: TalismanState | undefined;
  /** 이 결과에서 자동 제안을 해도 되는지 (같은 상담에서 거절한 적이 없고, 방금 만든 결과일 때) */
  auto: boolean;
  suggest: () => Promise<TalismanSuggestRes>;
  onChange: (next: TalismanState) => void;
  /**
   * 발급 확정. confirm 은 유료 이용에 동의했다는 뜻이다. 결과: issued(성공) / pay(비용 확인 필요) / login(로그인을 하지 않음) / 오류 문구
   */
  issue?: (input: { talismanId: string; wish: string; concern: string; confirm: boolean }) => Promise<{ issued: NonNullable<TalismanState['issued']> } | { pay: { price: number; credits: number } } | { cancelled: true } | { error: string }>;
  /** 발급 뒤 '서화와 이야기 계속하기' */
  onContinue?: () => void;
}) {
  const [picking, setPicking] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const [pay, setPay] = useState<{ price: number; credits: number } | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [hidden, setHidden] = useState(false);
  const asked = useRef(false);
  const ask = () => {
    onChange({ state: 'pending' });
    suggest().then(
      (r) =>
        onChange(
          !r.safe
            ? { state: 'blocked' }
            : r.recommendedId
              ? { state: 'offered', message: r.message, recommendedId: r.recommendedId, alternativeIds: r.alternativeIds, concernSummary: r.concernSummary }
              : { state: 'needsChoice', message: r.message || TALISMAN_LINES.ask, concernSummary: r.concernSummary },
        ),
      // 추천을 받지 못하면 기본 용도 선택으로 대체한다. 궁합 결과는 그대로다
      () => onChange({ state: 'needsChoice', message: TALISMAN_LINES.ask }),
    );
  };
  useEffect(() => {
    if (asked.current) return;
    if (!value && auto) {
      asked.current = true;
      ask();
    } else if (value?.state === 'pending') {
      // 제안을 받는 중에 화면을 떠났다 → 다시 부르지 않고 용도 선택으로 둔다
      asked.current = true;
      onChange({ state: 'needsChoice', message: TALISMAN_LINES.ask });
    }
    // oxlint-disable-next-line react-hooks/exhaustive-deps -- 결과가 처음 보일 때 한 번만
  }, []);

  if (value?.state === 'blocked') return null;
  if (value?.state === 'issued' && value.issued) {
    const t = talismanOf(value.talismanId);
    if (!t) return null;
    return (
      <div className="talisman-offer talisman-issued">
        <strong className="talisman-name">
          {t.name}({t.hanja})
        </strong>
        {hidden ? (
          <button className="btn-text" onClick={() => setHidden(false)}>
            부적 다시 보기
          </button>
        ) : (
          <>
            <img className="talisman-image" src={`/seohwa/talisman/${t.id}.webp`} alt={`${t.name} 부적 도안`} />
            <p className="talisman-wish-text">“{value.wish}”</p>
            <p>{value.issued.meaning}</p>
            <p className="talisman-action">{value.issued.action}</p>
            <p className="hint">{TALISMAN_LINES.notice} 발급한 부적은 마이 → 보관함에서 다시 볼 수 있어요.</p>
            <div className="talisman-actions">
              <button className="btn-text" onClick={() => setHidden(true)}>
                접어 두기
              </button>
              {onContinue && (
                <button className="btn-text" onClick={onContinue}>
                  서화와 이야기 계속하기
                </button>
              )}
            </div>
          </>
        )}
      </div>
    );
  }
  // 같은 상담에서 이미 거절해 자동으로 권하지 않는 결과: 직접 고를 때만 연다
  if (!value)
    return auto ? null : (
      <div className="talisman-offer quiet">
        <button className="btn-text" onClick={() => onChange({ state: 'needsChoice', message: TALISMAN_LINES.ask })}>
          부적 용도 고르기
        </button>
      </div>
    );
  if (value.state === 'pending') return <p className="hint talisman-wait">서화가 부적에 담을 마음을 살펴보는 중…</p>;
  const pick = (id: string) => {
    const t = talismanOf(id);
    if (!t) return;
    setPicking(false);
    setConfirming(false);
    // 유형이 바뀌면 소망 초안도 그 유형의 예시로 바꾼다
    onChange({ ...value, state: 'selected', talismanId: t.id, wish: t.wish });
  };
  const dismiss = () => {
    setPicking(false);
    setConfirming(false);
    onChange({ ...value, state: 'dismissed' });
  };

  if (value.state === 'dismissed') {
    return (
      <div className="talisman-offer quiet">
        <button className="btn-text" onClick={() => onChange({ state: 'needsChoice', message: TALISMAN_LINES.ask, concernSummary: value.concernSummary })}>
          부적 용도 고르기
        </button>
      </div>
    );
  }
  if (picking) {
    return (
      <div className="talisman-offer">
        <p className="talisman-line">어떤 마음을 담고 싶은지 골라 보게.</p>
        {TALISMAN_GROUPS.map((g) => (
          <div key={g.title} className="talisman-group">
            <strong>{g.title}</strong>
            <div className="chip-row">
              {g.items.map(([id, label]) => (
                <button key={id} onClick={() => pick(id)}>
                  {label}
                </button>
              ))}
            </div>
          </div>
        ))}
        <button className="btn-text" onClick={dismiss}>
          지금은 괜찮아요
        </button>
      </div>
    );
  }
  if (value.state === 'offered') {
    const rec = talismanOf(value.recommendedId);
    return (
      <div className="talisman-offer">
        <p className="talisman-line">{value.message}</p>
        <div className="talisman-actions">
          {rec && (
            <button className="btn-secondary" onClick={() => pick(rec.id)}>
              이 고민으로 부적 쓰기
            </button>
          )}
          {(value.alternativeIds ?? []).map((id) => {
            const t = talismanOf(id);
            return t ? (
              <button key={id} className="btn-secondary" onClick={() => pick(id)}>
                {t.name}로 쓰기 · {t.concern}
              </button>
            ) : null;
          })}
          <button className="btn-text" onClick={() => setPicking(true)}>
            다른 고민 선택
          </button>
          <button className="btn-text" onClick={dismiss}>
            지금은 괜찮아요
          </button>
        </div>
      </div>
    );
  }
  if (value.state === 'needsChoice') {
    return (
      <div className="talisman-offer">
        <p className="talisman-line">{value.message || TALISMAN_LINES.ask}</p>
        <div className="chip-row">
          {TALISMAN_GENERAL.map((g) => (
            <button key={g.id} onClick={() => pick(g.id)}>
              {g.label}
            </button>
          ))}
          <button onClick={() => setPicking(true)}>다른 고민</button>
          <button onClick={dismiss}>건너뛰기</button>
        </div>
      </div>
    );
  }
  // selected: 소망 확인
  const t = talismanOf(value.talismanId);
  if (!t) return null;
  const wish = value.wish ?? t.wish;
  return (
    <div className="talisman-offer">
      <p className="talisman-concern">{value.concernSummary && value.talismanId === value.recommendedId ? value.concernSummary : t.concern}</p>
      <strong className="talisman-name">
        {t.name}({t.hanja})
      </strong>
      <label className="talisman-wish">
        담을 소망
        <input className="text-input" value={wish} maxLength={MAX_WISH} onChange={(e) => onChange({ ...value, wish: e.target.value })} />
      </label>
      {confirming ? (
        <div className="talisman-confirm">
          <p>{TALISMAN_LINES.notice}</p>
          <p className="hint">{TALISMAN_LINES.price}</p>
          {pay && (
            <p className="talisman-pay">
              {pay.credits < pay.price ? `크레딧이 부족해요. 보유 ${pay.credits}크레딧 · 필요 ${pay.price}크레딧. 충전은 준비 중이에요.` : `이번 발급은 ${pay.price}크레딧을 써요. 보유 ${pay.credits} → ${pay.credits - pay.price}크레딧`}
            </p>
          )}
          {problem && <p className="hint">{problem}</p>}
          <button
            className="btn-primary"
            disabled={busy || !issue || (!!pay && pay.credits < pay.price)}
            onClick={() => {
              if (!issue) return;
              setBusy(true);
              setProblem(null);
              void issue({ talismanId: t.id, wish: wish.trim(), concern: value.concernSummary ?? '', confirm: !!pay })
                .then((r) => {
                  if ('issued' in r) onChange({ ...value, state: 'issued', wish: wish.trim(), issued: r.issued });
                  else if ('pay' in r) setPay(r.pay);
                  else if ('error' in r) setProblem(r.error);
                })
                .finally(() => setBusy(false));
            }}
          >
            {busy ? '부적을 쓰는 중…' : pay ? `${pay.price}크레딧으로 발급하기` : '발급하기'}
          </button>
          <p className="hint">발급하지 않아도 고른 부적과 소망은 이 결과에 그대로 남아요.</p>
          <button className="btn-text" onClick={() => setConfirming(false)}>
            소망 다시 고치기
          </button>
        </div>
      ) : (
        <div className="talisman-actions">
          <button className="btn-secondary" disabled={!wish.trim()} onClick={() => setConfirming(true)}>
            이 소망으로 부적 쓰기
          </button>
          <button className="btn-text" onClick={() => setPicking(true)}>
            다른 고민 선택
          </button>
          <button className="btn-text" onClick={dismiss}>
            지금은 괜찮아요
          </button>
        </div>
      )}
    </div>
  );
}
