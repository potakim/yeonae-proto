import { Icon } from './components/Icon';
import { useCallback, useEffect, useRef, useState } from 'react';
import Home, { openCounselorsOnHome } from './pages/Home';
import SeohwaPage from './pages/SeohwaPage';
import CounselorProfile from './pages/CounselorProfile';
import PersonalityPage from './pages/PersonalityPage';
import ChatPage from './pages/ChatPage';
import ArcaPage from './pages/ArcaPage';
import HaeinPage from './pages/HaeinPage';
import SilwooPage from './pages/SilwooPage';
import CompatPage from './pages/CompatPage';
import KakaoPage from './pages/KakaoPage';
import DetectivePage from './pages/DetectivePage';
import CharacterProfile from './pages/CharacterProfile';
import { MyTab, TalkTab } from './pages/TabStubs';
import BottomTab, { type Tab } from './components/BottomTab';
import { calculateSaju } from './lib/saju';
import { clearBirth, loadBirth, saveBirth, type StoredBirth } from './lib/birth-store';
import { CHARACTERS, byId, hubOf, nameOf, type Character } from './data/characters';
import { parsePath, toPath, type Route } from './lib/route';
import { useFavorites } from './lib/favorites';
import { SessionProvider, useSessionStore } from './lib/sessions/context';
import { memoForNew, type Session, type SessionStore } from './lib/sessions/store';
import { latestMemoryFact, syncMemories } from './lib/memory-client';
import { syncSettings } from './lib/settings-client';
import { bindAccount, syncAccount } from './lib/auth-client';
import LoginSheet from './components/LoginSheet';
import SessionSheet from './components/SessionSheet';
import AnalysesSheet from './components/AnalysesSheet';

export type Screen = 'home' | 'saju' | 'personality' | 'chat' | 'compat' | 'kakao' | 'detective';
/** 사용자 성별. 앱에서 묻지 않으므로 토스 로그인으로 확인되기 전에는 null 이다 (노션 최종기획안 1.1) */
export type HubCharacter = '형' | '언니' | null;

export default function App({ store }: { store?: SessionStore }) {
  return (
    <SessionProvider store={store}>
      <Shell />
    </SessionProvider>
  );
}

/** 주소가 가리키는 화면 상태. 없는 상담·캐릭터를 가리키면 홈으로 돌린다 */
interface View {
  tab: Tab;
  screen: Screen;
  profile: Character | null;
  session: Session | null;
  current: Character | null;
  kakaoShot: boolean;
}
function viewOf(r: Route, store: SessionStore): View {
  const home: View = { tab: 'home', screen: 'home', profile: null, session: null, current: null, kakaoShot: false };
  if (r.kind === 'tab') return { ...home, tab: r.tab };
  if (r.kind === 'profile') {
    const c = byId(r.id);
    return c ? { ...home, profile: c } : home;
  }
  if (r.kind === 'chat' || (r.kind === 'saju' && r.id)) {
    const s = store.getSession(r.id!);
    const c = s ? byId(s.character) : undefined;
    if (!s || !c) return r.kind === 'saju' ? { ...home, screen: 'saju', current: byId('saju-master') ?? null } : home;
    return { ...home, screen: c.screen === 'saju' ? 'saju' : 'chat', session: s, current: c };
  }
  if (r.kind === 'saju') return { ...home, screen: 'saju', current: byId('saju-master') ?? null };
  return { ...home, screen: r.screen, current: CHARACTERS.find((c) => c.screen === r.screen) ?? null, kakaoShot: r.screen === 'kakao' && r.sub === 'shot' };
}
function routeOf(v: View): Route {
  if (v.profile) return { kind: 'profile', id: v.profile.id };
  if (v.screen === 'home' || (v.screen === 'chat' && !v.session)) return { kind: 'tab', tab: v.tab };
  if (v.screen === 'chat') return { kind: 'chat', id: v.session!.id };
  if (v.screen === 'saju') return { kind: 'saju', id: v.session && byId(v.session.character)?.screen === 'saju' ? v.session.id : null };
  return { kind: 'screen', screen: v.screen, ...(v.screen === 'kakao' && v.kakaoShot ? { sub: 'shot' } : {}) };
}
const depth = () => (window.history.state as { i?: number } | null)?.i ?? 0;

function Shell() {
  const store = useSessionStore();
  // 처음 열 때 주소에서 화면을 복원한다 (새로고침해도 보던 상담방이 다시 열린다)
  const [initial] = useState(() => viewOf(parsePath(window.location.pathname), store));
  const [tab, setTabState] = useState<Tab>(initial.tab);
  const [session, setSession] = useState<Session | null>(initial.session); // 지금 열린 대화 세션
  const [sheet, setSheet] = useState<Character | null>(null); // 세션 선택 시트
  const [analysesFor, setAnalysesFor] = useState<Character | null>(null); // 저장된 분석 시트
  const [screen, setScreen] = useState<Screen>(initial.screen);
  const [profile, setProfile] = useState<Character | null>(initial.profile); // 서비스 프로필 모달
  const [current, setCurrent] = useState<Character | null>(initial.current); // 지금 대화 중인 캐릭터
  const [kakaoShot, setKakaoShot] = useState(initial.kakaoShot); // '캡처 올리기'로 들어온 카톡 분석
  // 다음 화면 전환을 방문 기록에 새로 쌓을지(push) 지금 항목을 바꿀지(replace). 탭 전환·복원 보정은 replace
  const navMode = useRef<'push' | 'replace'>('replace');
  const setTab = (t: Tab) => {
    navMode.current = 'replace';
    setTabState(t);
  };
  // 성별·나이 — 프로토타입 임시 입력 (실서비스: 토스 로그인 정보로 서버가 정한다). 바꾸는 즉시 이 기기에 저장하고,
  // 새로고침해도 같은 값으로 즐겨찾기·추천을 그린다 (9차 리뷰 13). 나이가 비어 있으면 캐릭터가 나이를 지어내지 않는다
  // 2026-12-13: 성별·나이 입력을 없앴다 (노션 최종기획안 1.1). 토스 로그인이 붙으면 서버가 확인한 값이 여기로 온다.
  // 그 전까지는 둘 다 '확인되지 않음'이고, 캐릭터는 형·누나 같은 호칭과 나이를 넘겨짚지 않는다
  const hub: HubCharacter = null;
  const age: number | null = null;
  const favorites = useFavorites();
  // 내 출생 정보 — 이 기기에만 저장 (서화 채팅·궁합에 재사용). 실서비스: 토스 로그인 정보 + 서버 저장
  const [birth, setBirthState] = useState<StoredBirth | null>(loadBirth);
  const mySaju = birth?.input ?? null;
  const seohwa = byId('saju-master')!;
  const [myType, setMyType] = useState<string | null>(null);

  const go = (s: Screen) => {
    setScreen(s);
    window.scrollTo(0, 0);
  };
  /** 상담방 '다시 고르기': 대화 탭에서 들어왔어도 홈 탭의 상담사 선택(네 명 펼침)으로 보낸다 */
  const repick = () => {
    openCounselorsOnHome();
    setTabState('home');
    setSession(null);
    setStarter(null);
    go('home');
  };
  // 프로필을 닫으면 열 때 눌렀던 버튼으로 초점을 돌려준다 (9차 리뷰 17)
  const opener = useRef<HTMLElement | null>(null);
  const openProfile = (c: Character) => {
    opener.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    setProfile(c);
  };
  /** 프로필 닫기 — 방문 기록에 쌓인 프로필이면 한 단계 뒤로 가서, 닫힌 프로필이 기록에 남지 않게 한다 */
  const closeProfile = () => {
    if (depth() > 0 && window.location.pathname.startsWith('/profile/')) return window.history.back();
    navMode.current = 'replace';
    setProfile(null);
  };
  useEffect(() => {
    if (profile || !opener.current) return;
    const el = opener.current;
    opener.current = null;
    if (el.isConnected) el.focus();
  }, [profile]);
  // 프로필·홈에서 고른 질문 — 대화방이 열리면 첫 메시지로 한 번 보낸다
  const [starter, setStarter] = useState<string | null>(null);
  // 로그인 상태: 어느 화면으로 바로 들어와도 처음에 한 번 맞춘다
  useEffect(() => {
    bindAccount(store);
    // oxlint-disable-next-line react-hooks/exhaustive-deps -- 처음 한 번
  }, []);
  // 상담 기억: 홈으로 돌아올 때마다 설정과 최신 요약을 맞춘다 (새 상담을 시작할 때 직전 상담의 요약을 참고하려면 필요하다)
  useEffect(() => {
    if (screen === 'home') void syncSettings(store).then(() => (syncMemories(store), syncAccount(store)));
    // oxlint-disable-next-line react-hooks/exhaustive-deps -- 화면이 바뀔 때만
  }, [screen]);
  // 서화: 상담하려고 들어왔는데 출생 정보가 없어 입력 화면으로 보낸 경우
  /** 세션을 열고 대화방으로 */
  const openSession = (c: Character, s: Session, first: string | null = null) => {
    setStarter(first);
    setSheet(null);
    setProfile(null);
    setCurrent(c);
    setSession(s);
    go(c.screen === 'saju' ? 'saju' : 'chat'); // 서화는 대화도 사주 화면의 「서화와 채팅」 탭에서 연다
  };
  /** 프로필 '대화 시작' — 채팅 캐릭터는 이전 상담이 있으면 세션 시트, 없으면 바로 새 세션. 폼 화면 캐릭터는 그 화면으로 */
  const startWith = (c: Character, screen?: Screen, opts: { shot?: boolean } = {}) => {
    const target = screen ?? c.screen;
    if (!target) return;
    setKakaoShot(target === 'kakao' && !!opts.shot);
    if (target === 'chat') {
      if (store.listSessions(c.id).length > 0) {
        setSheet(c);
        return;
      }
      // 고민을 고르지 않고 시작한 상담: 상담 기억이 켜져 있으면 직전 상담의 요약 한 줄을 참고로 넘긴다 ('새 고민'으로 시작한 상담에는 넘기지 않는다)
      const base = memoForNew(store.listAnalyses());
      const past = latestMemoryFact();
      openSession(c, store.createSession({ character: c.id, title: '새 상담', origin: 'new', memo: past ? { ...base, facts: [past, ...base.facts].slice(0, 6) } : base }));
      return;
    }
    if (target === 'saju') {
      // 서화 (10차 리뷰 서화 1): 출생 정보가 있으면 채팅을 바로 열고(최근 상담을 잇거나 새로),
      // 없으면 입력 화면으로 보내되 계산을 마치면 채팅이 자동으로 열리게 한다
      if (birth) return openSession(c, store.listSessions(c.id)[0] ?? store.createSession({ character: c.id, title: '새 상담', origin: 'new', memo: memoForNew(store.listAnalyses()) }));
    }
    setProfile(null);
    setCurrent(c);
    setSession(null);
    setStarter(null);
    go(target);
  };
  /**
   * 고른 고민·질문으로 시작 — 새 상담을 만들고 그 문장을 입력창에 채워 둔다. 사용자가 자기 상황을 덧붙여 직접 보낸다 (9차 리뷰 23).
   * 고른 문장은 topic 으로 남겨, 고쳐 보내도 연결된 참고 사례를 찾을 수 있게 한다.
   */
  const startTopic = (c: Character, text: string) => {
    const fresh = () => store.createSession({ character: c.id, title: '새 상담', origin: 'new', memo: memoForNew(store.listAnalyses()), topic: text });
    if (c.screen === 'chat') {
      const s = fresh();
      store.setDraft(s.id, text);
      return openSession(c, s);
    }
    if (c.screen === 'saju') {
      // 서화: 출생 정보가 있으면 채팅 탭으로 바로, 없으면 입력 화면에서 시작하고 질문은 들고 간다
      if (birth) {
        const s = fresh();
        store.setDraft(s.id, text);
        return openSession(c, s);
      }
      setProfile(null);
      setCurrent(c);
      setSession(null);
      setStarter(text);
      go('saju');
      return;
    }
    startWith(c);
  };
  /**
   * 같은 고민 제안에서 넘어가기 (노션 1.3.1): 확인한 내용만 연결 캐릭터의 새 상담에 첫 메시지로 보낸다.
   * 원래 상담방은 그대로 두고, 돌아올 수 있게 기억해 둔다. 생년월일 등 다른 방의 정보는 넘기지 않는다.
   */
  const [handoffBack, setHandoffBack] = useState<{ character: Character; session: Session } | null>(null);
  const handoffOut = (target: string, text: string) => {
    if (!current || !session) return;
    if (target === 'arca') {
      // 박소영 → 아르카: 확인한 내용만 아르카의 새 방 첫 질문으로 보낸다 (카드는 그 방에서 고른다)
      const arca = byId('tarot');
      if (arca) openSession(arca, store.createSession({ character: arca.id, title: '새 상담', origin: 'handoff', parentId: session.id, memo: memoForNew(store.listAnalyses()) }), text);
      return;
    }
    if (target === 'mbti') {
      // 최기훈 → 이해인 선생님: 넘어온 고민은 선생님 방의 입력창에 초안으로만 둔다 (보내는 것은 사용자가 한다. 노션 이해인 4.2)
      const teacher = byId('teacher');
      if (!teacher) return;
      const s = store.createSession({ character: teacher.id, title: '새 상담', origin: 'handoff', parentId: session.id, memo: memoForNew(store.listAnalyses()) });
      store.setDraft(s.id, text);
      openSession(teacher, s);
      return;
    }
    if (target === 'detective') {
      // 이성현 → 진실우: 확인한 고민은 탐정 방에 '고객님의 질문'으로 남기고, 첫 소견에서 먼저 답한다. 카톡 자료는 그 방에서 로그인 뒤 고른다
      const d = byId('detective');
      if (d) openSession(d, store.createSession({ character: d.id, title: '새 상담', origin: 'handoff', parentId: session.id, memo: memoForNew(store.listAnalyses()) }), text);
      return;
    }
    if (target !== 'seohwa') return;
    setHandoffBack({ character: current, session });
    openSession(seohwa, store.createSession({ character: seohwa.id, title: '새 상담', origin: 'handoff', parentId: session.id, memo: memoForNew(store.listAnalyses()) }), text);
  };
  /**
   * 상담사 변경 (노션 최종기획안 1.2): 지금 방은 그대로 두고 고른 상담사의 새 방을 연다.
   * '고민을 정리해서 전달'이면 확인한 내용만 첫 메시지로 보낸다. 방을 옮기는 것만으로는 턴을 쓰지 않는다.
   */
  const switchCounselor = (id: string, text: string | null) => {
    const c = byId(id);
    if (!c) return;
    const s = store.createSession({ character: c.id, title: '새 상담', origin: text ? 'handoff' : 'new', ...(text && session ? { parentId: session.id } : {}), memo: memoForNew(store.listAnalyses()) });
    if (text) openSession(c, s, text);
    else openSession(c, s);
  };
  /** 프로필 '이어서 대화' — 가장 최근 세션 재개 */
  const resumeWith = (c: Character) => {
    const last = store.listSessions(c.id)[0];
    if (last) openSession(c, last);
  };
  /** 상단 화살표 — 탭 화면(홈·대화 목록)으로 돌아간다. 방문 기록이 쌓여 있으면 그만큼 되돌려 기록과 화면을 맞춘다 */
  const backHome = () => {
    const i = depth();
    if (i > 0) return window.history.go(-i);
    navMode.current = 'replace';
    setCurrent(null);
    setSession(null);
    setStarter(null);
    setProfile(null);
    go('home');
  };

  // ── 화면 ↔ 주소 (9차 리뷰 14)
  const route = routeOf({ tab, screen, profile, session, current, kakaoShot });
  const path = toPath(route);
  useEffect(() => {
    const h = window.history;
    if (path === window.location.pathname) {
      if ((h.state as { i?: number } | null)?.i == null) h.replaceState({ i: 0 }, '', path);
    } else if (navMode.current === 'replace') h.replaceState({ i: depth() }, '', path);
    else h.pushState({ i: depth() + 1 }, '', path);
    navMode.current = 'push';
  }, [path]);
  useEffect(() => {
    const onPop = () => {
      const v = viewOf(parsePath(window.location.pathname), store);
      // 주소가 가리키는 상담이 지워졌으면 홈으로 보정하고, 그 보정은 기록을 새로 쌓지 않는다
      const fixed = toPath(routeOf(v)) !== window.location.pathname;
      if (fixed) navMode.current = 'replace';
      setTabState(v.tab);
      setScreen(v.screen);
      setProfile(v.profile);
      setSession(v.session);
      setCurrent(v.current);
      setKakaoShot(v.kakaoShot);
      setStarter(null);
      setSheet(null);
      setAnalysesFor(null);
    };
    window.addEventListener('popstate', onPop);
    return () => window.removeEventListener('popstate', onPop);
  }, [store]);
  const onType = useCallback((t: string) => setMyType(t), []);
  const dayPillar = (() => {
    try {
      return mySaju ? calculateSaju(mySaju).detail.dayString : null;
    } catch {
      return null;
    }
  })();

  // 채팅 엔진은 공용, 페르소나(프롬프트)는 캐릭터별 — 허브 카드 '소개받기'로 들어오면 current 가 없으므로 성별 허브
  const chatCharacter = current?.persona || current?.id === 'teacher' || current?.id === 'detective' ? current! : hubOf(hub);
  // chat 화면은 항상 openSession 을 거쳐 들어온다 (렌더 중 세션 생성 금지)
  const chatSession = screen === 'chat' ? session : null;
  const title = current ? nameOf(current, hub) : screen === 'saju' ? nameOf(seohwa, hub) : '모두의 연애';
  const inTabRoot = screen === 'home';

  return (
    <div className="app">
      <LoginSheet />
      {/* 프로필이 열려 있는 동안 뒤 화면은 키보드·스크린리더 탐색에서 뺀다 (9차 리뷰 16) */}
      <div className="app-under" inert={!!profile}>
      {!inTabRoot && (
        <header className="topbar">
          <button className="topbar-back" onClick={backHome} aria-label={tab === 'talk' ? '대화 목록으로 돌아가기' : tab === 'home' ? '홈으로 돌아가기' : '뒤로 가기'}>
            <Icon name="back" size={24} />
          </button>
          <span className="topbar-title">{title}</span>
          <span className="topbar-badge">PROTOTYPE</span>
        </header>
      )}
      <main className={`content${inTabRoot ? ' tab-root' : ''}`}>
        {screen === 'home' && tab === 'home' && <Home hub={hub} favorites={favorites} onOpen={openProfile} onResume={openSession} onTopic={(text) => startTopic(hubOf(hub), text)} />}
        {screen === 'home' && tab === 'talk' && <TalkTab hub={hub} onOpen={openProfile} onResume={openSession} />}
        {screen === 'home' && tab === 'my' && <MyTab />}
        {screen === 'saju' && (
          <SeohwaPage
            hub={hub}
            age={age}
            character={seohwa}
            birth={birth}
            onBirth={(input, place) => {
              const b = { input, place };
              saveBirth(b);
              setBirthState(b);
            }}
            onClearBirth={() => {
              clearBirth();
              setBirthState(null);
            }}
            session={session && session.character === seohwa.id ? session : null}
            onSession={(s) => {
              navMode.current = 'replace'; // 같은 사주 화면 안에서 상담이 생기거나 바뀌는 것은 기록을 쌓지 않는다
              setSession(s);
            }}
            initialStarter={starter}
            backTo={handoffBack && session?.origin === 'handoff' && session.parentId === handoffBack.session.id ? { label: `${handoffBack.character.name.slice(1)}${/[가-힣]$/.test(handoffBack.character.name) && (handoffBack.character.name.charCodeAt(handoffBack.character.name.length - 1) - 0xac00) % 28 ? '이' : ''}랑 계속 이야기하기`, onClick: () => openSession(handoffBack.character, store.getSession(handoffBack.session.id) ?? handoffBack.session) } : undefined}
            go={go}
            onHandoff={(id, text) => {
              const c = byId(id);
              // 전달받은 상담은 새 방으로 시작하고, 확인한 문장만 첫 메시지로 보낸다 (생년월일·서화 대화는 넘기지 않는다)
              if (c) openSession(c, store.createSession({ character: c.id, title: '새 상담', origin: 'handoff', memo: memoForNew(store.listAnalyses()) }), text);
            }}
            profile={{ type: myType, dayPillar }}
          />
        )}
        {screen === 'personality' && <PersonalityPage hub={hub} onType={onType} />}
        {/* 아르카는 전용 방에서 연다 (입장 → 인사 → 상품·카드 → 리딩) */}
        {screen === 'chat' && chatSession && chatCharacter.id === 'tarot' && (
          <ArcaPage
            key={chatSession.id}
            character={chatCharacter}
            session={chatSession}
            onHome={backHome}
            starter={starter}
            onCounsel={(id, text) => {
              const c = byId(id);
              if (!c) return;
              // 고른 상담사의 새 방 입력창에 초안만 채운다. 보내는 것은 사용자가 그 방에서 직접 한다
              const s = store.createSession({ character: c.id, title: '새 상담', origin: 'handoff', memo: memoForNew(store.listAnalyses()) });
              store.setDraft(s.id, text);
              openSession(c, s);
            }}
            onCompat={(text) => {
              // 서화의 새 상담 첫 메시지로 보낸다. 서화에 저장된 내 출생 정보가 없으면 입력 화면부터 연다
              if (birth) return openSession(seohwa, store.createSession({ character: seohwa.id, title: '새 상담', origin: 'handoff', memo: memoForNew(store.listAnalyses()) }), text);
              setProfile(null);
              setCurrent(seohwa);
              setSession(null);
              setStarter(text);
              go('saju');
            }}
          />
        )}
        {/* 이해인 선생님도 전용 방에서 연다 (첫인사 → 검사 또는 상담) */}
        {screen === 'chat' && chatSession && chatCharacter.id === 'teacher' && (
          <HaeinPage
            key={chatSession.id}
            character={chatCharacter}
            session={chatSession}
            onCounsel={(id, text) => {
              const c = byId(id);
              if (!c) return;
              const s = store.createSession({ character: c.id, title: '새 상담', origin: 'handoff', memo: memoForNew(store.listAnalyses()) });
              store.setDraft(s.id, text);
              openSession(c, s);
            }}
          />
        )}
        {/* 진실우 탐정의 방 (카톡 조사 의뢰 → 리포트 → 후속 질문) */}
        {screen === 'chat' && chatSession && chatCharacter.id === 'detective' && (
          <SilwooPage
            key={chatSession.id}
            character={chatCharacter}
            session={chatSession}
            starter={starter}
            onCounsel={(id, text) => {
              const c = byId(id);
              if (!c) return;
              const s = store.createSession({ character: c.id, title: '새 상담', origin: 'handoff', memo: memoForNew(store.listAnalyses()) });
              store.setDraft(s.id, text);
              openSession(c, s);
            }}
            onSeohwa={(text) => openSession(seohwa, store.createSession({ character: seohwa.id, title: '새 상담', origin: 'handoff', parentId: chatSession.id, memo: memoForNew(store.listAnalyses()) }), text)}
          />
        )}
        {screen === 'chat' && chatSession && chatCharacter.id !== 'tarot' && chatCharacter.id !== 'teacher' && chatCharacter.id !== 'detective' && (
          <ChatPage key={chatSession.id} hub={hub} age={age} character={chatCharacter} session={chatSession} onSwitchSession={(s) => openSession(chatCharacter, s)} onRepick={repick} autoSend={starter} onHandoffOut={handoffOut} onSwitchCounselor={switchCounselor} go={go} profile={{ type: myType, dayPillar }} />
        )}
        {screen === 'compat' && <CompatPage mySaju={mySaju} myType={myType} />}
        {screen === 'kakao' && <KakaoPage key={kakaoShot ? 'shot' : 'text'} initialMode={kakaoShot ? 'shot' : 'text'} />}
        {screen === 'detective' && <DetectivePage />}
      </main>
      {inTabRoot && <BottomTab active={tab} onChange={setTab} />}
      </div>
      {profile &&
        (() => {
          const P = profile.showcase ? CounselorProfile : CharacterProfile;
          return (
            <P
              c={profile}
              hub={hub}
              favorite={favorites.has(profile.id)}
              onToggleFavorite={favorites.toggle}
              onClose={closeProfile}
              escActive={!sheet && !analysesFor}
              {...(profile.screen === 'saju' && !birth ? { startLabel: '출생 정보 입력하고 상담 시작' } : {})}
              onStart={startWith}
              onAsk={(c, ask) => (ask.screen ? startWith(c, ask.screen) : startTopic(c, ask.text ?? ask.label))}
              onResume={resumeWith}
              onAnalyses={(c) => setAnalysesFor(c)}
              recent={(() => {
                const last = store.listSessions(profile.id)[0];
                return last ? { when: last.updatedAt } : null;
              })()}
            />
          );
        })()}
      {sheet && <SessionSheet c={sheet} onClose={() => setSheet(null)} onStart={(s) => openSession(sheet, s)} />}
      {analysesFor && <AnalysesSheet sourceCharacter={analysesFor.id} onClose={() => setAnalysesFor(null)} />}
    </div>
  );
}
