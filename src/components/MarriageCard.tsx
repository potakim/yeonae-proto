import { useEffect, useState } from 'react';
import { requestLogin, setAccount, type Account } from '../lib/auth-client';
import type { SajuInput } from '../lib/saju';
import { MARRIAGE_FULL_PRICE, MARRIAGE_GROUPS, MARRIAGE_ITEMS, MARRIAGE_LINES, isMarriageItem, marriageFocus, type MarriageItemId, type MarriageReport } from '../lib/seohwa/marriage';
import type { SessionStore } from '../lib/sessions/store';

interface State {
  period: string;
  items: { id: MarriageItemId; price: number | null; owned: boolean }[];
  fullPrice: number;
  report: MarriageReport | null;
  /** 다른 조건으로 본 결과가 있다: 그 결과의 조회 기간과, 출생 정보가 달라졌는지 */
  changed?: { period: string; birth: boolean } | null;
}
type Target = MarriageItemId | 'full';
type Feature = <R>(m: 'GET' | 'POST', p: string, b?: unknown) => Promise<R> | null;
/** 노션에 문장이 없어 앱이 정한 문구 (임시) → 기획 확인 목록 */
const T = {
  title: '결혼운 상세 풀이',
  intro: '요약은 방금 서화가 답했어요. 항목을 골라 더 자세히 볼 수 있어요. 고르기 전에는 크레딧을 쓰지 않아요.',
  fullOnly: '종합 결혼운에 들어 있어요',
  full: '전체 결혼운 보기',
  noYear: '해를 좁히기 어려움',
  failed: '풀이를 받지 못했어요. 크레딧은 쓰지 않았어요.',
  saved: '산 풀이는 마이 보관함에 저장돼요. 다시 볼 때는 크레딧을 쓰지 않아요.',
};

const OPEN_KEY = 'yeonae.marriage.open';
const lastOpened = (question: string): MarriageItemId | null => {
  try {
    const v = JSON.parse(localStorage.getItem(OPEN_KEY) ?? 'null') as { q?: unknown; id?: unknown } | null;
    return v && v.q === question && isMarriageItem(v.id) ? v.id : null;
  } catch {
    return null;
  }
};
const rememberOpened = (question: string, id: MarriageItemId): void => {
  try {
    localStorage.setItem(OPEN_KEY, JSON.stringify({ q: question, id }));
  } catch {
    /* 저장이 막힌 환경 */
  }
};
/**
 * 서화 결혼운 상세 풀이 카드 (노션 서화 1.5.2).
 * 위에는 조회 기간·눈에 띄는 해·배우자상 한 줄, 아래에는 세 묶음 여덟 항목.
 * 상세 항목은 고른 뒤 로그인 → 가격·잔액 확인 → 동의해야 실행한다. 가진 항목은 펼쳐 다시 본다(무료).
 */
export default function MarriageCard({ store, birth, question, onDraft, onCounsel }: { store: SessionStore; birth: SajuInput; question: string; onDraft: (text: string) => void; onCounsel?: (text: string) => void }) {
  const feature = (store as { feature?: Feature }).feature?.bind(store);
  const [state, setState] = useState<State | null>(null);
  // 직접 물은 항목을 먼저 펼친다. 같은 질문의 결과를 다시 열면 마지막으로 펼쳐 본 항목을 복원한다 (노션 서화 1.5.2 「저장과 후속 질문」)
  const [open, setOpenState] = useState<MarriageItemId | null>(() => lastOpened(question) ?? marriageFocus(question));
  const setOpen = (id: MarriageItemId | null) => {
    setOpenState(id);
    if (id) rememberOpened(question, id);
  };
  const [pay, setPay] = useState<{ target: Target; price: number; credits: number } | null>(null);
  const [busy, setBusy] = useState<Target | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [counsel, setCounsel] = useState<string | null>(null);
  const [later, setLater] = useState(false);
  const sig = JSON.stringify(birth);
  useEffect(() => {
    let alive = true;
    feature?.<State>('POST', '/v1/seohwa/marriage/state', { birth })
      ?.then((r) => alive && setState(r))
      .catch(() => alive && setError('결혼운 상세 풀이를 불러오지 못했어요.'));
    return () => {
      alive = false;
    };
    // oxlint-disable-next-line react-hooks/exhaustive-deps -- 원국이 바뀌면 다시 읽는다
  }, [sig]);
  if (!state) return error ? <p className="error">{error}</p> : null;

  const buy = async (target: Target, confirm: boolean) => {
    if (busy) return;
    setError(null);
    if (!(await requestLogin(MARRIAGE_LINES.login))) return;
    setBusy(target);
    try {
      const r = await feature?.<State & { charged: number; account?: Partial<Account> }>('POST', '/v1/seohwa/marriage/buy', { birth, item: target, question, confirm });
      if (!r) throw new Error('서버에 연결되지 않았어요.');
      if (r.account) setAccount(r.account);
      setState({ period: state.period, items: r.items, fullPrice: r.fullPrice, report: r.report });
      setPay(null);
      setOpen(target === 'full' ? 'timing' : target);
    } catch (e) {
      const x = e as { code?: string | null; message?: string; data?: { price?: number; credits?: number } };
      if (x.code === 'payment_required' || x.code === 'insufficient_credits') setPay({ target, price: x.data?.price ?? 0, credits: x.data?.credits ?? 0 });
      else if (x.code !== 'login_required') setError(x.code === 'reading_failed' ? T.failed : (x.message ?? T.failed));
    } finally {
      setBusy(null);
    }
  };
  const report = state.report;
  const titleOf = (t: Target) => (t === 'full' ? T.full : MARRIAGE_ITEMS.find((i) => i.id === t)!.title);
  /** 확인 창에 보여 주는 제공 범위 (노션 유료 상품 BM 6절 「이용 확정」) */
  const scopeOf = (t: Target) => (t === 'full' ? `여덟 항목 · 조회 기간 ${state.period}년` : `이 항목 한 가지 · 조회 기간 ${state.period}년`);

  return (
    <div className="silwoo-card marriage-card">
      <strong>{T.title}</strong>
      <p className="hint">
        조회 기간 {state.period}년{report ? ` · 기준일 ${report.baseDate}` : ''}
        {report && !report.hourKnown ? ' · 태어난 시간을 몰라 시주는 빼고 봤어요' : ''}
      </p>
      {report ? (
        <p>
          <em>눈에 띄는 해</em>
          {report.owned.includes('timing') ? (report.years.length ? report.years.map((y) => `${y}년`).join(' · ') : T.noYear) : '‘몇 년에 결혼할까?’에서 볼 수 있어요'}
          <em>배우자상</em>
          {report.spouseLine}
        </p>
      ) : (
        <>
          {state.changed && (
            <p className="hint">
              이전에 본 결혼운(조회 기간 {state.changed.period}년)과 {state.changed.birth ? '출생 정보' : '조회 기간'}가 달라졌어요. 새로 풀이하면 크레딧을 써요. 이전 결과는 마이 → 보관함 → 결혼운에서 다시 볼 수 있어요.
            </p>
          )}
          <p>{MARRIAGE_LINES.offer}</p>
          {!later && (
            <div className="arca-chips">
              <button disabled={!!busy} onClick={() => void buy('timing', false)}>
                혼인할 시기만 볼래요 · 5
              </button>
              <button disabled={!!busy} onClick={() => void buy('full', false)}>
                결혼운 전체 보기 · {state.fullPrice}
              </button>
              <button onClick={() => setLater(true)}>다음에 볼게요</button>
            </div>
          )}
          <p className="hint">{T.intro}</p>
        </>
      )}
      {MARRIAGE_GROUPS.map((g) => (
        <div key={g} className="marriage-group">
          <h4>{g}</h4>
          {MARRIAGE_ITEMS.filter((i) => i.group === g).map((i) => {
            const entry = report?.items[i.id];
            const price = state.items.find((x) => x.id === i.id)?.price ?? null;
            return (
              <div key={i.id} className="marriage-item">
                <button className="marriage-head" aria-expanded={open === i.id} onClick={() => setOpen(open === i.id ? null : i.id)}>
                  <span>
                    {i.no} {i.title}
                  </span>
                  <small>{entry ? '열람' : price === null ? '종합' : `${price}크레딧`}</small>
                </button>
                {open === i.id &&
                  (entry ? (
                    <div className="marriage-body">
                      <p>{entry.text}</p>
                      {entry.basis.length > 0 && <p className="hint">근거: {entry.basis.join(' · ')}</p>}
                    </div>
                  ) : (
                    <div className="marriage-body">
                      {price === null ? (
                        <p className="hint">{T.fullOnly}</p>
                      ) : (
                        <button className="btn-secondary" disabled={!!busy} onClick={() => void buy(i.id, false)}>
                          {busy === i.id ? '풀이하는 중…' : `이 항목 풀이 보기 · ${price}크레딧`}
                        </button>
                      )}
                    </div>
                  ))}
              </div>
            );
          })}
        </div>
      ))}
      {!report?.full && (
        <button className="btn-primary" disabled={!!busy} onClick={() => void buy('full', false)}>
          {busy === 'full' ? '풀이하는 중…' : `${T.full} · ${state.fullPrice}크레딧`}
        </button>
      )}
      {!report?.full && state.fullPrice < MARRIAGE_FULL_PRICE && <p className="hint">이미 본 항목 값 {MARRIAGE_FULL_PRICE - state.fullPrice}크레딧을 뺐어요.</p>}
      {error && <p className="error">{error}</p>}
      {report && (
        <>
          <div className="arca-chips">
            {MARRIAGE_LINES.follow.map((q) => (
              <button key={q} onClick={() => onDraft(q)}>
                {q}
              </button>
            ))}
            {onCounsel && <button onClick={() => setCounsel(`서화에게 결혼운을 봤어. 배우자상: ${report.spouseLine}`)}>{MARRIAGE_LINES.counsel}</button>}
          </div>
          <p className="hint">{T.saved}</p>
        </>
      )}
      {counsel !== null && onCounsel && (
        <div className="sheet-backdrop" onClick={() => setCounsel(null)}>
          <div className="sheet" role="dialog" aria-modal="true" aria-label="기훈에게 보낼 내용" onClick={(e) => e.stopPropagation()}>
            <div className="sheet-handle" />
            <h3>기훈에게 보낼 내용</h3>
            <p className="hint">확인한 내용만 보내요. 생년월일과 서화와 나눈 대화는 넘기지 않아요.</p>
            <textarea className="question" rows={4} maxLength={500} value={counsel} onChange={(e) => setCounsel(e.target.value)} aria-label="기훈에게 보낼 말" />
            <div className="memory-actions">
              <button className="btn-primary" disabled={!counsel.trim()} onClick={() => (onCounsel(counsel.trim()), setCounsel(null))}>
                기훈에게 보내기
              </button>
              <button className="btn-text" onClick={() => setCounsel(null)}>
                취소
              </button>
            </div>
          </div>
        </div>
      )}
      {pay && (
        <div className="sheet-backdrop" onClick={() => setPay(null)}>
          <div className="sheet login-sheet" role="dialog" aria-modal="true" aria-label="이용 조건 확인" onClick={(e) => e.stopPropagation()}>
            <p className="login-message">
              {pay.credits < pay.price ? `크레딧이 부족해요. 보유 ${pay.credits}크레딧 · 필요 ${pay.price}크레딧. 충전은 준비 중이에요.` : `${titleOf(pay.target)} (${scopeOf(pay.target)}) · ${pay.price}크레딧을 써요.${pay.target === 'full' && pay.price < MARRIAGE_FULL_PRICE ? ` 이미 본 항목 값 ${MARRIAGE_FULL_PRICE - pay.price}크레딧을 뺐어요.` : ''} 보유 ${pay.credits} → ${pay.credits - pay.price}크레딧`}
            </p>
            {pay.credits >= pay.price && (
              <button className="btn-primary" disabled={!!busy} onClick={() => void buy(pay.target, true)}>
                {busy ? '풀이하는 중…' : `${pay.price}크레딧으로 풀이 보기`}
              </button>
            )}
            <button className="btn-text" onClick={() => setPay(null)}>
              나중에
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
