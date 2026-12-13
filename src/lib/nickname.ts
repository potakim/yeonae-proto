/**
 * 닉네임 — 앱에서 직접 입력받는다 (2026-12-13 결정). 홈의 내 정보에 표시하는 용도다.
 * 지금은 이 기기에만 저장하고 서버·모델에는 보내지 않는다. 캐릭터가 부르는 호칭과는 별개다.
 * 로그인이 붙으면 계정에 저장하는 것으로 옮긴다.
 */
import { useSyncExternalStore } from 'react';

const KEY = 'yeonae.nickname.v1';
export const NICKNAME_MAX = 12;
type StorageLike = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;
const storageOrNull = (): StorageLike | null => {
  try {
    return typeof localStorage === 'undefined' ? null : localStorage;
  } catch {
    return null;
  }
};

/** 앞뒤 공백과 줄바꿈·꺾쇠를 빼고 길이를 맞춘다. 남는 글자가 없으면 빈 문자열 */
export const cleanNickname = (v: string): string => [...v.replace(/[<>\r\n\t]/g, '').replace(/\s+/g, ' ').trim()].slice(0, NICKNAME_MAX).join('');

export function loadNickname(storage: StorageLike | null = storageOrNull()): string {
  try {
    return cleanNickname(storage?.getItem(KEY) ?? '');
  } catch {
    return '';
  }
}

const subs = new Set<() => void>();
/** 저장한다. 빈 값이면 지운다. 저장된 값을 돌려준다 */
export function saveNickname(v: string, storage: StorageLike | null = storageOrNull()): string {
  const n = cleanNickname(v);
  try {
    if (n) storage?.setItem(KEY, n);
    else storage?.removeItem(KEY);
  } catch {
    /* 저장이 막힌 환경: 이번 화면에서만 못 쓴다 */
  }
  subs.forEach((f) => f());
  return n;
}

export function useNickname(): string {
  return useSyncExternalStore(
    (f) => (subs.add(f), () => void subs.delete(f)),
    () => loadNickname(),
    () => '',
  );
}
