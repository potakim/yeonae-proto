/**
 * 서화의 첫마디와 달 인사 (노션 서화 6.4·6.4.1). 모델을 부르지 않는다.
 * 규칙 원문은 knowledge/seohwa/lunar_phase_rules.json (노션의 JSON 그대로). 이 파일은 그 안에서 한 줄을 고른다.
 * 달 위상은 인사의 소재일 뿐이고, 사주 판단이나 운세 계산에는 영향을 주지 않는다.
 */
import rules from '../knowledge/seohwa/lunar_phase_rules.json' with { type: 'json' };
import { phaseOfKstDay, type PhaseId } from '../../src/lib/seohwa/moon.js';

export type Visit = 'first' | 'return';
export const BRANCHES = ['子', '丑', '寅', '卯', '辰', '巳', '午', '未', '申', '酉', '戌', '亥'] as const;
export const isBranch = (v: unknown): v is (typeof BRANCHES)[number] => BRANCHES.includes(v as (typeof BRANCHES)[number]);

interface Phase {
  phase_id: string;
  opening: string[];
  day_branches: Record<string, { moon_line: string } | undefined>;
}
const phases = rules.phases as unknown as Phase[];
const fallback = rules.greeting_policy.on_lunar_lookup_failure;

/** 출력 전 말투 확인 (노션 6.4.1): 문장 끝의 '~렴'을 서화의 말투 '~자'로 맞춘다 */
export const fixTone = (line: string): string => line.replace(/눈여겨보렴/g, '눈여겨보자').replace(/쉬어 가렴/g, '쉬어 가자').replace(/챙겨 보렴/g, '챙겨 보자');

/**
 * [첫마디, 달 문구] 를 돌려준다. 달 문구를 찾지 못하면 첫마디만.
 *  - 일지가 없으면 위상의 기본 달 문구를 쓴다.
 *  - 재방문 첫마디는 "또 왔구나." 이고, 뒤의 달 문구가 '구나'로 끝나면 "또 왔네." 로 바꾼다 (어미 겹침 방지).
 */
/** 상담 기억으로 확인된 주제가 있을 때의 재방문 질문 (노션 서화 6.3·lunar_phase_rules 의 concern_questions). 모르는 코드는 null */
export const concernQuestion = (topic: string | null | undefined): string | null => (topic && (rules.concern_questions as Record<string, string | undefined>)[topic]) || null;

export function seohwaOpening(now: number, visit: Visit, branch: string | null, phaseId: PhaseId | null = phaseOfKstDay(now)): { lines: string[]; phase: PhaseId | null } {
  const phase = phaseId ? phases.find((p) => p.phase_id === phaseId) : undefined;
  const picked = phase ? (branch && phase.day_branches[branch]?.moon_line) || phase.opening[1] : null;
  const moon = picked ? fixTone(picked) : null;
  const first = visit === 'first' ? fallback.first_visit : moon && /구나[.!]?$/.test(moon) ? '또 왔네.' : fallback.return_visit;
  return { lines: moon ? [first, moon] : [first], phase: phase ? (phaseId as PhaseId) : null };
}
