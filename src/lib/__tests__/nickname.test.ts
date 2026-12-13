import { describe, expect, it } from 'vitest';
import { NICKNAME_MAX, cleanNickname, loadNickname, saveNickname } from '../nickname';

const mem = () => {
  const m = new Map<string, string>();
  return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), removeItem: (k: string) => void m.delete(k), m };
};

describe('닉네임 (앱에서 입력, 2026-12-13)', () => {
  it('공백·줄바꿈·꺾쇠를 정리하고 12자로 자른다', () => {
    expect(cleanNickname('  달빛   토끼 \n')).toBe('달빛 토끼');
    expect(cleanNickname('<b>민지</b>')).toBe('b민지/b');
    expect([...cleanNickname('가'.repeat(30))]).toHaveLength(NICKNAME_MAX);
    expect(cleanNickname('   ')).toBe('');
  });
  it('저장하고 다시 읽는다. 빈 값으로 저장하면 지워진다', () => {
    const s = mem();
    expect(saveNickname(' 민지 ', s)).toBe('민지');
    expect(loadNickname(s)).toBe('민지');
    saveNickname('', s);
    expect(loadNickname(s)).toBe('');
    expect(s.m.size).toBe(0);
  });
});
