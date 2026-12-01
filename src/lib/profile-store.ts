/**
 * 내 프로필(성별 허브·나이) — 이 기기에만 저장한다 (9차 리뷰 13).
 * 성별을 고르거나 나이 입력을 마치는 즉시 저장하고, 앱을 열 때 가장 먼저 읽는다.
 * 실서비스: 토스 로그인의 성별·생년월일로 서버가 정한다.
 */
import { validAge } from './ai/personas';

export type Hub = '형' | '언니';
export interface StoredProfile {
  hub: Hub;
  age: number | null;
}
const KEY = 'yeonae.profile';
const OLD_AGE_KEY = 'yeonae.age'; // 예전에는 나이만 따로 저장했다
type StorageLike = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;
const storageOrNull = (): StorageLike | null => {
  try {
    return typeof localStorage === 'undefined' ? null : localStorage;
  } catch {
    return null;
  }
};

export function loadProfile(storage: StorageLike | null = storageOrNull()): StoredProfile {
  const base: StoredProfile = { hub: '형', age: null };
  try {
    const v = JSON.parse(storage?.getItem(KEY) ?? 'null') as Partial<StoredProfile> | null;
    if (v && typeof v === 'object') return { hub: v.hub === '언니' ? '언니' : '형', age: validAge(Number(v.age ?? NaN)) };
    const old = storage?.getItem(OLD_AGE_KEY);
    if (old != null) base.age = validAge(Number(old));
  } catch {
    /* ignore */
  }
  return base;
}

export function saveProfile(p: StoredProfile, storage: StorageLike | null = storageOrNull()): void {
  try {
    storage?.setItem(KEY, JSON.stringify({ hub: p.hub, age: validAge(Number(p.age ?? NaN)) }));
    storage?.removeItem(OLD_AGE_KEY);
  } catch {
    /* ignore */
  }
}
