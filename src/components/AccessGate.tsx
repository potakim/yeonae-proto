import { useState, type FormEvent } from 'react';
import { setAccessCode } from '../lib/ai/client';

/** 검토용 서버에 접근 코드가 걸려 있을 때 맨 처음 한 번 묻는다. 코드는 이 기기에만 저장한다 */
export default function AccessGate({ check, onPass }: { check: () => Promise<boolean>; onPass: () => void }) {
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!code.trim() || busy) return;
    setBusy(true);
    setError(null);
    setAccessCode(code.trim());
    if (await check()) return onPass();
    setError('접근 코드가 맞지 않아요.');
    setBusy(false);
  };
  return (
    <form className="card" style={{ maxWidth: 360, margin: '20vh auto 0' }} onSubmit={submit}>
      <p className="card-title">검토용 주소예요</p>
      <p className="hint">전달받은 접근 코드를 입력해 주세요. 이 기기에 저장되고 다시 묻지 않아요.</p>
      <input type="password" autoFocus autoComplete="off" value={code} onChange={(e) => setCode(e.target.value)} aria-label="접근 코드" style={{ width: '100%', margin: '12px 0' }} />
      {error && <p className="error">{error}</p>}
      <button className="btn-primary" type="submit" disabled={!code.trim() || busy}>
        확인
      </button>
    </form>
  );
}
