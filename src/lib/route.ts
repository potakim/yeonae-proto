/**
 * 화면별 주소 (9차 리뷰 14).
 *
 * 홈·프로필·상담방이 각자 주소를 가진다. 브라우저 뒤로 한 번은 직전 화면으로 돌아가고,
 * 새로고침해도 보고 있던 화면이 다시 열린다.
 *   /                홈 탭        /talk  /intro  /my   다른 탭 (탭끼리는 방문 기록을 쌓지 않는다)
 *   /profile/:id     캐릭터 프로필 (홈 위에 열린다)
 *   /chat/:sessionId 상담방
 *   /saju[/:sessionId] 서화 (사주 화면, 상담이 열려 있으면 그 상담)
 *   /personality  /compat  /kakao[/shot]  /detective
 * 앱인토스로 옮길 때도 WebView 의 방문 기록을 그대로 쓴다.
 */
export type TabKey = 'home' | 'talk' | 'intro' | 'my';
export type FormScreen = 'personality' | 'compat' | 'kakao' | 'detective';
export type Route =
  | { kind: 'tab'; tab: TabKey }
  | { kind: 'profile'; id: string }
  | { kind: 'chat'; id: string }
  | { kind: 'saju'; id: string | null }
  | { kind: 'screen'; screen: FormScreen; sub?: string };

const TABS: TabKey[] = ['talk', 'intro', 'my'];
const FORMS: FormScreen[] = ['personality', 'compat', 'kakao', 'detective'];
const ID = /^[A-Za-z0-9_-]{1,64}$/;

export function toPath(r: Route): string {
  switch (r.kind) {
    case 'tab':
      return r.tab === 'home' ? '/' : `/${r.tab}`;
    case 'profile':
      return `/profile/${r.id}`;
    case 'chat':
      return `/chat/${r.id}`;
    case 'saju':
      return r.id ? `/saju/${r.id}` : '/saju';
    case 'screen':
      return r.sub ? `/${r.screen}/${r.sub}` : `/${r.screen}`;
  }
}

/** 모르는 주소는 홈으로 본다 */
export function parsePath(pathname: string): Route {
  const [a = '', b = '', ...rest] = pathname.split('/').filter(Boolean);
  const home: Route = { kind: 'tab', tab: 'home' };
  if (rest.length > 0) return home;
  if (!a) return home;
  if ((TABS as string[]).includes(a)) return b ? home : { kind: 'tab', tab: a as TabKey };
  if (a === 'profile') return ID.test(b) ? { kind: 'profile', id: b } : home;
  if (a === 'chat') return ID.test(b) ? { kind: 'chat', id: b } : home;
  if (a === 'saju') return !b ? { kind: 'saju', id: null } : ID.test(b) ? { kind: 'saju', id: b } : home;
  if ((FORMS as string[]).includes(a)) {
    if (!b) return { kind: 'screen', screen: a as FormScreen };
    return a === 'kakao' && b === 'shot' ? { kind: 'screen', screen: 'kakao', sub: 'shot' } : home;
  }
  return home;
}
