import { useState } from 'react';
import { NICKNAME_MAX, cleanNickname, saveNickname } from '../lib/nickname';

/** 닉네임 입력 팝업 — 홈의 내 정보와 마이에서 연다 */
export default function NicknameDialog({ current, onClose }: { current: string; onClose: () => void }) {
  const [v, setV] = useState(current);
  const next = cleanNickname(v);
  return (
    <div className="confirm-backdrop" onClick={onClose}>
      <form
        className="confirm"
        role="dialog"
        aria-modal="true"
        aria-label="닉네임"
        onClick={(e) => e.stopPropagation()}
        onSubmit={(e) => {
          e.preventDefault();
          if (!next) return;
          saveNickname(next);
          onClose();
        }}
      >
        <strong>{current ? '닉네임 바꾸기' : '닉네임 정하기'}</strong>
        <input autoFocus value={v} maxLength={NICKNAME_MAX} onChange={(e) => setV(e.target.value)} placeholder={`${NICKNAME_MAX}자까지`} aria-label="닉네임" />
        <p className="confirm-hint">홈에 표시돼요. 실명이 아니어도 괜찮아요.</p>
        <div className="confirm-actions">
          <button type="button" onClick={onClose}>
            취소
          </button>
          <button type="submit" className="primary" disabled={!next}>
            저장
          </button>
        </div>
      </form>
    </div>
  );
}
