/**
 * 상담 기억의 내용 (노션 최종기획안 1.9.1 「기억 범위」·「자세히 보기」).
 * 이용 항목은 고민 주제·관계 상황 요약·마지막 상담 시각뿐이다. 원문·상대방 식별정보(이름·별칭)·사실 목록은 넣지 않는다.
 * 요약은 상담 메모(모델이 '사용자가 직접 말한 것만' 적는 값)의 상황과 고민에서 만든다.
 */
export const MEMORY_TOPICS = ['contact', 'reunion', 'conflict', 'new_relationship', 'expression', 'trust'] as const;
export type MemoryTopic = (typeof MEMORY_TOPICS)[number];
export const MEMORY_TOPIC_LABEL: Record<MemoryTopic, string> = { contact: '연락', reunion: '재회', conflict: '다툼', new_relationship: '새로운 만남', expression: '마음 표현', trust: '믿음' };
export const MAX_MEMORY_SUMMARY = 120;

const RULES: [MemoryTopic, RegExp][] = [
  ['reunion', /재회|다시\s*만[나날났]|헤어[진졌지]|이별|전\s*(남친|여친|애인|연인|남자친구|여자친구)/],
  ['conflict', /다툼|다투|다퉈|다퉜|싸우|싸움|싸웠|싸워|갈등/],
  ['trust', /믿음|신뢰|못\s*믿|의심|거짓말|바람/],
  ['contact', /연락|답장|읽씹|안읽씹|카톡|전화/],
  ['new_relationship', /새\s*인연|새로운\s*(만남|사람|인연)|소개팅|썸|호감/],
  ['expression', /표현|고백|마음을?\s*전|말을?\s*못|서운하다고/],
];
/** 서화의 재방문 질문(concern_questions)에 쓰는 주제 코드. 맞는 것이 없으면 null */
export const memoryTopicOf = (text: string): MemoryTopic | null => RULES.find(([, re]) => re.test(text))?.[0] ?? null;

/** 기억으로 남길 요약. 고민이 없으면 만들지 않는다(null) */
export function memorySummaryOf(memo: { situation?: unknown; concern?: unknown }): { topic: MemoryTopic | null; summary: string } | null {
  const concern = typeof memo.concern === 'string' ? memo.concern.replace(/\s+/g, ' ').trim() : '';
  if (!concern) return null;
  const situation = typeof memo.situation === 'string' && memo.situation !== '모름' && memo.situation !== '기타' ? memo.situation.trim().slice(0, 10) : '';
  return { topic: memoryTopicOf(concern), summary: `${situation ? `${situation} · ` : ''}${concern}`.slice(0, MAX_MEMORY_SUMMARY) };
}
export interface MemoryItem {
  id: string;
  character: string;
  topic: MemoryTopic | null;
  summary: string;
  lastAt: string;
}
