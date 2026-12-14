/**
 * 이해인 선생님의 검사 결과 표시 규칙 (노션 이해인 2.2).
 * 표시용 백분율을 반올림하기 전에 양쪽 원점수를 비교한다. 동점인 축은 임의로 채우지 않는다.
 * 16문항의 문구·축 배정·점수 환산은 노션에서 "별도 확정"이라 지금은 앱의 빠른 16문항 초안을 쓴다 (기획 확인 목록).
 */
import { LIKERT, getQuestions, type Pole } from './questions';
import { scorePersonality, type Answers, type PersonalityResult } from './scoring';
import { TYPE_PROFILES } from './types';

export const HAEIN_QUESTIONS = getQuestions('quick');
export const HAEIN_TEST_NOTE = '자체 제작한 성격유형 테스트예요. 공식 MBTI® 검사와 관련이 없어요.';
/** 보낸 문장이 성향 검사를 해 달라는 말인지 (사용자가 '보내기'를 눌러 실제 전송한 문장으로만 판단한다) */
export const asksTest = (text: string): boolean => /(성향|성격|유형|mbti|엠비티아이)\s*(유형)?\s*(검사|테스트)|검사\s*(부터|를|해|할|하고|시작|받)|테스트\s*(부터|해|할|하고|시작)/i.test(text) && !/(싫|안\s*할|하지\s*않|말고)/.test(text);

const WITH_BATCHIM: Pole[] = ['N'];
const and = (poles: Pole[]): string => (poles.length <= 1 ? poles.join('') : `${poles.slice(0, -1).join(', ')}${WITH_BATCHIM.includes(poles[poles.length - 2]) ? '과' : '와'} ${poles[poles.length - 1]}`);

export interface HaeinVerdict {
  result: PersonalityResult;
  /** 네 축 모두 차이가 있을 때만 네 글자 유형 */
  type: string | null;
  nickname: string | null;
  /** 유형을 붙이지 않을 때의 한 줄 */
  line: string | null;
  ties: string[];
}
export function verdictOf(answers: Answers): HaeinVerdict {
  const result = scorePersonality(HAEIN_QUESTIONS, answers);
  const ties = result.axes.filter((a) => a.raw === 0);
  const decided = result.axes.filter((a) => a.raw !== 0);
  if (ties.length === 4) return { result, type: null, nickname: null, line: '이번 답변에서는 뚜렷한 유형이 나타나지 않았어요.', ties: ties.map((a) => a.axis) };
  if (ties.length) return { result, type: null, nickname: null, line: `이번에는 ${and(decided.map((a) => a.pole))} 쪽 응답이 더 많았어요.`, ties: ties.map((a) => a.axis) };
  return { result, type: result.type, nickname: TYPE_PROFILES[result.type]?.nickname ?? null, line: null, ties: [] };
}
export const answerLabel = (v: number): string => LIKERT.find((l) => l.value === v)?.label ?? '';
/**
 * 유형이 뚜렷하지 않을 때 비교에 쓰는 '응답한 행동' (노션 유료 상품 BM 4절 「응답한 행동 중심 해석」):
 * 연애 문항 가운데 분명하게 답한 것(그렇다·매우 그렇다 / 아니다·전혀 아니다)을 문장과 답으로 넘긴다.
 */
export function answeredBehaviors(answers: Answers): string {
  const strong = HAEIN_QUESTIONS.filter((q) => q.context === 'love' && answers[q.id] !== undefined && answers[q.id] !== 3);
  return strong.slice(0, 8).map((q) => `"${q.text}" → ${answerLabel(answers[q.id])}`).join(' / ');
}
/** 선생님에게 전달할 결과 전체의 요약 (사용자가 '결과 전체'를 골랐을 때만 넘긴다) */
export function verdictSummary(v: HaeinVerdict): string {
  const axes = v.result.axes.map((a) => (a.raw === 0 ? `${a.left}/${a.right} 동점` : `${a.pole} 쪽(${a.pole === a.left ? a.leftPercent : 100 - a.leftPercent}%)`)).join(', ');
  return `성향 검사 결과: ${v.type ? `${v.type}` : '유형 미정'} · ${axes}`;
}
