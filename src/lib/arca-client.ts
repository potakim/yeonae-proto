/**
 * 아르카 타로의 서버 창구 (/v1/tarot). 카드는 서버가 뽑아 저장하고, 화면은 회차 ID 만 들고 다닌다.
 */
import type { TarotProduct } from '../data/tarot/cards';
import type { Account } from './auth-client';
import type { ArcaCardView, SessionStore } from './sessions/store';

export interface ArcaRound {
  id: string;
  product: TarotProduct;
  originId: string | null;
  pick: number;
  of: number;
  count: number;
  kept: number;
  revealed: boolean;
  cards: ArcaCardView[];
  lines: string[];
  question: string[];
  lastStatus: string | null;
  reading: string | null;
  benefit: 'daily_free' | 'first_free' | 'credits';
  price: number;
  charged: number | null;
  done: boolean;
}
export interface ArcaState {
  daily: { used: boolean; nextAt: string };
  firstFree: boolean;
  follow: { freeLeft: number };
  prices: Record<TarotProduct, number>;
}
export type ArcaStatus = 'reading' | 'need_question' | 'out_of_scope' | 'safety';
export interface ArcaReadResult {
  status: ArcaStatus;
  reply: string;
  cards?: ArcaCardView[];
  charged: number | null;
  benefit?: string;
  account?: Partial<Account>;
}

type Feature = <T>(method: 'GET' | 'POST', path: string, body?: unknown) => Promise<T> | null;
function call<T>(store: SessionStore, method: 'GET' | 'POST', path: string, body?: unknown): Promise<T> {
  const f = (store as { feature?: Feature }).feature;
  const r = typeof f === 'function' ? f.call(store, method, path, body) : null;
  if (!r) return Promise.reject(new Error('서버에 연결되지 않았어요.'));
  return r as Promise<T>;
}

export const arcaState = (store: SessionStore) => call<ArcaState>(store, 'GET', '/v1/tarot/state');
export const arcaCheck = (store: SessionStore, parts: string[]) => call<{ status: 'ok' | 'need_question' | 'out_of_scope' | 'safety'; reply: string }>(store, 'POST', '/v1/tarot/check', { parts });
export const arcaCreate = (store: SessionStore, body: { id: string; roomRef: string; product: TarotProduct; question?: string[]; originId?: string; confirm?: boolean }) =>
  call<{ round: ArcaRound }>(store, 'POST', '/v1/tarot/rounds', body).then((r) => r.round);
export const arcaReveal = (store: SessionStore, id: string) => call<{ round: ArcaRound }>(store, 'POST', `/v1/tarot/rounds/${id}/reveal`).then((r) => r.round);
export const arcaRead = (store: SessionStore, id: string, body: { question?: string; confirm?: boolean } = {}) => call<ArcaReadResult>(store, 'POST', `/v1/tarot/rounds/${id}/read`, body);

export interface ArcaChatResult {
  status: 'reading' | 'out_of_scope' | 'safety';
  intent: string | null;
  action: 'none' | 'birthday' | 'more_reading' | 'counsel' | 'compat' | 'end';
  reply: string;
  zodiac?: string | null;
  charged: number | null;
  counted: 'explain' | 'free' | 'credit' | null;
  account?: Partial<Account>;
  follow: { freeLeft: number };
}
export const arcaChat = (
  store: SessionStore,
  body: { roundId: string; requestId: string; content: string; history: { role: 'user' | 'assistant'; content: string }[]; birth?: object; birthSubmitted?: boolean; birthdayDeclined?: boolean; astrologyUsed?: boolean; confirm?: boolean },
) => call<ArcaChatResult>(store, 'POST', '/v1/tarot/chat', body);
