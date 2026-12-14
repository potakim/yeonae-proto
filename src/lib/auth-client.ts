/**
 * 로그인 상태와 크레딧 잔액 (서버 값의 사본), 그리고 로그인 안내 시트를 여는 창구.
 * 토스 로그인이 붙기 전까지는 시험 서버에서만 켜지는 '시험용 로그인'을 쓴다 (2026-12-14 결정). 붙으면 login() 의 내용만 바꾼다.
 */
import { useSyncExternalStore } from 'react';
import type { SessionStore } from './sessions/store';

export interface Account {
  member: boolean;
  /** 시험용 로그인으로 회원이 된 이용자 */
  dev: boolean;
  credits: number;
  /** 이 서버에서 시험용 로그인을 쓸 수 있는가 */
  devLogin: boolean;
}
const EMPTY: Account = { member: false, dev: false, credits: 0, devLogin: false };
type Feature = <T>(method: 'GET' | 'POST', path: string, body?: unknown) => Promise<T> | null;
const featureOf = (store: SessionStore): Feature | null => {
  const f = (store as { feature?: Feature }).feature;
  return typeof f === 'function' ? f.bind(store) : null;
};

let account: Account = EMPTY;
const subs = new Set<() => void>();
const set = (next: Account) => {
  account = next;
  subs.forEach((f) => f());
};
export const getAccount = (): Account => account;
export const setAccount = (next: Partial<Account>) => set({ ...account, ...next });
export const useAccount = (): Account =>
  useSyncExternalStore(
    (f) => (subs.add(f), () => void subs.delete(f)),
    () => account,
    () => EMPTY,
  );
/** 앱이 열릴 때 한 번 묶는다. 어느 화면으로 바로 들어와도 로그인 상태를 먼저 맞춘 뒤 로그인 여부를 판단한다 */
let ready: Promise<unknown> | null = null;
export function bindAccount(store: SessionStore): void {
  ready = syncAccount(store);
}
export async function syncAccount(store: SessionStore): Promise<Account> {
  try {
    const r = await featureOf(store)?.<Account>('GET', '/v1/account');
    if (r) set(r);
  } catch {
    /* 닿지 않으면 사본 유지 */
  }
  return account;
}
export async function login(store: SessionStore): Promise<Account> {
  const r = await featureOf(store)?.<Account>('POST', '/v1/dev/login');
  if (r) set(r);
  return account;
}
export async function logout(store: SessionStore): Promise<Account> {
  const r = await featureOf(store)?.<Account>('POST', '/v1/dev/logout');
  if (r) set(r);
  return account;
}

// ── 로그인 안내 시트: 로그인이 필요한 자리에서 requestLogin(문구) 를 부르면 시트가 열리고, 로그인하면 true / '나중에'·닫기면 false
export interface LoginAsk {
  message: string;
  /** 주 버튼 문구 (노션의 자리별 문구). 없으면 '토스로 로그인하기' */
  action?: string;
  resolve: (ok: boolean) => void;
}
let ask: LoginAsk | null = null;
const askSubs = new Set<() => void>();
const setAsk = (next: LoginAsk | null) => {
  ask = next;
  askSubs.forEach((f) => f());
};
export const useLoginAsk = (): LoginAsk | null =>
  useSyncExternalStore(
    (f) => (askSubs.add(f), () => void askSubs.delete(f)),
    () => ask,
    () => null,
  );
/** 이미 로그인했으면 시트를 건너뛴다. 취소·실패해도 호출한 쪽의 입력·초안·화면 위치는 그대로다 */
export async function requestLogin(message: string, action?: string): Promise<boolean> {
  await ready?.catch(() => {});
  // 로그인 수단이 없는 곳(서버 없는 미리보기 등)에서는 막지 않는다. 시험 서버·실서비스에서는 로그인 수단이 있다
  if (account.member || !account.devLogin) return true;
  ask?.resolve(false);
  return new Promise((resolve) => setAsk({ message, action, resolve }));
}
export function answerLogin(ok: boolean): void {
  const cur = ask;
  setAsk(null);
  cur?.resolve(ok);
}
