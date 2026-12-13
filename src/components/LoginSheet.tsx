import { useState } from 'react';
import { answerLogin, login, useAccount, useLoginAsk } from '../lib/auth-client';
import { useSessionStore } from '../lib/sessions/context';

/**
 * 로그인 안내 시트 (노션 공통 규칙: 모든 안내에 '나중에', 취소·실패 시 입력·초안·화면 위치 유지, 성공 시 직전 작업으로 복귀).
 * 토스 로그인이 붙기 전까지는 시험 서버에서만 '시험용 로그인'으로 대신한다. 실제 서비스 화면이 아니라는 표시를 함께 보인다.
 */
export default function LoginSheet() {
  const ask = useLoginAsk();
  const account = useAccount();
  const store = useSessionStore();
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  if (!ask) return null;
  const go = async () => {
    setBusy(true);
    setFailed(false);
    try {
      const a = await login(store);
      if (a.member) answerLogin(true);
      else setFailed(true);
    } catch {
      setFailed(true);
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="sheet-backdrop" onClick={() => answerLogin(false)}>
      <div className="sheet login-sheet" role="dialog" aria-modal="true" aria-label="로그인 안내" onClick={(e) => e.stopPropagation()}>
        <p className="login-message">{ask.message}</p>
        {account.devLogin ? (
          <>
            <button className="btn-primary" disabled={busy} onClick={() => void go()}>
              {ask.action ?? '토스로 로그인하기'}
            </button>
            <p className="hint center">시험 서버: 토스 로그인 대신 시험용 로그인으로 처리해요. 시험용 크레딧 100개를 한 번 드려요.</p>
          </>
        ) : (
          <p className="hint center">토스 로그인은 준비 중이에요.</p>
        )}
        {failed && <p className="hint center">로그인하지 못했어요. 다시 시도해 주세요.</p>}
        <button className="btn-text" onClick={() => answerLogin(false)}>
          나중에
        </button>
      </div>
    </div>
  );
}
