import { useState } from 'react';
import { MAX_CHARS } from '../lib/ai/chat';
import type { Handoff } from '../data/handoff';

/**
 * 보낼 내용 확인 (노션 최종기획안 1.3.1 「보낼 내용 확인 · 03-A2·A5·A8·A11」).
 * 현재 고민(수정 가능), 함께 보낼 상담 요약(사실 2개 기본 선택, '대화 원문'은 기본 해제), 연결 캐릭터에게 묻고 싶은 말(수정 가능).
 * 사용자가 확인한 범위만 넘긴다. 취소하면 원래 상담방에 남고 제안 카드도 그대로다. 시트를 열고 고치는 것은 턴을 쓰지 않는다.
 */
export default function HandoffConfirmSheet({
  pair,
  concern,
  facts,
  transcript,
  ask,
  onSend,
  onCancel,
}: {
  pair: Handoff;
  concern: string;
  /** 같은 방 문답에서 뽑힌 사실 (상담 메모) */
  facts: string[];
  /** 이 방에서 내가 보낸 말 (대화 원문을 고르면 함께 보낸다) */
  transcript: string[];
  ask: string;
  onSend: (text: string) => void;
  onCancel: () => void;
}) {
  const [worry, setWorry] = useState(concern);
  const [picked, setPicked] = useState<boolean[]>(() => facts.map((_, i) => i < 2));
  const [raw, setRaw] = useState(false);
  const [question, setQuestion] = useState(ask);
  const text = [
    worry.trim(),
    ...facts.filter((_, i) => picked[i]),
    ...(raw ? transcript.slice(-3).map((t) => `“${t}”`) : []),
    question.trim(),
  ]
    .filter(Boolean)
    .join('\n')
    .slice(0, MAX_CHARS);
  return (
    <div className="sheet-backdrop" onClick={onCancel}>
      <div className="sheet handoff-sheet" role="dialog" aria-modal="true" aria-label={`${pair.targetName}에게 보낼 내용`} onClick={(e) => e.stopPropagation()}>
        <h3>{pair.targetName}에게 보낼 내용</h3>
        <p className="hint">고른 내용만 보내요. 보내기 전에는 아무것도 넘어가지 않아요.</p>
        <label className="handoff-field">
          현재 고민
          <textarea className="text-input" rows={2} maxLength={120} value={worry} onChange={(e) => setWorry(e.target.value)} />
        </label>
        <div className="handoff-field">
          함께 보낼 상담 요약
          {facts.length === 0 && <span className="hint">함께 보낼 요약이 없어요.</span>}
          {facts.map((f, i) => (
            <label key={i} className="handoff-check">
              <input type="checkbox" checked={picked[i]} onChange={() => setPicked((p) => p.map((v, k) => (k === i ? !v : v)))} />
              <span>{f}</span>
            </label>
          ))}
          <label className="handoff-check">
            <input type="checkbox" checked={raw} onChange={() => setRaw((v) => !v)} />
            <span>대화 원문 (내가 보낸 최근 말)</span>
          </label>
        </div>
        <label className="handoff-field">
          {pair.targetName}에게 묻고 싶은 말
          <textarea className="text-input" rows={2} maxLength={120} value={question} onChange={(e) => setQuestion(e.target.value)} />
        </label>
        <button className="btn-primary" disabled={!text.trim()} onClick={() => onSend(text)}>
          {pair.send}
        </button>
        <button className="btn-text" onClick={onCancel}>
          {pair.cancel}
        </button>
      </div>
    </div>
  );
}
