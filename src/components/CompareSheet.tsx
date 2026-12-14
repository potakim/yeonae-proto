import { useState } from 'react';
import { requestLogin, setAccount, type Account } from '../lib/auth-client';
import { COMPARE_ITEMS, COMPARE_LINES, COMPARE_MAX, COMPARE_PRICE, type CompareItemId, type CompareResult } from '../lib/personality/compare';
import type { SessionStore } from '../lib/sessions/store';

type Feature = <R>(m: 'POST', p: string, b?: unknown) => Promise<R> | null;
/** 노션에 문장이 없어 앱이 정한 문구 (임시) → 기획 확인 목록 */
const T = {
  title: '두 사람의 성향 비교',
  scope: '연락 빈도 · 애정 표현 · 갈등 대처 방식에서 두 분이 어떻게 다른지와, 그럴 때 건넬 수 있는 말을 알려 드려요.',
  observe: '상대는 검사를 하지 않았어요. 직접 본 모습을 적어 주세요. 상대의 유형은 정하지 않아요.',
  undecided: '이번 검사에서는 뚜렷한 유형이 나타나지 않아 유형으로 비교하기 어려워요. 무료로 다시 검사하거나, 적어 주신 행동을 중심으로 볼 수 있어요.',
  retest: '다시 검사하기 (무료)',
  noBasis: '이번 검사에서는 대부분 ‘보통이다’로 답해서 두 분을 비교할 근거가 부족해요. 무료로 다시 검사한 뒤에 비교할 수 있어요.',
  failed: '비교 결과를 받지 못했어요. 크레딧은 쓰지 않았어요.',
};

/**
 * 이해인 선생님 · 두 사람의 성향 비교 (노션 유료 상품 BM 4절).
 * 상품을 고르면 비교할 항목과 결과 예시를 먼저 보여 준다 → 상대의 모습을 적는다 → 로그인 → 6크레딧 확인 → 결과.
 * 유형이 뚜렷하지 않으면 무료 재검사 또는 행동 중심 해석을 먼저 권한다.
 */
export default function CompareSheet({ store, mine, undecided, noBasis, onDone, onRetest, onClose }: { store: SessionStore; mine: string; undecided: boolean; /** 유형도 뚜렷하지 않고 분명하게 답한 연애 문항도 없다: 비교를 팔지 않고 무료 재검사만 권한다 */ noBasis: boolean; onDone: (r: CompareResult) => void; onRetest: () => void; onClose: () => void }) {
  const [obs, setObs] = useState<Record<CompareItemId, string>>({ contact: '', affection: '', conflict: '' });
  const [id] = useState(() => crypto.randomUUID());
  const [pay, setPay] = useState<{ price: number; credits: number } | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const ready = !noBasis && COMPARE_ITEMS.every((i) => obs[i.id].trim());
  const run = async (confirm: boolean) => {
    if (busy || !ready) return;
    setError(null);
    if (!(await requestLogin(COMPARE_LINES.login))) return;
    setBusy(true);
    try {
      const feature = (store as { feature?: Feature }).feature?.bind(store);
      const r = await feature?.<{ compare: CompareResult; account?: Partial<Account> }>('POST', '/v1/haein/compare', { id, mine, observations: obs, mode: undecided ? 'behavior' : 'type', confirm });
      if (!r) throw new Error('서버에 연결되지 않았어요.');
      if (r.account) setAccount(r.account);
      onDone(r.compare);
    } catch (e) {
      const x = e as { code?: string | null; message?: string; data?: { price?: number; credits?: number } };
      if (x.code === 'payment_required' || x.code === 'insufficient_credits') setPay({ price: x.data?.price ?? COMPARE_PRICE, credits: x.data?.credits ?? 0 });
      else if (x.code !== 'login_required') setError(x.code === 'compare_failed' ? T.failed : (x.message ?? T.failed));
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="sheet-backdrop" onClick={onClose}>
      <div className="sheet" role="dialog" aria-modal="true" aria-label={T.title} onClick={(e) => e.stopPropagation()}>
        <div className="sheet-handle" />
        <h3>{T.title}</h3>
        <p>{T.scope}</p>
        <p className="hint">결과 예시: {COMPARE_LINES.example}</p>
        {noBasis ? <p className="hint">{T.noBasis}</p> : undecided && <p className="hint">{T.undecided}</p>}
        {!noBasis && <p className="hint">{T.observe}</p>}
        {!noBasis && COMPARE_ITEMS.map((i) => (
          <label key={i.id} className="compare-field">
            <strong>{i.title}</strong>
            <span>{i.ask}</span>
            <textarea className="question" rows={2} maxLength={COMPARE_MAX} value={obs[i.id]} onChange={(e) => setObs({ ...obs, [i.id]: e.target.value })} />
          </label>
        ))}
        {error && <p className="error">{error}</p>}
        {pay && (
          <p className="login-message">
            {pay.credits < pay.price ? `크레딧이 부족해요. 보유 ${pay.credits}크레딧 · 필요 ${pay.price}크레딧. 충전은 준비 중이에요.` : `${T.title} (연락 빈도 · 애정 표현 · 갈등 대처 방식) · ${pay.price}크레딧을 써요. 보유 ${pay.credits} → ${pay.credits - pay.price}크레딧`}
          </p>
        )}
        <div className="memory-actions">
          {pay ? (
            pay.credits >= pay.price && (
              <button className="btn-primary" disabled={busy || !ready} onClick={() => void run(true)}>
                {busy ? '비교하는 중…' : `${pay.price}크레딧으로 비교 보기`}
              </button>
            )
          ) : noBasis ? null : (
            <button className="btn-primary" disabled={busy || !ready} onClick={() => void run(false)}>
              {COMPARE_LINES.buy} · {COMPARE_PRICE}
            </button>
          )}
          {undecided && (
            <button className="btn-secondary" onClick={onRetest}>
              {T.retest}
            </button>
          )}
          <button className="btn-text" onClick={onClose}>
            {COMPARE_LINES.back}
          </button>
        </div>
      </div>
    </div>
  );
}
