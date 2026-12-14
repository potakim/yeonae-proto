import { useEffect, useState } from 'react';
import { Avatar } from './CharacterRow';
import { byId, type Character } from '../data/characters';
import { TURNS_LOGIN_LINE } from '../data/pricing';
import { requestLogin } from '../lib/auth-client';
import type { SessionStore, TurnInfo } from '../lib/sessions/store';

/** 일반 연애상담 네 명 (홈의 순서) */
export const COUNSELOR_IDS = ['hub-f', 'seonghyun', 'hub-m', 'soeun'] as const;
/** 이름만 (성 빼고): 김고은 → 고은 */
export const shortName = (c: Character) => c.name.slice(1);
/** 받침에 따라 과/와, 이랑/랑 */
const hasBatchim = (word: string) => (word.charCodeAt(word.length - 1) - 0xac00) % 28 > 0;
export const withGwa = (word: string) => `${word}${hasBatchim(word) ? '과' : '와'}`;
/** 노션에 문장이 없어 앱이 정한 문구 (임시) → 기획 확인 목록 */
const T = {
  title: '다른 관점도 듣기',
  anon: '상담사를 바꿔도 남은 턴은 그대로예요. 로그인 전에는 한 번만 바꿀 수 있어요.',
  member: '방을 옮기는 것만으로는 턴을 쓰지 않아요. 새 답변부터 그 상담사의 턴을 써요.',
  draftHint: '아래 내용만 새 상담사에게 보내요. 보내기 전에 고칠 수 있어요.',
};

type Feature = <R>(m: 'GET', p: string) => Promise<R> | null;

/**
 * 상담사 변경 (노션 최종기획안 1.2): 현재 방을 유지한 채 다른 상담사와 남은 횟수를 보여 준다.
 *  - 비로그인: 공용 5턴이 남아 있으면 한 번 바꿀 수 있다 ('성현과 남은 3턴 이어가기'). 두 번째 변경은 로그인 안내.
 *  - 회원: '새로 시작'과 '고민을 정리해서 전달'을 구분한다. 전달할 내용은 확인·수정한 뒤 고른 상담사에게만 보낸다.
 * 방을 옮기는 동작에는 차감이 없다.
 */
export default function SwitchSheet({ store, current, currentLeft, member, draft, onPick, onClose }: { store: SessionStore; current: Character; currentLeft: number | null; member: boolean; draft: string; onPick: (characterId: string, text: string | null) => void; onClose: () => void }) {
  const [turns, setTurns] = useState<Record<string, TurnInfo>>({});
  const [send, setSend] = useState<{ to: Character; text: string } | null>(null);
  useEffect(() => {
    const feature = (store as { feature?: Feature }).feature?.bind(store);
    let alive = true;
    for (const id of COUNSELOR_IDS) {
      if (id === current.id) continue;
      void feature?.<TurnInfo>('GET', `/v1/turns?character=${id}`)
        ?.then((t) => alive && setTurns((prev) => ({ ...prev, [id]: t })))
        .catch(() => {});
    }
    return () => {
      alive = false;
    };
  }, [store, current.id, member]);
  const others = COUNSELOR_IDS.filter((id) => id !== current.id).flatMap((id) => {
    const c = byId(id);
    return c ? [c] : [];
  });

  return (
    <div className="sheet-backdrop" onClick={onClose}>
      <div className="sheet switch-sheet" role="dialog" aria-modal="true" aria-label={T.title} onClick={(e) => e.stopPropagation()}>
        <div className="sheet-handle" />
        {send ? (
          <>
            <h3>{send.to.name}에게 보낼 내용</h3>
            <p className="hint">{T.draftHint}</p>
            <textarea className="question" rows={4} maxLength={500} value={send.text} onChange={(e) => setSend({ ...send, text: e.target.value })} aria-label="새 상담사에게 보낼 말" />
            <div className="memory-actions">
              <button className="btn-primary" disabled={!send.text.trim()} onClick={() => onPick(send.to.id, send.text.trim())}>
                {send.to.name}에게 보내기
              </button>
              <button className="btn-text" onClick={() => setSend(null)}>
                뒤로
              </button>
            </div>
          </>
        ) : (
          <>
            <h3>{T.title}</h3>
            <p className="hint">{member ? T.member : T.anon}</p>
            {others.map((c) => {
              const t = turns[c.id];
              return (
                <div key={c.id} className="switch-row">
                  <Avatar c={c} size={40} />
                  <div className="switch-who">
                    <strong>{c.name}</strong>
                    <span>{c.roleLine}</span>
                    {member && t && (
                      <small>
                        전용 {t.dedicated ?? 0}턴 · 공용 {(t.daily ?? 0) + (t.shared ?? 0)}턴 남음
                      </small>
                    )}
                  </div>
                  {member ? (
                    <div className="switch-actions">
                      <button className="btn-secondary" onClick={() => onPick(c.id, null)}>
                        새로 시작
                      </button>
                      <button className="btn-secondary" onClick={() => setSend({ to: c, text: draft })}>
                        고민을 정리해서 전달
                      </button>
                    </div>
                  ) : !t ? null : t.left > 0 ? (
                    <button className="btn-secondary" onClick={() => onPick(c.id, null)}>
                      {withGwa(shortName(c))} 남은 {t.left}턴 이어가기
                    </button>
                  ) : (
                    // 두 번째 변경(원래 상담사로 돌아가는 것 포함)이나 5턴 소진: 로그인 안내. 취소하면 지금 상담사와 남은 턴을 쓴다
                    <button className="btn-secondary" onClick={() => void requestLogin(TURNS_LOGIN_LINE)}>
                      로그인하고 이어가기
                    </button>
                  )}
                </div>
              );
            })}
            <button className="btn-text" onClick={onClose}>
              {withGwa(shortName(current))} 계속 이야기하기{currentLeft !== null && !member ? ` · 남은 ${currentLeft}턴` : ''}
            </button>
          </>
        )}
      </div>
    </div>
  );
}
