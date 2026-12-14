import { useEffect, useRef, useState } from 'react';
import { Avatar } from '../components/CharacterRow';
import MemorySheet from '../components/MemorySheet';
import { byId, type Character } from '../data/characters';
import { HAEIN_LOGIN_LINE, HAEIN_SAVE_LOGIN_LINE, HAEIN_TURNS } from '../data/pricing';
import { strongCrisis } from '../lib/ai/chat';
import { AI_NOTICE } from '../lib/ai/client';
import { getAccount, requestLogin, setAccount, useAccount } from '../lib/auth-client';
import { useNickname } from '../lib/nickname';
import { COMPARE_ITEMS, COMPARE_LINES, COMPARE_PRICE } from '../lib/personality/compare';
import CompareSheet from '../components/CompareSheet';
import { HAEIN_QUESTIONS, HAEIN_TEST_NOTE, answerLabel, answeredBehaviors, asksTest, verdictOf, verdictSummary } from '../lib/personality/haein';
import { AXIS_LABEL, LIKERT, POLE_LABEL } from '../lib/personality/questions';
import { TYPE_PROFILES } from '../lib/personality/types';
import { useSessionStore } from '../lib/sessions/context';
import { dateTitle, type HaeinMeta, type Session, type StoredMsg } from '../lib/sessions/store';
import { claimMemorySheet, setMemory } from '../lib/settings-client';

/** 노션 이해인 1절·3절의 고정 문구. (임시)는 노션에 문장이 없어 앱이 정한 것 → 기획 확인 목록 */
const GREETING = '편하게 들려주세요. 두 분 사이에서 어떤 장면이 마음에 남았어요?';
const TOPICS = ['연락이 달라졌어요', '데이트 준비가 늘 제 몫이에요', '성향 검사부터 해볼래요'];
const LETTER_INVITE = '고민이 좀 풀리셨나요? 제 대화가 도움이 됐다면 기뻐요. 오늘 얘기한 내용을 간단하게 확인해보시겠어요?';
const HEADER_SUB = '성격 · 연애심리 상담';
const WHO = '이해인 선생님';
const FREE_NOTE = '기본 검사와 결과 보기는 무료예요.'; // (임시)
const COUNSEL_LINE = '이 마음을 어떻게 전할지, 고은과 같이 정리해 볼까요?'; // (임시: 노션 예시는 사연에 맞춘 문장)
const COUNSELORS = ['hub-f', 'seonghyun', 'hub-m', 'soeun'];

type Feature = <T>(m: 'GET' | 'POST', p: string, b?: unknown) => Promise<T> | null;
interface ChatRes {
  category: 'normal' | 'safety';
  reply: string;
  myLine: string;
  sayLine: string;
  survey: string[];
  ending: boolean;
  charged: number | null;
  counted?: 'explain' | null;
  turns: { left: number; credits: number };
}
const errOf = (e: unknown) => e as { code?: string | null; message?: string; data?: { price?: number; credits?: number } };
const note = (content: string, kind: HaeinMeta['kind'] = 'note'): StoredMsg => ({ role: 'assistant', content, fixed: true, haein: { kind } });

/**
 * 이해인 선생님의 방 (노션 최종기획안 이해인 1~4절).
 * 첫인사 → 직접 입력 또는 추천 주제 초안 → 보낸 문장이 검사 요청이면 빠른 16문항(로그인 없이, 무료), 고민이면 자유 상담(보낼 때 로그인, 최초 3턴).
 * 결과 아래: 이 답으로 상담하기 · 결과 저장 · 연애상담으로 이어가기. 상담: 확인하고 고칠 수 있는 대화, 두 문장, 한 장 설문, 상담 편지.
 */
export default function HaeinPage({ character, session, onCounsel }: { character: Character; session: Session; onCounsel: (characterId: string, text: string) => void }) {
  const store = useSessionStore();
  const account = useAccount();
  const name = useNickname();
  const feature = (store as { feature?: Feature }).feature?.bind(store);
  const [msgs, setMsgs] = useState<StoredMsg[]>(() => (session.messages.length ? session.messages : [note(GREETING, 'greet')]));
  const list = useRef(msgs);
  const [input, setInputRaw] = useState(() => store.getDraft(session.id) ?? '');
  const setInput = (v: string) => {
    setInputRaw(v);
    store.setDraft(session.id, v);
  };
  const [quiz, setQuiz] = useState<{ answers: Record<string, number>; index: number } | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [turns, setTurns] = useState<{ left: number; credits: number } | null>(null);
  const [pay, setPay] = useState<{ price: number; credits: number } | null>(null);
  const [selected, setSelected] = useState<string | null>(null);
  const [pickFor, setPickFor] = useState<number | null>(null);
  // 두 사람의 성향 비교: 어느 결과(말풍선 위치)로 비교하는지
  const [compareFor, setCompareFor] = useState<number | null>(null);
  const [counsel, setCounsel] = useState<string | null>(null);
  const [others, setOthers] = useState(false);
  const [letterAt, setLetterAt] = useState<number | null>(null);
  const [letterBusy, setLetterBusy] = useState(false);
  const [memorySheet, setMemorySheet] = useState(false);
  const checking = useRef(false);
  const advancing = useRef(false);
  const bottom = useRef<HTMLDivElement | null>(null);

  const save = (next: StoredMsg[]) => {
    const firstUser = !list.current.some((m) => m.role === 'user') && next.some((m) => m.role === 'user');
    list.current = next;
    setMsgs(next);
    store.updateSession(session.id, { messages: next, ...(session.title === '새 상담' && firstUser ? { title: dateTitle(Date.now(), store.listSessions(character.id).filter((s) => s.id !== session.id).map((s) => s.title)) } : {}) });
  };
  const push = (...items: StoredMsg[]) => save([...list.current, ...items]);
  const patch = (i: number, meta: Partial<HaeinMeta>) => save(list.current.map((m, k) => (k === i && m.haein ? { ...m, haein: { ...m.haein, ...meta } } : m)));
  useEffect(() => {
    if (account.member) void feature?.<{ left: number; credits: number }>('GET', '/v1/haein/turns')?.then(setTurns).catch(() => {});
    // oxlint-disable-next-line react-hooks/exhaustive-deps -- 로그인 상태가 바뀔 때만
  }, [account.member]);
  useEffect(() => {
    bottom.current?.scrollIntoView?.({ block: 'end' });
  }, [msgs, loading, quiz?.index]);

  const history = () => list.current.filter((m) => m.haein?.kind !== 'note' && m.haein?.kind !== 'invite' && m.haein?.kind !== 'result' && m.haein?.kind !== 'test').map(({ role, content }) => ({ role, content }));

  /**
   * 유료 성향 비교 결과의 설명 1회 (노션 이해인 4.2): 가장 최근 비교 결과 뒤로 선생님의 답이 아직 없으면 그 결과의 ID 를 함께 보낸다.
   * 한 번만 쓰는지는 서버가 정한다.
   */
  const explainFor = (): string | null => {
    const all = list.current;
    for (let i = all.length - 1; i >= 0; i--) {
      const h = all[i].haein;
      if (h?.kind === 'reply') return null;
      if (h?.kind === 'compare') return h.compare && h.compare.charged > 0 ? h.compare.id : null;
    }
    return null;
  };

  /** 선생님에게 묻는다. mode: 평소 상담 / 설문 응답 / 설문 건너뛰기. 보낼 말은 이미 대화에 올라가 있다 */
  const ask = async (mode: 'chat' | 'survey_answer' | 'survey_skip', sel: string | null, confirm = false) => {
    setLoading(true);
    setError(null);
    try {
      const r = await feature?.<ChatRes>('POST', '/v1/haein/chat', { mode, messages: history(), userName: name || null, selected: sel, surveyShown: list.current.some((m) => m.haein?.survey?.length), ...(confirm ? { confirm: true } : {}), ...(mode === 'chat' && explainFor() ? { compareId: explainFor() } : {}) });
      if (!r) throw new Error('서버에 연결되지 않았어요.');
      setPay(null);
      setTurns(r.turns);
      setAccount({ credits: r.turns.credits });
      const safe = r.category === 'safety';
      push(
        { role: 'assistant', content: r.reply, ...(safe ? { safety: true } : {}), haein: { kind: 'reply', myLine: r.myLine, sayLine: r.sayLine, ...(r.survey.length ? { survey: r.survey } : {}), ...(mode === 'survey_answer' ? { latest: true } : {}), ...(r.counted === 'explain' ? { explained: true } : {}) } },
        // 대화를 마칠 뜻을 보일 때만 편지 초대와 봉투를 한 번 보인다
        ...(r.ending && !safe && !list.current.some((m) => m.haein?.kind === 'invite') ? [note(LETTER_INVITE, 'invite')] : []),
      );
      setSelected(null);
    } catch (e) {
      const x = errOf(e);
      // 만들기 전에 막혔거나 실패했다 → 보낸 말을 입력창으로 되돌린다 (자동으로 다시 보내지 않는다)
      const last = list.current[list.current.length - 1];
      if (last?.role === 'user' && last.haein?.kind === 'ask') {
        save(list.current.slice(0, -1));
        setInput(last.content);
        if (last.haein.selected) setSelected(last.haein.selected);
      }
      if (x.code === 'turns_pay') setPay({ price: x.data?.price ?? 1, credits: x.data?.credits ?? 0 });
      else if (x.code === 'login_required') void requestLogin(HAEIN_LOGIN_LINE);
      else setError(x.message ?? '답을 받지 못했어요. 다시 보내 주세요.');
    } finally {
      setLoading(false);
    }
  };
  const deliver = async (typed: string, confirm = false) => {
    setInput('');
    push({ role: 'user', content: typed, at: Date.now(), haein: { kind: 'ask', ...(selected ? { selected } : {}) } });
    await ask('chat', selected, confirm);
  };
  const send = async (confirm = false) => {
    const typed = input.trim();
    if (!typed || loading || quiz || checking.current) return;
    setError(null);
    // 검사 요청: 로그인 없이, 무료로 16문항을 시작한다. 초안을 고민으로 고쳐 보냈으면 검사 없이 그 고민에 답한다
    if (asksTest(typed) && !selected) {
      setInput('');
      push({ role: 'user', content: typed, haein: { kind: 'test' } });
      return setQuiz({ answers: {}, index: 0 });
    }
    // 자유 상담: 보낼 때 로그인을 확인한다. 로그인에 성공해도 초안을 보내지 않고 그대로 둔다
    if (!getAccount().member) {
      const ok = await requestLogin(HAEIN_LOGIN_LINE);
      if (ok && !getAccount().member) setError('이 환경에서는 로그인을 쓸 수 없어요.');
      return;
    }
    if (!strongCrisis(typed)) {
      checking.current = true;
      const first = await claimMemorySheet(store).finally(() => (checking.current = false));
      if (first) return setMemorySheet(true);
    }
    await deliver(typed, confirm);
  };

  // ── 검사: 한 화면에 한 문항, 고르면 다음으로. 16문항을 모두 답해야 채점한다
  const answer = (value: number) => {
    if (!quiz || advancing.current) return;
    const q = HAEIN_QUESTIONS[quiz.index];
    const answers = { ...quiz.answers, [q.id]: value };
    if (quiz.index < HAEIN_QUESTIONS.length - 1) {
      advancing.current = true;
      setQuiz({ answers, index: quiz.index });
      setTimeout(() => {
        setQuiz((cur) => (cur ? { ...cur, index: cur.index + 1 } : cur));
        advancing.current = false;
      }, 160);
    } else {
      setQuiz(null);
      push({ role: 'assistant', content: verdictOf(answers).line ?? `${verdictOf(answers).type} 유형이 나왔어요.`, fixed: true, haein: { kind: 'result', answers } });
    }
  };
  const saveResult = async (i: number) => {
    const m = list.current[i];
    if (!m?.haein?.answers || m.haein.saved) return;
    // 비로그인은 로그인에 성공한 뒤 저장하고 원래 결과로 돌아온다. 취소·실패하면 결과와 선택이 그대로 남는다
    if (!(await requestLogin(HAEIN_SAVE_LOGIN_LINE)) || !getAccount().member) return;
    const v = verdictOf(m.haein.answers);
    store.saveAnalysis({ type: 'trait', sourceCharacter: character.id, title: v.type ? `연애 성향 ${v.type}` : '연애 성향 (유형 미정)', summary: verdictSummary(v), data: { answers: m.haein.answers } });
    patch(i, { saved: true });
  };
  const openLetter = async (i: number) => {
    setLetterAt(i);
    if (list.current[i]?.haein?.letter || letterBusy) return;
    setLetterBusy(true);
    try {
      const r = await feature?.<ChatRes>('POST', '/v1/haein/chat', { mode: 'letter', messages: history(), userName: name || null, selected: null, surveyShown: true });
      if (r?.reply && r.category === 'normal') patch(i, { letter: r.reply });
      else setError('편지를 준비하지 못했어요. 봉투를 다시 눌러 주세요.');
    } catch (e) {
      const x = errOf(e);
      if (x.code === 'login_required') void requestLogin(HAEIN_LOGIN_LINE);
      setError(x.message ?? '편지를 준비하지 못했어요. 봉투를 다시 눌러 주세요.');
      setLetterAt(null);
    } finally {
      setLetterBusy(false);
    }
  };
  const lastConcern = () => [...list.current].reverse().find((m) => m.role === 'user' && m.haein?.kind === 'ask')?.content ?? '';
  const openCounsel = (extra = '') => {
    setOthers(false);
    setCounsel([lastConcern(), extra].filter(Boolean).join('\n'));
  };

  const q = quiz ? HAEIN_QUESTIONS[quiz.index] : null;
  const rec = byId(COUNSELORS[0]);
  return (
    <div className="chat haein">
      <div className="chat-head">
        <Avatar c={character} size={44} />
        <div>
          <strong>{WHO}</strong>
          <span>{HEADER_SUB}</span>
        </div>
      </div>
      <p className="hint center">
        {AI_NOTICE} {FREE_NOTE}
      </p>
      <div className="chat-list">
        {msgs.map((m, i) =>
          m.role === 'user' ? (
            <div key={i} className="chat-row me">
              <div className="chat-bubble me">{m.content}</div>
            </div>
          ) : (
            <div key={i} className="chat-row">
              <div className="chat-who">
                {WHO} <span className="ai-badge">{m.safety ? '안내' : 'AI'}</span>
              </div>
              {m.haein?.kind === 'result' && m.haein.answers ? (
                <ResultCard answers={m.haein.answers} saved={!!m.haein.saved} onPick={() => setPickFor(i)} onSave={() => void saveResult(i)} onCounsel={() => openCounsel(verdictSummary(verdictOf(m.haein!.answers!)))} onCompare={() => setCompareFor(i)} />
              ) : m.haein?.kind === 'compare' && m.haein.compare ? (
                <div className="haein-result">
                  <span className="haein-tag">두 사람의 성향 비교 · {m.haein.compare.charged}크레딧을 썼어요</span>
                  {m.haein.compare.items.map((x) => (
                    <p key={x.id}>
                      <em>{COMPARE_ITEMS.find((c) => c.id === x.id)?.title}</em>
                      {x.difference}
                      <em>이렇게 말해 볼 수 있어요</em>
                      {x.example}
                    </p>
                  ))}
                  {m.haein.compare.closing && <p>{m.haein.compare.closing}</p>}
                  <p className="hint">상대의 모습은 적어 주신 관찰을 바탕으로 했어요. 상대의 유형을 정한 것은 아니에요.</p>
                </div>
              ) : (
                m.content
                  .split(/\n+/)
                  .map((t) => t.trim())
                  .filter(Boolean)
                  .map((t, j) => (
                    <div key={j} className={`chat-bubble${m.safety ? ' safety' : ''}${j > 0 ? ' cont' : ''}`}>
                      {t}
                    </div>
                  ))
              )}
              {/* 설명 답에는 '내 마음·건넬 말'이 없으므로 표시를 따로 둔다 */}
              {m.haein?.kind === 'reply' && m.haein.explained && <p className="arca-foot">성향 비교 결과의 설명 1회를 썼어요</p>}
              {m.haein?.kind === 'reply' && (m.haein.myLine || m.haein.sayLine) && (
                <div className="haein-lines">
                  {m.haein.latest && <span className="haein-tag">최신 설명 반영</span>}
                  {m.haein.myLine && (
                    <p>
                      <em>내 마음</em>
                      {m.haein.myLine}
                    </p>
                  )}
                  {m.haein.sayLine && (
                    <p>
                      <em>건넬 말</em>
                      {m.haein.sayLine}
                    </p>
                  )}
                  <button className="btn-text" onClick={() => openCounsel([m.haein?.myLine, m.haein?.sayLine].filter(Boolean).join(' / '))}>
                    연애상담으로 이어가기 ›
                  </button>
                </div>
              )}
              {m.haein?.kind === 'reply' && !!m.haein.survey?.length && !m.haein.surveyDone && i === msgs.length - 1 && !loading && (
                <div className="arca-chips" role="group" aria-label="한 장 설문">
                  {m.haein.survey.map((s) => (
                    <button
                      key={s}
                      onClick={() => {
                        patch(i, { surveyDone: true });
                        push({ role: 'user', content: s, haein: { kind: 'pick' } });
                        void ask('survey_answer', null);
                      }}
                    >
                      {s}
                    </button>
                  ))}
                  <button
                    onClick={() => {
                      patch(i, { surveyDone: true });
                      (document.querySelector('.chat.haein textarea') as HTMLTextAreaElement | null)?.focus();
                    }}
                  >
                    직접 쓰기
                  </button>
                  <button
                    onClick={() => {
                      patch(i, { surveyDone: true });
                      push({ role: 'user', content: '건너뛰기', haein: { kind: 'skip' } });
                      void ask('survey_skip', null);
                    }}
                  >
                    건너뛰기
                  </button>
                </div>
              )}
              {m.haein?.kind === 'invite' && (
                <button className="haein-envelope" aria-label="선생님의 상담 편지 열기" onClick={() => void openLetter(i)}>
                  <span>{name ? `${name}님께` : '상담 편지'}</span>
                  <small>선생님</small>
                </button>
              )}
            </div>
          ),
        )}
        {!msgs.some((m) => m.role === 'user') && !input.trim() && !quiz && (
          <div className="arca-chips">
            {TOPICS.map((t) => (
              <button key={t} onClick={() => setInput(t)}>
                {t}
              </button>
            ))}
          </div>
        )}
        {quiz && q && (
          <div className="haein-quiz" role="group" aria-label="빠른 16문항 성향 검사">
            <p className="quiz-count">
              {quiz.index + 1} / {HAEIN_QUESTIONS.length}
              {q.context === 'love' && <span className="haein-tag">연애</span>}
            </p>
            <h2 className="quiz-question" key={q.id}>
              {q.text}
            </h2>
            <div className="likert">
              {LIKERT.map((l) => (
                <button key={l.value} className={`likert-btn ${quiz.answers[q.id] === l.value ? 'selected' : ''}`} onClick={() => answer(l.value)}>
                  <span className={`likert-dot size-${l.value}`} />
                  {l.label}
                </button>
              ))}
            </div>
            <div className="haein-quiz-foot">
              <button className="btn-text" disabled={quiz.index === 0} onClick={() => setQuiz({ ...quiz, index: Math.max(0, quiz.index - 1) })}>
                이전 문항
              </button>
              <button
                className="btn-text"
                onClick={() => {
                  setQuiz(null);
                  push(note('검사는 여기서 멈출게요. 고민을 바로 이야기해 주셔도 돼요.'));
                }}
              >
                바로 고민 이야기하기
              </button>
            </div>
            <p className="hint center">{HAEIN_TEST_NOTE}</p>
          </div>
        )}
        {loading && (
          <div className="chat-row">
            <div className="chat-who">
              {WHO} <span className="ai-badge">AI</span>
            </div>
            <div className="chat-bubble" aria-live="polite">
              …
            </div>
          </div>
        )}
        {error && <p className="error">{error}</p>}
        <div ref={bottom} />
      </div>
      {account.member && turns && !quiz && !loading && <p className="chat-turns">{turns.left > 0 ? `무료 상담 ${turns.left}턴 남았어요 (최초 ${HAEIN_TURNS}턴)` : `무료 턴을 모두 썼어요 · 1턴 1크레딧 (보유 ${turns.credits}크레딧)`}</p>}
      {selected && (
        <p className="haein-selected">
          함께 전달: {selected}{' '}
          <button className="btn-text" onClick={() => setSelected(null)}>
            빼기
          </button>
        </p>
      )}
      {!quiz && (
        <div className="chat-input">
          <textarea
            rows={1}
            maxLength={500}
            placeholder="마음에 남은 장면을 들려주세요"
            value={input}
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
                e.preventDefault();
                void send();
              }
            }}
          />
          <button className="btn-primary" disabled={!input.trim() || loading} onClick={() => void send()}>
            보내기
          </button>
        </div>
      )}
      {compareFor !== null && msgs[compareFor]?.haein?.answers && (
        <CompareSheet
          store={store}
          mine={[verdictOf(msgs[compareFor].haein!.answers!).ties.length === 4 ? '' : verdictSummary(verdictOf(msgs[compareFor].haein!.answers!)), `검사에서 답한 연애 행동: ${answeredBehaviors(msgs[compareFor].haein!.answers!) || '분명하게 답한 문항이 없음'}`].filter(Boolean).join('\n')}
          undecided={verdictOf(msgs[compareFor].haein!.answers!).ties.length === 4}
          noBasis={verdictOf(msgs[compareFor].haein!.answers!).ties.length === 4 && !answeredBehaviors(msgs[compareFor].haein!.answers!)}
          onClose={() => setCompareFor(null)}
          onRetest={() => {
            setCompareFor(null);
            setQuiz({ answers: {}, index: 0 });
          }}
          onDone={(r) => {
            setCompareFor(null);
            push({ role: 'assistant', content: '두 분의 차이를 세 가지로 살펴봤어요.', fixed: true, haein: { kind: 'compare', compare: r } });
            // 크레딧을 썼다: 입력창 위의 잔액을 다시 읽는다
            void feature?.<{ left: number; credits: number }>('GET', '/v1/haein/turns')?.then(setTurns).catch(() => {});
          }}
        />
      )}
      {pickFor !== null &&
        (() => {
          const answers = msgs[pickFor]?.haein?.answers ?? {};
          const choose = (sel: string, draft: string) => {
            setPickFor(null);
            setSelected(sel);
            setInput(draft);
          };
          return (
            <div className="sheet-backdrop" onClick={() => setPickFor(null)}>
              <div className="sheet" role="dialog" aria-modal="true" aria-label="이 답으로 상담하기" onClick={(e) => e.stopPropagation()}>
                <div className="sheet-handle" />
                <h3>이 답으로 상담하기</h3>
                <p className="hint">문항 하나와 내 답, 또는 결과 전체를 골라요. 고른 것만 선생님에게 전달돼요. 실제 경험을 덧붙여 직접 보내 주세요.</p>
                <div className="haein-picks">
                  <button onClick={() => choose(verdictSummary(verdictOf(answers)), '검사 결과를 보고 궁금한 게 있어요. ')}>
                    <strong>결과 전체</strong>
                  </button>
                  {HAEIN_QUESTIONS.map((x) => (
                    <button key={x.id} onClick={() => choose(`‘${x.text}’에 ‘${answerLabel(answers[x.id])}’를 골랐어요.`, `‘${x.text}’에 ‘${answerLabel(answers[x.id])}’를 골랐어요. 실제로도 `)}>
                      {x.text}
                      <small>{answerLabel(answers[x.id])}</small>
                    </button>
                  ))}
                </div>
              </div>
            </div>
          );
        })()}
      {counsel !== null && (
        <div className="sheet-backdrop" onClick={() => setCounsel(null)}>
          <div className="sheet" role="dialog" aria-modal="true" aria-label="연애상담으로 이어가기" onClick={(e) => e.stopPropagation()}>
            <div className="sheet-handle" />
            <h3>연애상담으로 이어가기</h3>
            <p className="hint">{COUNSEL_LINE}</p>
            <textarea className="question" rows={4} maxLength={500} value={counsel} onChange={(e) => setCounsel(e.target.value)} aria-label="상담사에게 보낼 초안" />
            {rec && (
              <div className="arca-rec">
                <Avatar c={rec} size={44} />
                <div>
                  <strong>{rec.name}</strong>
                  <span>{rec.roleLine}</span>
                </div>
              </div>
            )}
            <div className="memory-actions">
              <button
                className="btn-primary"
                disabled={!counsel.trim()}
                onClick={() => {
                  const text = counsel.trim();
                  setCounsel(null);
                  onCounsel(COUNSELORS[0], text);
                }}
              >
                고은과 내 마음 정리하기
              </button>
              {others ? (
                <div className="arca-chips">
                  {COUNSELORS.map((id) => (
                    <button
                      key={id}
                      disabled={!counsel.trim()}
                      onClick={() => {
                        const text = counsel.trim();
                        setCounsel(null);
                        onCounsel(id, text);
                      }}
                    >
                      {byId(id)?.name}
                    </button>
                  ))}
                </div>
              ) : (
                <button className="btn-text" onClick={() => setOthers(true)}>
                  다른 캐릭터와 대화하기 ›
                </button>
              )}
              <button className="btn-text" onClick={() => setCounsel(null)}>
                선생님과 계속하기
              </button>
            </div>
          </div>
        </div>
      )}
      {letterAt !== null && (
        <div className="sheet-backdrop" onClick={() => setLetterAt(null)}>
          <div className="sheet haein-letter" role="dialog" aria-modal="true" aria-label="선생님의 상담 편지" onClick={(e) => e.stopPropagation()}>
            {msgs[letterAt]?.haein?.letter ? (
              msgs[letterAt].haein!.letter!.split(/\n\s*\n|\n/).filter((t) => t.trim()).map((t, i) => <p key={i}>{t}</p>)
            ) : (
              <p className="hint center">선생님이 편지를 쓰고 있어요…</p>
            )}
            <div className="haein-letter-foot">
              {(['up', 'down'] as const).map((r) => (
                <button key={r} className={`btn-text${msgs[letterAt]?.haein?.rating === r ? ' on' : ''}`} aria-pressed={msgs[letterAt]?.haein?.rating === r} disabled={!msgs[letterAt]?.haein?.letter} onClick={() => patch(letterAt, { rating: r })}>
                  {r === 'up' ? '맘에 들어요' : '별로예요'}
                </button>
              ))}
              <button className="btn-text" onClick={() => setLetterAt(null)}>
                닫기
              </button>
            </div>
          </div>
        </div>
      )}
      {pay && (
        <div className="sheet-backdrop" onClick={() => setPay(null)}>
          <div className="sheet login-sheet" role="dialog" aria-modal="true" aria-label="이용 조건 확인" onClick={(e) => e.stopPropagation()}>
            <p className="login-message">{pay.credits < pay.price ? `크레딧이 부족해요. 보유 ${pay.credits}크레딧 · 필요 ${pay.price}크레딧. 충전은 준비 중이에요.` : `무료 턴을 모두 썼어요. 1턴에 ${pay.price}크레딧을 써요. 보유 ${pay.credits} → ${pay.credits - pay.price}크레딧`}</p>
            {pay.credits >= pay.price && (
              <button
                className="btn-primary"
                onClick={() => {
                  setPay(null);
                  void send(true);
                }}
              >
                {pay.price}크레딧으로 이어가기
              </button>
            )}
            <button className="btn-text" onClick={() => setPay(null)}>
              나중에
            </button>
          </div>
        </div>
      )}
      {memorySheet && (
        <MemorySheet
          onChoose={(r) => {
            void setMemory(store, r)
              .catch(() => {})
              .then(() => {
                setMemorySheet(false);
                const typed = input.trim();
                if (typed) void deliver(typed);
              });
          }}
          onClose={() => setMemorySheet(false)}
        />
      )}
    </div>
  );
}

/** 무료 기본 결과 (노션 2.2): 네 글자 유형·별칭 → 네 축의 성향 스펙트럼 → 강점·조심할 점·선생님 한마디. 동점인 축은 채우지 않는다 */
function ResultCard({ answers, saved, onPick, onSave, onCounsel, onCompare }: { answers: Record<string, number>; saved: boolean; onPick: () => void; onSave: () => void; onCounsel: () => void; onCompare: () => void }) {
  const v = verdictOf(answers);
  const profile = v.type ? TYPE_PROFILES[v.type] : null;
  return (
    <div className="haein-result">
      {v.type ? (
        <p className="haein-type">
          <strong>{v.type}</strong> {v.nickname}
        </p>
      ) : (
        <p className="haein-type">{v.line}</p>
      )}
      <div className="axes">
        {v.result.axes.map((a) => {
          const tie = a.raw === 0;
          return (
            <div key={a.axis} className="axis">
              <div className="axis-head">
                <span>{AXIS_LABEL[a.axis]}</span>
                {tie && <span className="clarity">동점</span>}
              </div>
              <div className="axis-bar">
                <span className={`axis-pole ${!tie && a.pole === a.left ? 'win' : ''}`}>
                  {a.left} {POLE_LABEL[a.left]} {a.leftPercent}%
                </span>
                <div className="axis-track">
                  <div className="axis-fill-left" style={{ width: `${a.leftPercent}%` }} />
                </div>
                <span className={`axis-pole right ${!tie && a.pole === a.right ? 'win' : ''}`}>
                  {100 - a.leftPercent}% {POLE_LABEL[a.right]} {a.right}
                </span>
              </div>
            </div>
          );
        })}
      </div>
      {profile && (
        <>
          <p>
            <em>강점</em>
            {profile.strengths.join(' · ')}
          </p>
          <p>
            <em>조심할 점</em>
            {profile.watchOut.join(' · ')}
          </p>
          <p>
            <em>선생님 한마디</em>
            {profile.loveStyle}
          </p>
        </>
      )}
      <p className="hint">{HAEIN_TEST_NOTE}</p>
      <div className="haein-result-actions">
        <button className="btn-primary" onClick={onPick}>
          이 답으로 상담하기
        </button>
        <button className="btn-secondary" disabled={saved} onClick={onSave}>
          {saved ? '보관함에 저장했어요' : '결과 저장'}
        </button>
        <button className="btn-secondary" onClick={onCompare}>
          {COMPARE_LINES.buy} · {COMPARE_PRICE}
        </button>
        <button className="btn-text" onClick={onCounsel}>
          연애상담으로 이어가기
        </button>
      </div>
    </div>
  );
}
