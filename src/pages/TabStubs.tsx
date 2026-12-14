import { MARRIAGE_ITEMS } from '../lib/seohwa/marriage';
import { useEffect, useState } from 'react';
import type { HubCharacter } from '../App';
import { CHARACTERS, nameOf, type Character } from '../data/characters';
import { Avatar } from '../components/CharacterRow';
import { useSessionStore } from '../lib/sessions/context';
import { formatWhen, type Session } from '../lib/sessions/store';
import { AnalysisList } from '../components/AnalysesSheet';
import NicknameDialog from '../components/NicknameDialog';
import { saveNickname, useNickname } from '../lib/nickname';
import { MemoryDetail } from '../components/MemorySheet';
import { clearSettings, setMemory, syncSettings, useSettings } from '../lib/settings-client';
import { clearMemories, deleteMemory, editMemory, syncMemories, useMemories } from '../lib/memory-client';
import { MAX_MEMORY_SUMMARY, MEMORY_TOPIC_LABEL } from '../lib/memory';
import { byId } from '../data/characters';
import { logout, requestLogin, syncAccount, useAccount } from '../lib/auth-client';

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
 * 말투 설정은 최종기획안에 없어 뺐다 (2026-12-13). 말투는 사용자가 대화에서 요청하면 캐릭터가 따른다.
 */
const MY_LATER: { label: string; note: string }[] = [
  { label: '구매 내역', note: '준비 중' },
  { label: '구독 관리', note: '준비 중' },
];

export function MyTab() {
  const store = useSessionStore();
  const [open, setOpen] = useState<'vault' | 'memory' | null>(null);
  const settings = useSettings();
  const [memoryOff, setMemoryOff] = useState(false); // 끄기 전 확인 창
  const [memoryError, setMemoryError] = useState(false);
  const [memoryDetail, setMemoryDetail] = useState(false);
  const memories = useMemories();
  const account = useAccount();
  // 발급한 부적 (서버 보관). 다시 보는 것은 무료다
  const [talismans, setTalismans] = useState<{ id: string; talismanId: string; name: string; hanja: string; wish: string; meaning: string; action: string; createdAt: string }[]>([]);
  useEffect(() => {
    const f = (store as { feature?: <T>(m: 'GET', p: string) => Promise<T> | null }).feature;
    void f
      ?.call(store, 'GET', '/v1/seohwa/talismans')
      ?.then((r) => setTalismans((r as { items: typeof talismans }).items ?? []))
      .catch(() => {});
    // oxlint-disable-next-line react-hooks/exhaustive-deps -- 마이를 열 때와 로그인 상태가 바뀔 때
  }, [account.member]);
  // 타로 결과 (서버 보관): 카드·방향·질문·날짜. 다시 여는 것은 무료다
  const [kakaos, setKakaos] = useState<{ id: string; tier: string; stats: { period: { from: string; to: string }; valid: number }; report: { finding: string; insight: string }; at: string }[]>([]);
  const [marriages, setMarriages] = useState<{ period: string; spouseLine: string; years: number[]; owned: string[]; items: Record<string, { text: string } | undefined>; at: string }[]>([]);
  const [compares, setCompares] = useState<{ id: string; items: { id: string; difference: string; example: string }[]; closing: string; at: string }[]>([]);
  const [tarots, setTarots] = useState<{ id: string; product: string; cards: { id: number; name: string; orientation: string; position: string }[]; question: string[]; reading: string | null; at: string }[]>([]);
  useEffect(() => {
    const f = (store as { feature?: <T>(m: 'GET', p: string) => Promise<T> | null }).feature;
    void f
      ?.call(store, 'GET', '/v1/tarot/rounds')
      ?.then((r) => setTarots((r as { items: typeof tarots }).items ?? []))
      .catch(() => {});
    void f
      ?.call(store, 'GET', '/v1/seohwa/marriage')
      ?.then((r) => setMarriages((r as { items: typeof marriages }).items ?? []))
      .catch(() => {});
    void f
      ?.call(store, 'GET', '/v1/haein/compares')
      ?.then((r) => setCompares((r as { items: typeof compares }).items ?? []))
      .catch(() => {});
    void f
      ?.call(store, 'GET', '/v1/kakao/cases')
      ?.then((r) => setKakaos((r as { items: typeof kakaos }).items ?? []))
      .catch(() => {});
    // oxlint-disable-next-line react-hooks/exhaustive-deps -- 마이를 열 때와 로그인 상태가 바뀔 때
  }, [account.member]);
  const [editing, setEditing] = useState<{ id: string; text: string } | null>(null);
  const changeMemory = (on: boolean) => {
    setMemoryError(false);
    setMemory(store, on)
      .then(() => (on ? void syncMemories(store) : clearMemories()))
      .catch(() => setMemoryError(true));
  };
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
        {/* 로그인 상태. 토스 로그인이 붙기 전까지 시험 서버에서는 시험용 로그인으로 대신한다 */}
        <button
          className="my-row"
          onClick={() => {
            if (account.member) void logout(store);
            else void requestLogin('로그인하면 결과를 저장하고 더 많은 기능을 쓸 수 있어요.').then(() => syncAccount(store));
          }}
        >
          <span>{account.member ? (account.dev ? '시험용 로그인 중' : '로그인 중') : '로그인'}</span>
          <span className="my-note">{account.member ? '로그아웃' : account.devLogin ? '시험용 로그인' : '준비 중'}</span>
        </button>
        <div className="my-row" aria-label="크레딧 잔액">
          <span>크레딧 잔액</span>
          <span className="my-note">{account.member ? `${account.credits}크레딧${account.dev ? ' (시험용)' : ''}` : '로그인 후 확인'}</span>
        </div>
        <button className="my-row" onClick={() => setNickOpen(true)}>
          <span>닉네임</span>
          <span className="my-note">{nickname || '정하기'}</span>
        </button>
        <button className="my-row" aria-expanded={open === 'vault'} onClick={() => setOpen(open === 'vault' ? null : 'vault')}>
          <span>보관함</span>
          <span className="my-note">저장된 결과 {analyses.length + talismans.length + tarots.length + kakaos.length + marriages.length + compares.length}개</span>
        </button>
        {open === 'vault' && (
          <div className="my-panel">
            <AnalysisList items={analyses} />
            {talismans.length > 0 && (
              <div className="memory-list">
                <strong>부적</strong>
                {talismans.map((t) => (
                  <details key={t.id} className="memory-item">
                    <summary>
                      {t.name}({t.hanja}) · {new Date(t.createdAt).toLocaleDateString('ko-KR', { month: 'long', day: 'numeric' })}
                    </summary>
                    <img className="talisman-image" src={`/seohwa/talisman/${t.talismanId}.webp`} alt={`${t.name} 부적 도안`} />
                    <p>“{t.wish}”</p>
                    <p>{t.meaning}</p>
                    <p>{t.action}</p>
                  </details>
                ))}
              </div>
            )}
            {tarots.length > 0 && (
              <div className="memory-list">
                <strong>타로</strong>
                {tarots.map((t) => (
                  <details key={t.id} className="memory-item">
                    <summary>
                      {t.cards.map((c) => `${c.name} ${c.orientation}`).join(' · ')} · {new Date(t.at).toLocaleDateString('ko-KR', { month: 'long', day: 'numeric' })}
                    </summary>
                    <p>“{t.question[t.question.length - 1] ?? ''}”</p>
                    {(t.reading ?? '').split('\n').map((line, i) => (
                      <p key={i}>{line}</p>
                    ))}
                  </details>
                ))}
              </div>
            )}
            {marriages.length > 0 && (
              <div className="memory-list">
                <strong>결혼운</strong>
                {marriages.map((m) => (
                  <details key={m.period + m.at} className="memory-item">
                    <summary>
                      {m.period}년 · {m.spouseLine}
                    </summary>
                    {MARRIAGE_ITEMS.filter((i) => m.items[i.id]).map((i) => (
                      <p key={i.id}>
                        <strong>
                          {i.no} {i.title}
                        </strong>{' '}
                        {m.items[i.id]!.text}
                      </p>
                    ))}
                  </details>
                ))}
              </div>
            )}
            {compares.length > 0 && (
              <div className="memory-list">
                <strong>성향 비교</strong>
                {compares.map((c) => (
                  <details key={c.id} className="memory-item">
                    <summary>두 사람의 성향 비교 · {new Date(c.at).toLocaleDateString('ko-KR', { month: 'long', day: 'numeric' })}</summary>
                    {c.items.map((x) => (
                      <p key={x.id}>
                        {x.difference} {x.example}
                      </p>
                    ))}
                    <p>{c.closing}</p>
                  </details>
                ))}
              </div>
            )}
            {kakaos.length > 0 && (
              <div className="memory-list">
                <strong>카톡 조사</strong>
                {kakaos.map((k) => (
                  <details key={k.id} className="memory-item">
                    <summary>
                      {k.stats.period.from} ~ {k.stats.period.to} · 메시지 {k.stats.valid.toLocaleString('ko-KR')}개 · {new Date(k.at).toLocaleDateString('ko-KR', { month: 'long', day: 'numeric' })}
                    </summary>
                    <p>{k.report.finding}</p>
                    <p>{k.report.insight}</p>
                  </details>
                ))}
              </div>
            )}
          </div>
        )}
        <button
          className="my-row"
          aria-expanded={open === 'memory'}
          onClick={() => {
            if (open !== 'memory') void syncSettings(store).then(() => syncMemories(store));
            setOpen(open === 'memory' ? null : 'memory');
          }}
        >
          <span>상담 기억</span>
          <span className="my-note">{settings.memory.on ? '켜짐' : '꺼짐'}</span>
        </button>
        {open === 'memory' && (
          <div className="my-panel">
            <div className="proactive-row">
              <span>
                <strong>지난 고민 기억하기</strong>
                <em>{settings.memory.on ? '켜짐' : '꺼짐'}</em>
              </span>
              <button role="switch" aria-checked={settings.memory.on} aria-label="상담 기억" className={`switch${settings.memory.on ? ' on' : ''}`} onClick={() => (settings.memory.on ? setMemoryOff(true) : changeMemory(true))}>
                <i />
              </button>
            </div>
            <p className="hint">상담 기억을 끄면 저장된 기억은 삭제되지만 연습방의 대화 노트는 남아요. 연습방을 삭제하면 해당 방의 대화 기록과 노트가 함께 삭제돼요.</p>
            {memoryError && <p className="error">저장하지 못했어요. 다시 시도해 주세요.</p>}
            <p className="card-title">저장된 기억</p>
            <p className="empty">아직 저장된 기억이 없어요.</p>
            <button className="btn-text" aria-expanded={memoryDetail} onClick={() => setMemoryDetail((v) => !v)}>
              개인정보 수집·이용 안내 {memoryDetail ? '▴' : '▾'}
            </button>
            {memoryDetail && <MemoryDetail />}
            {settings.memory.on && (
              <div className="memory-list">
                <strong>저장한 요약</strong>
                {memories.length === 0 && <p className="hint">아직 저장한 기억이 없어요. 기억을 켠 뒤에 시작한 상담에서 보낸 고민만 요약해요.</p>}
                {memories.map((m) => (
                  <div key={m.id} className="memory-item">
                    <span className="memory-meta">
                      {byId(m.character)?.display ?? byId(m.character)?.name ?? '상담'}
                      {m.topic ? ` · ${MEMORY_TOPIC_LABEL[m.topic]}` : ''} · {new Date(m.lastAt).toLocaleDateString('ko-KR', { month: 'long', day: 'numeric' })}
                    </span>
                    {editing?.id === m.id ? (
                      <>
                        <textarea className="text-input" rows={2} maxLength={MAX_MEMORY_SUMMARY} value={editing.text} onChange={(e) => setEditing({ id: m.id, text: e.target.value })} aria-label="요약 수정" />
                        <span className="memory-actions">
                          <button className="btn-text" disabled={!editing.text.trim()} onClick={() => void editMemory(store, m.id, editing.text).then(() => setEditing(null), () => setMemoryError(true))}>
                            저장
                          </button>
                          <button className="btn-text" onClick={() => setEditing(null)}>
                            취소
                          </button>
                        </span>
                      </>
                    ) : (
                      <>
                        <p>{m.summary}</p>
                        <span className="memory-actions">
                          <button className="btn-text" onClick={() => setEditing({ id: m.id, text: m.summary })}>
                            수정
                          </button>
                          <button className="btn-text" onClick={() => void deleteMemory(store, m.id).catch(() => setMemoryError(true))}>
                            삭제
                          </button>
                        </span>
                      </>
                    )}
                  </div>
                ))}
              </div>
            )}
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
      <p className="foot-note">AI가 만든 의견이며 전문 상담을 대신하지 않아요.</p>
      {memoryOff && (
        <div className="confirm-backdrop" onClick={() => setMemoryOff(false)}>
          <div className="confirm" role="alertdialog" aria-modal="true" aria-label="상담 기억 끄기" onClick={(e) => e.stopPropagation()}>
            <p>저장된 상담 기억은 다시 켜도 복구되지 않아요. 연습방의 대화 노트는 유지돼요.</p>
            <div className="confirm-actions">
              <button autoFocus onClick={() => setMemoryOff(false)}>
                취소
              </button>
              <button
                className="danger"
                onClick={() => {
                  setMemoryOff(false);
                  changeMemory(false);
                }}
              >
                끄기
              </button>
            </div>
          </div>
        </div>
      )}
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
                  clearSettings();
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
