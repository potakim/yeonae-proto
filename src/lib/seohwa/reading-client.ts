/** 오늘의 연애운·연애 성향 기본 분석 요청. 서버 저장이 켜져 있을 때만 서버가 횟수를 세고 결과를 보관한다 */
import type { SessionStore } from '../sessions/store';
import type { Evidence } from '../ai/saju-chat';
import type { SajuInput } from '../saju';
import type { ReadingKind } from './reading';

export interface ReadingResult {
  kind: ReadingKind;
  reply?: string;
  /** 무료분을 이미 썼고 조건(원국)이 바뀌어 새로 만들 수 없다 */
  blocked?: 'free_used';
  evidence?: Evidence[];
  /** 이미 본 결과를 다시 보여 준 것 */
  reused: boolean;
}
type Feature = <T>(method: 'GET' | 'POST', path: string, body?: unknown) => Promise<T> | null;

/** 서버 저장이 꺼져 있으면 null → 보통 상담 답변으로 처리한다 (이 경우 횟수는 세지 않는다) */
export function seohwaReading(store: SessionStore, kind: ReadingKind, birth: SajuInput, text: string): Promise<ReadingResult> | null {
  const f = (store as { feature?: Feature }).feature;
  return typeof f === 'function' ? f.call(store, 'POST', '/v1/seohwa/reading', { kind, birth, text }) as Promise<ReadingResult> | null : null;
}
