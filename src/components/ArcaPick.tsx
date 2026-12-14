import { useState } from 'react';
import { cardImage } from '../data/tarot/cards';
import type { ArcaRound } from '../lib/arca-client';
import { CardBack } from './Tarot';

/**
 * 카드 고르기 (노션 아르카 1.1 「선택과 확정」): 운세·자유 질문은 5장 중 1장, 3장 리딩은 5장 중 3장, 5장 리딩은 7장 중 5장,
 * 확장은 5장 중 2장. 고른 순서와 남은 수량을 보여 주고, 정해진 수량을 채웠을 때만 확정할 수 있다.
 * '다시 고르기'는 확정 전 선택만 푼다. 어느 자리를 골라도 카드는 서버가 이미 뽑아 둔 배열이다 (고른 순서대로 그 배열의 카드가 열린다).
 */
export default function ArcaPick({ round, reveal, onDone }: { round: ArcaRound; reveal: () => Promise<ArcaRound>; onDone: (r: ArcaRound) => void }) {
  const [picked, setPicked] = useState<number[]>([]);
  const [busy, setBusy] = useState(false);
  const [shown, setShown] = useState<ArcaRound | null>(null);
  const [error, setError] = useState<string | null>(null);
  const locked = busy || shown !== null;
  const full = picked.length === round.pick;
  const tap = (i: number) => {
    if (locked) return;
    setError(null);
    setPicked((cur) => (cur.includes(i) ? cur.filter((x) => x !== i) : cur.length < round.pick ? [...cur, i] : cur));
  };
  const confirm = async () => {
    if (!full || locked) return;
    setBusy(true);
    try {
      const r = await reveal();
      setShown(r);
      window.setTimeout(() => onDone(r), 1300);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };
  // 새로 여는 카드: 확장이면 이미 가진 첫 카드를 뺀 나머지
  const fresh = shown ? shown.cards.slice(shown.kept) : [];
  const hint = shown ? '카드를 펼쳤어요' : full ? '이 카드로 할까요?' : round.pick === 1 ? '마음이 가는 카드 한 장을 골라요' : `마음이 가는 카드를 ${round.pick}장 골라요 · ${round.pick - picked.length}장 남았어요`;
  return (
    <div className="arca-pick" role="group" aria-label="카드 고르기">
      <p className="tarot-pick-hint" aria-live="polite">
        {hint}
      </p>
      <div className={`arca-fan of-${round.of}`}>
        {Array.from({ length: round.of }, (_, i) => {
          const order = picked.indexOf(i);
          const card = order >= 0 ? fresh[order] : undefined;
          return (
            <button
              key={i}
              className={`arca-slot${order >= 0 ? ' selected' : ''}${full && order < 0 ? ' dim' : ''}${card ? ' flipped' : ''}`}
              onClick={() => tap(i)}
              disabled={locked}
              aria-pressed={order >= 0}
              aria-label={`${i + 1}번째 카드${order >= 0 ? ` (${order + 1}번째로 고름, 다시 누르면 취소)` : ''}`}
            >
              <span className="tarot-inner">
                <span className="tarot-face back">
                  <CardBack />
                </span>
                <span className="tarot-face front">{card && <img src={cardImage(card.id)} alt="" className={card.reversed ? 'reversed' : ''} />}</span>
              </span>
              {order >= 0 && !card && round.pick > 1 && <span className="arca-order">{order + 1}</span>}
            </button>
          );
        })}
      </div>
      <div className="tarot-confirm">
        {!shown && picked.length > 0 && (
          <div className="arca-pick-actions">
            <button className="btn-secondary" onClick={() => setPicked([])} disabled={busy}>
              다시 고르기
            </button>
            <button className="btn-primary" onClick={() => void confirm()} disabled={busy || !full}>
              {busy ? '카드를 여는 중…' : '이 카드로 할게요'}
            </button>
          </div>
        )}
        {error && <p className="error">{error}</p>}
      </div>
    </div>
  );
}
