import { useState } from 'react';
import { SPEECH_OPTIONS, loadSpeech, saveSpeech, type SpeechSetting } from '../lib/speech';
import type { HubCharacter } from '../App';
import { CHARACTERS, nameOf, type Character } from '../data/characters';
import { Avatar } from '../components/CharacterRow';
import { useSessionStore } from '../lib/sessions/context';
import { formatWhen, type Session } from '../lib/sessions/store';
import { AnalysisList } from '../components/AnalysesSheet';
import NicknameDialog from '../components/NicknameDialog';
import { saveNickname, useNickname } from '../lib/nickname';

// 대화 탭 — 캐릭터별 최근 세션 (화면설계서 §6.1). 탭하면 그 캐릭터의 가장 최근 세션으로.
export function TalkTab({ hub, onOpen, onResume }: { hub: HubCharacter; onOpen: (c: Character) => void; onResume: (c: Character, s: Session) => void }) {
  const store = useSessionStore();
  const latest = new Map<string, Session>();
  for (const s of store.listSessions()) if (!latest.has(s.character)) latest.set(s.character, s);
  const rows = [...latest.values()].sort((a, b) => b.updatedAt - a.updatedAt).map((s) => ({ s, c: CHARACTERS.find((x) => x.id === s.character)! })).filter((r) => r.c);
  return (
    <div className="talk">
      <h1 className="tab-title">대화</h1>
      {rows.length === 0 ? (
        <div className="card">
          <p>아직 대화가 없어요. 홈에서 캐릭터를 골라 시작해 보세요.</p>
        </div>
      ) : (
        <div className="list-card">
          {rows.map(({ s, c }, i) => {
            const count = store.listSessions(c.id).length;
            return (
              <button key={c.id} className={`chat-list-row${i === rows.length - 1 ? ' last' : ''}`} onClick={() => onResume(c, s)} onContextMenu={(e) => (e.preventDefault(), onOpen(c))}>
                <Avatar c={c} size={52} />
                <span className="chat-list-text">
                  <strong>
                    {nameOf(c, hub)} <em className="ai-badge">AI</em>
                  </strong>
                  <span>눌러서 이어가기</span>
                </span>
                <span className="chat-list-meta">
                  <span>{formatWhen(s.updatedAt)}</span>
                  {count > 1 && <em className="pill violet">{count}개 상담</em>}
                </span>
              </button>
            );
          })}
        </div>
      )}
      <p className="foot-note">목록에는 대화 내용이 보이지 않아요. 대화방 이름 수정과 삭제는 대화방 오른쪽 위 ⋯에서 할 수 있어요.</p>
    </div>
  );
}

/**
 * 마이 (노션 최종기획안 2.5): 보관함, 상담 기억, 크레딧 잔액, 구매 내역, 구독 관리, 내 데이터 삭제, 문의.
 * 지금 동작하는 것은 보관함과 내 데이터 삭제다. 나머지는 로그인·결제가 붙은 뒤 열리므로 '준비 중'으로 표시한다.
 * 말투 설정은 최종기획안에 없지만 유지 여부가 정해지지 않아 그대로 둔다.
 */
const MY_LATER: { label: string; note: string }[] = [
  { label: '상담 기억', note: '준비 중' },
  { label: '크레딧 잔액', note: '준비 중' },
  { label: '구매 내역', note: '준비 중' },
  { label: '구독 관리', note: '준비 중' },
];

export function MyTab() {
  const store = useSessionStore();
  const [speech, setSpeech] = useState<SpeechSetting>(loadSpeech);
  const [open, setOpen] = useState<'vault' | null>(null);
  const [wiping, setWiping] = useState(false);
  const nickname = useNickname();
  const [nickOpen, setNickOpen] = useState(false);
  const analyses = store.listAnalyses();
  const sessions = store.listSessions();
  const onServer = sessions.some((x) => x.remote);
  return (
    <div className="talk">
      <h1 className="tab-title">마이</h1>
      <div className="list-card">
        <button className="my-row" onClick={() => setNickOpen(true)}>
          <span>닉네임</span>
          <span className="my-note">{nickname || '정하기'}</span>
        </button>
        <button className="my-row" aria-expanded={open === 'vault'} onClick={() => setOpen(open === 'vault' ? null : 'vault')}>
          <span>보관함</span>
          <span className="my-note">저장된 결과 {analyses.length}개</span>
        </button>
        {open === 'vault' && (
          <div className="my-panel">
            <AnalysisList items={analyses} />
          </div>
        )}
        {MY_LATER.map((r) => (
          <button key={r.label} className="my-row" disabled>
            <span>{r.label}</span>
            <span className="my-note">{r.note}</span>
          </button>
        ))}
        <button className="my-row" onClick={() => setWiping(true)}>
          <span>내 데이터 삭제</span>
          <span className="my-note">
            상담 {sessions.length}개 · 상대 {store.listPartners().length}명
          </span>
        </button>
        <button className="my-row last" disabled>
          <span>문의</span>
          <span className="my-note">준비 중</span>
        </button>
      </div>
      <div className="card">
        <p className="card-title">말투</p>
        <div className="segmented" role="radiogroup" aria-label="말투">
          {SPEECH_OPTIONS.map((o) => (
            <button
              key={o.value}
              role="radio"
              aria-checked={speech === o.value}
              className={speech === o.value ? 'active' : ''}
              onClick={() => {
                saveSpeech(o.value);
                setSpeech(o.value);
              }}
            >
              {o.label}
            </button>
          ))}
        </div>
        <p className="hint">존댓말이나 반말을 고르면 성현·소영과 서화가 그 말투로 답해요. 고은과 기훈은 늘 반말로 이야기해요.</p>
      </div>
      <p className="foot-note">AI가 만든 의견이며 전문 상담을 대신하지 않아요.</p>
      {nickOpen && <NicknameDialog current={nickname} onClose={() => setNickOpen(false)} />}
      {wiping && (
        <div className="confirm-backdrop" onClick={() => setWiping(false)}>
          <div className="confirm" role="alertdialog" aria-modal="true" aria-label="내 데이터 삭제" onClick={(e) => e.stopPropagation()}>
            <p>{onServer ? '이 기기와 서버에 저장된 대화방·상대 정보·보관함의 결과와 닉네임을 모두 삭제할까요? 되돌릴 수 없어요.' : '이 기기에 저장된 대화방·상대 정보·보관함의 결과와 닉네임을 모두 삭제할까요? 되돌릴 수 없어요.'}</p>
            <div className="confirm-actions">
              <button autoFocus onClick={() => setWiping(false)}>
                취소
              </button>
              <button
                className="danger"
                onClick={() => {
                  store.clearAll();
                  saveNickname('');
                  setWiping(false);
                }}
              >
                삭제
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
