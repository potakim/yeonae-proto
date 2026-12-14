import { ARCA_ENTRY_AI, ARCA_ENTRY_NOTE, ARCA_ENTRY_PRICE } from '../data/tarot/lines';

/**
 * 07-1 입장 (노션 아르카 1.1): 홈의 '연애타로'에서 들어오면 아르카의 방과 '입장한다'가 먼저 보인다.
 * 누르면 아르카가 인사한다. 비로그인에게는 질문을 로그인 없이 쓸 수 있다는 안내를 함께 보인다.
 */
export default function ArcaGate({ member, onEnter }: { member: boolean; onEnter: () => void }) {
  return (
    <div className="shrine arca-gate step-off" role="region" aria-label="아르카의 방 입장">
      <img className="shrine-bg off" src="/tarot/room-start.webp" alt="" />
      <div className="shrine-panel">
        <p className="shrine-name">타로마스터 아르카</p>
        {!member && <p className="shrine-note">{ARCA_ENTRY_NOTE}</p>}
        <p className="shrine-note">{ARCA_ENTRY_PRICE}</p>
        <button className="btn-primary" onClick={onEnter}>
          입장한다
        </button>
        <p className="shrine-foot">{ARCA_ENTRY_AI}</p>
      </div>
    </div>
  );
}
