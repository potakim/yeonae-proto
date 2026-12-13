/**
 * 달 위상 8단계 (서화 달 인사용 — 노션 서화 6.4). 운세 계산에는 쓰지 않는다.
 * 평균 삭망월로 계산한 근사값이다. 실제 삭·망 시각과 최대 반나절쯤 어긋날 수 있어, 단계의 경계 날에는 하루 차이가 날 수 있다.
 */
export const PHASE_IDS = ['new_moon', 'waxing_crescent', 'first_quarter', 'waxing_gibbous', 'full_moon', 'waning_gibbous', 'last_quarter', 'waning_crescent'] as const;
export type PhaseId = (typeof PHASE_IDS)[number];

const SYNODIC = 29.530588853;
/** 기준 삭: 2000-01-06 18:14 UTC */
const EPOCH = Date.UTC(2000, 0, 6, 18, 14);

/** 삭에서 지난 날수 (0 이상 29.53 미만) */
export function moonAge(at: number): number {
  const days = (at - EPOCH) / 86_400_000;
  return ((days % SYNODIC) + SYNODIC) % SYNODIC;
}

/** 그 순간의 위상. 여덟 단계는 주기를 8등분하고, 삭·상현·망·하현이 각 구간의 가운데에 오게 한다 */
export function phaseAt(at: number): PhaseId {
  const turn = moonAge(at) / SYNODIC;
  return PHASE_IDS[Math.floor(((turn + 1 / 16) % 1) * 8)];
}

/** 한국 날짜의 위상 — 하루 동안 바뀌지 않게 그날 정오(한국 시간)로 판정한다 */
export function phaseOfKstDay(now: number): PhaseId {
  const kst = new Date(now + 9 * 3600_000);
  return phaseAt(Date.UTC(kst.getUTCFullYear(), kst.getUTCMonth(), kst.getUTCDate(), 12) - 9 * 3600_000);
}
