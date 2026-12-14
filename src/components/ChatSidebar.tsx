import { Icon } from './Icon';
import { useState } from 'react';
import type { Character } from '../data/characters';
import { useSessionStore } from '../lib/sessions/context';
import { formatWhen, type Session } from '../lib/sessions/store';
import { AnalysisList } from './AnalysesSheet';
import SessionSheet from './SessionSheet';
import { proactiveOf, setProactive, useSettings } from '../lib/settings-client';

/** 대화방 사이드바 (화면설계서 §7.2) */
export default function ChatSidebar({
  c,
  name,
  current,
  onSwitch,
  onClose,
  onExit,
  onEditNote,
}: {
  c: Character;
  name: string;
  current: Session;
  onSwitch: (s: Session) => void;
  onClose: () => void;
  /** 지금 보던 방을 지운 뒤 목록을 닫을 때 — 돌아갈 방이 없으므로 상담방 밖으로 나간다 */
  onExit: () => void;
  /** 연습방 행의 더보기 → 대화 노트 수정: 그 방의 상대 노트를 연다 (노션 일반 연애상담 BM 「대화 노트 수정」) */
  onEditNote?: (s: Session) => void;
}) {
  const store = useSessionStore();
  const [sheet, setSheet] = useState(false);
  const [menuFor, setMenuFor] = useState<string | null>(null);
  const [memoOpen, setMemoOpen] = useState(false);
  // 이름 수정·삭제는 앱 안의 팝업으로 묻는다 (브라우저 기본 창을 쓰지 않는다 — 토스 웹뷰에서 막힐 수 있다)
  const [renaming, setRenaming] = useState<{ s: Session; title: string } | null>(null);
  const [deleting, setDeleting] = useState<Session | null>(null);
  // 지금 보던 방을 지웠다 → 이 캐릭터의 대화방 목록에 머문다 (노션 최종기획안 1.9.3). 다른 방으로 자동 이동하지 않는다
  const [gone, setGone] = useState(false);
  // 이 캐릭터의 선톡 받기 (노션 최종기획안 1.9.3): 사용자×캐릭터 단위. 이력이 없으면 켜짐. 켜는 것만으로 메시지를 보내지 않는다
  const settings = useSettings();
  const proactive = proactiveOf(settings, c.id);
  const [proactiveError, setProactiveError] = useState(false);
  const toggleProactive = () => {
    setProactiveError(false);
    setProactive(store, c.id, !proactive).catch(() => setProactiveError(true)); // 실패하면 이전 상태로 돌아간다
  };
  const close = gone ? onExit : onClose;
  const sessions = store.listSessions(c.id);
  const analyses = store.listAnalyses();
  const partnerAnalyses = current.partnerId ? analyses.filter((a) => a.partnerId === current.partnerId) : [];

  const rename = () => {
    if (!renaming) return;
    const t = renaming.title.trim();
    if (t) store.updateSession(renaming.s.id, { title: t.slice(0, 30) });
    setRenaming(null);
  };
  const remove = (s: Session) => {
    store.deleteSession(s.id);
    setDeleting(null);
    if (s.id === current.id) setGone(true);
  };

  return (
    <div className="drawer-backdrop" onClick={close}>
      <aside className={`drawer${gone ? ' full' : ''}`} onClick={(e) => e.stopPropagation()} aria-label="대화방 목록">
        <div className="drawer-head">
          <strong>{name}</strong>
          <button className="icon-btn" onClick={close} aria-label={gone ? '홈으로' : '닫기'}>
            <Icon name="close" size={18} />
          </button>
        </div>

        {!gone && (
          <div className="proactive">
            <div className="proactive-row">
              <span>
                <strong>이 캐릭터의 선톡 받기</strong>
                <em>{proactive ? '켜짐' : '꺼짐'}</em>
              </span>
              <button role="switch" aria-checked={proactive} aria-label="이 캐릭터의 선톡 받기" className={`switch${proactive ? ' on' : ''}`} onClick={toggleProactive}>
                <i />
              </button>
            </div>
            <p className="hint">이 캐릭터가 앱 안에서 먼저 보내는 메시지를 받을 수 있어요.</p>
            {proactiveError && <p className="error">저장하지 못했어요. 다시 시도해 주세요.</p>}
          </div>
        )}

        <h4>새로운 상담</h4>
        <button className="drawer-row primary" onClick={() => setSheet(true)}>
          <Icon name="plus" />새 상담
        </button>

        <h4>나눈 대화방</h4>
        {gone && <p className="hint">대화방을 삭제했어요.</p>}
        {sessions.length === 0 && <p className="hint">남은 대화방이 없어요. 새 상담을 시작해 보세요.</p>}
        {sessions.map((s) => (
          <div key={s.id} className={`drawer-session${!gone && s.id === current.id ? ' active' : ''}`}>
            <button className="drawer-row" onClick={() => onSwitch(s)} onContextMenu={(e) => (e.preventDefault(), setMenuFor(s.id))}>
              <span className="drawer-title">
                {s.pinned && <Icon name="pin" size={14} />}
                {s.title}
              </span>
              {/* 연습방: 이름·담당·생성 시각·설정 여부만 보인다. 노트 내용이나 상대 별칭은 미리 보여 주지 않는다 */}
              <span className="muted">{s.kind === 'practice' ? `연습 · ${c.name} · ${formatWhen(s.createdAt)} · ${s.noteConfirmed ? '노트 확인' : '노트 미확인'}` : formatWhen(s.updatedAt)}</span>
            </button>
            <button className="icon-btn small" onClick={() => setMenuFor(menuFor === s.id ? null : s.id)} aria-label={`${s.title} 메뉴`}>
              ⋯
            </button>
            {menuFor === s.id && (
              <div className="drawer-menu">
                {s.kind === 'practice' && onEditNote && <button onClick={() => (setMenuFor(null), onEditNote(s))}>대화 노트 수정</button>}
                <button onClick={() => (setRenaming({ s, title: s.title }), setMenuFor(null))}>이름 수정</button>
                <button className="danger" onClick={() => (setDeleting(s), setMenuFor(null))}>
                  삭제
                </button>
              </div>
            )}
          </div>
        ))}

        <h4>저장된 분석</h4>
        {current.partnerId && partnerAnalyses.length > 0 && (
          <>
            <p className="hint">이 상담의 상대와 관련</p>
            <AnalysisList items={partnerAnalyses} compact />
          </>
        )}
        <AnalysisList items={analyses.filter((a) => !partnerAnalyses.includes(a)).slice(0, 8)} compact />

        {!gone && (
          <h4>
            <button className="btn-text" onClick={() => setMemoOpen((o) => !o)}>
              이 상담에서 기억하는 내용 {memoOpen ? '▴' : '▾'}
            </button>
          </h4>
        )}
        {!gone && memoOpen && (
          <div className="memo-box">
            <p>
              <b>상황</b> {current.memo.situation} · <b>고민</b> {current.memo.concern || '없음'}
            </p>
            <p>
              <b>상대</b> {current.memo.partner || '없음'}
            </p>
            <ul>{current.memo.facts.map((f) => <li key={f}>{f}</li>)}</ul>
            <button className="btn-text danger" onClick={() => store.updateSession(current.id, { memo: { situation: '모름', concern: '', partner: '', facts: [], pref: '' } })}>
              기억 지우기
            </button>
          </div>
        )}
        {!gone && <p className="hint">대화방을 삭제하면 대화가 지워져요. 보관함에 따로 저장한 결과는 보관함에서 삭제할 수 있어요.</p>}
      </aside>
      {renaming && (
        <div className="confirm-backdrop" onClick={(e) => (e.stopPropagation(), setRenaming(null))}>
          <form className="confirm" role="dialog" aria-modal="true" aria-label="대화방 이름 수정" onClick={(e) => e.stopPropagation()} onSubmit={(e) => (e.preventDefault(), rename())}>
            <strong>대화방 이름 수정</strong>
            <input autoFocus value={renaming.title} maxLength={30} onChange={(e) => setRenaming({ ...renaming, title: e.target.value })} aria-label="대화방 이름" />
            <div className="confirm-actions">
              <button type="button" onClick={() => setRenaming(null)}>
                취소
              </button>
              <button type="submit" className="primary" disabled={!renaming.title.trim()}>
                저장
              </button>
            </div>
          </form>
        </div>
      )}
      {deleting && (
        <div className="confirm-backdrop" onClick={(e) => (e.stopPropagation(), setDeleting(null))}>
          <div className="confirm" role="alertdialog" aria-modal="true" aria-label="대화방 삭제" onClick={(e) => e.stopPropagation()}>
            {/* 문구는 노션 최종기획안 1.9.3 그대로 */}
            <p>대화방을 삭제하면 대화기록과 대화 노트가 모두 사라집니다. 정말 삭제하시겠습니까?</p>
            {deleting.kind === 'practice' && <p className="hint">남은 무료 조언과 적립 횟수는 유지돼요.</p>}
            <div className="confirm-actions">
              <button autoFocus onClick={() => setDeleting(null)}>취소</button>
              <button className="danger" onClick={() => remove(deleting)}>
                삭제
              </button>
            </div>
          </div>
        </div>
      )}
      {sheet && (
        <SessionSheet
          c={c}
          onClose={() => setSheet(false)}
          onStart={(s) => {
            setSheet(false);
            onSwitch(s);
          }}
        />
      )}
    </div>
  );
}
