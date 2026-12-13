import { useState } from 'react';

/** 수집·이용 안내 — 시트의 '자세히 보기'와 마이 › 상담 기억에 같은 문구를 쓴다 (노션 최종기획안 1.9.1) */
export function MemoryDetail() {
  return (
    <div className="memory-detail">
      <dl>
        <dt>목적</dt>
        <dd>맞춤 상담과 캐릭터 사이의 상담 연속성 유지</dd>
        <dt>이용 항목</dt>
        <dd>사용자 식별값, 고민 주제, 관계 상황 요약, 마지막 상담 시각</dd>
        <dt>넣지 않는 것</dt>
        <dd>대화 원문, 카톡 캡처, 상대방 식별정보, 민감정보</dd>
        <dt>보유·이용 기간</dt>
        <dd>
          동의 후 만든 기억은 맞춤 상담에 필요한 동안만 보관해요. 회원은 최대 서비스 탈퇴 시까지, 비로그인 상태에서는 이번 임시 세션이 끝날 때까지만 보관해요. 그 전에 상담 기억을 끄면 연습방의 대화 노트를 제외한 공통 상담 기억을, 개별
          기억을 삭제하면 해당 기억을 지체 없이 지워요. 더 이상 필요하지 않은 기억도 바로 삭제해요.
        </dd>
        <dt>동의하지 않아도</dt>
        <dd>동의하지 않을 수 있어요. 그래도 모든 캐릭터와 대화할 수 있고, 자동으로 기억하는 것만 하지 않아요.</dd>
      </dl>
    </div>
  );
}

/**
 * 「지난 고민을 기억할까요?」 — 누구에게든 처음 '보내기'를 누를 때 한 번만 연다 (노션 최종기획안 1.9.1).
 * 고르기 전에는 쓰던 글을 서버로 보내지 않는다. 닫으면 보내지 않고 글을 그대로 둔다.
 */
export default function MemorySheet({ onChoose, onClose }: { onChoose: (remember: boolean) => void; onClose: () => void }) {
  const [detail, setDetail] = useState(false);
  const [busy, setBusy] = useState(false);
  const choose = (remember: boolean) => {
    if (busy) return; // 연속으로 눌러도 한 번만 보낸다
    setBusy(true);
    onChoose(remember);
  };
  return (
    <div className="sheet-backdrop" onClick={() => !busy && onClose()}>
      <div className="sheet memory-sheet" role="dialog" aria-modal="true" aria-label="지난 고민을 기억할까요?" onClick={(e) => e.stopPropagation()}>
        <div className="sheet-handle" />
        <h3>지난 고민을 기억할까요?</h3>
        <p>기억을 켜면 다음 상담에서 다른 캐릭터도 고민 주제와 요약을 참고할 수 있어요. 같은 이야기를 처음부터 설명하지 않아도 돼요.</p>
        <p>기억하지 않아도 모든 캐릭터와 대화할 수 있어요. 나중에 마이 → 상담 기억에서 바꿀 수 있어요.</p>
        <button className="btn-text" aria-expanded={detail} onClick={() => setDetail((v) => !v)}>
          (선택) 상담 기억을 위한 개인정보 수집·이용 자세히 보기 {detail ? '▴' : '▾'}
        </button>
        {detail && <MemoryDetail />}
        <div className="memory-actions">
          <button className="btn-primary" disabled={busy} onClick={() => choose(true)}>
            동의하고 보내기
          </button>
          <button className="btn-secondary" disabled={busy} onClick={() => choose(false)}>
            기억 없이 보내기
          </button>
          <button className="btn-text" disabled={busy} onClick={onClose}>
            닫기
          </button>
        </div>
      </div>
    </div>
  );
}
