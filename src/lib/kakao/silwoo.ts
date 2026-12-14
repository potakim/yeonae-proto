/**
 * 진실우 탐정의 조사 기준 (노션 진실우 0.2·2절·2.1). 화면과 서버가 같은 값을 쓴다.
 * 통계는 기기에서 집계하고(src/lib/kakao/report.ts), 서버에는 이 파일의 집계값만 보낸다. 카톡 원문은 보내지 않는다.
 * 캡처 이미지(OCR)와 혼합 자료는 아직 받지 않는다 → TXT 유효 메시지 수만으로 구간을 정한다.
 */
import type { KakaoReport, Pair } from './report';

export const SILWOO_POLICY_VERSION = 'silwoo-2026-12-14.1';
export const KAKAO_MAX_BYTES = 20 * 1024 * 1024;
/** 선톡 비율은 유효한 대화 시작이 합계 5회 이상, 답장 중앙값은 사람별 10회 이상일 때만 보인다 */
export const MIN_STARTS = 5;
export const MIN_REPLY_SAMPLES = 10;
export const GAP_HOURS = 6;

export type KakaoTier = 'small' | 'normal' | 'deep' | 'oversized';
export const KAKAO_TIER: Record<Exclude<KakaoTier, 'oversized'>, { max: number; price: number; label: string }> = {
  small: { max: 2000, price: 2, label: '소규모 조사' },
  normal: { max: 10000, price: 4, label: '일반 조사' },
  deep: { max: 30000, price: 8, label: '심층 조사' },
};
/** 유효 메시지 수 T 의 구간: T/2000 ≤ 1 → 소규모, T/10000 ≤ 1 → 일반, T/30000 ≤ 1 → 심층. 반올림 없이 비교한다 */
export const tierOf = (valid: number): KakaoTier => (valid <= KAKAO_TIER.small.max ? 'small' : valid <= KAKAO_TIER.normal.max ? 'normal' : valid <= KAKAO_TIER.deep.max ? 'deep' : 'oversized');
/** 첫 조사는 일반 조사 한도까지 무료. 심층을 첫 의뢰로 하면 일반 무료분(4크레딧 상당)을 빼고 차액만 받는다 */
export const FREE_FIRST_CREDITS = KAKAO_TIER.normal.price;
/** 후속 채팅: 새 장면 해석 또는 일반 맞춤 답변 1크레딧 (유료 보고서의 기존 결과 설명 1회가 먼저) */
export const KAKAO_FOLLOW_PRICE = 1;

export interface SilwooStats {
  period: { from: string; to: string; days: number };
  /** 분석 가능한 메시지 수 (견적의 T) */
  valid: number;
  excluded: { others: number; deleted: number; noTime: number };
  messages: Pair<number>;
  starts: Pair<number>;
  replies: Pair<{ n: number; medianMin: number | null }>;
  questions: Pair<number>;
  /** 끝난 대화의 마지막 메시지를 보낸 횟수 */
  lastMessage: Pair<number>;
}
export function statsOf(r: KakaoReport): SilwooStats {
  const reply = (w: 'me' | 'them') => ({ n: r.basic.reply[w].n, medianMin: r.basic.reply[w].n >= MIN_REPLY_SAMPLES ? r.basic.reply[w].medianMin : null });
  return {
    period: { from: r.scope.from, to: r.scope.to, days: r.scope.days },
    valid: r.scope.analyzed,
    excluded: r.scope.excluded,
    messages: r.basic.messages,
    starts: r.basic.initiations,
    replies: { me: reply('me'), them: reply('them') },
    questions: r.basic.questions,
    lastMessage: r.detail.lastMessage,
  };
}
/** 두 사람을 비교할 수 있는 핵심 지표 (노션 2.1 「견적 허용 기준」). 대화량·물음표·한쪽 중앙값은 세지 않는다 */
export function comparableOf(s: Pick<SilwooStats, 'starts' | 'replies'>): ('starts' | 'reply')[] {
  return [...(s.starts.me + s.starts.them >= MIN_STARTS ? (['starts'] as const) : []), ...(s.replies.me.n >= MIN_REPLY_SAMPLES && s.replies.them.n >= MIN_REPLY_SAMPLES ? (['reply'] as const) : [])];
}
export const pctOf = (a: number, total: number): number | null => (total > 0 ? Math.round((a / total) * 100) : null);
export const fmtMinutes = (m: number | null): string => (m === null ? '자료 부족' : m < 60 ? `${m}분` : `${Math.floor(m / 60)}시간 ${m % 60}분`);

/** 화면의 고정 대사 (노션 진실우 0.4·1.3·0.3). 모델이 만들지 않는다 */
export const SILWOO_LINES = {
  greeting: '흠, 고객님. 탐정 진실우입니다. 누가 먼저 연락했는지, 답장은 얼마나 걸렸는지 카톡에 남은 단서로 살펴드릴게요.',
  login: '내 카톡을 분석하려면 로그인이 필요해요',
  found: (n: number) => `흠, 고객님. 자료가 제법 묵직한데요? 확인해 보니 메시지가 ${n.toLocaleString('ko-KR')}개나 있네요.`,
  priceFree: '고객님, 첫 조사는 무료로 싹 다 해드리죠! 바로 조사 들어갈까요?',
  price: (credits: number) => `고객님, 상시가 ${credits}크레딧이면 조사부터 분석 리포트까지 싹 다 해드릴게요. 바로 조사 들어갈까요?`,
  priceDeepFirst: '흠, 고객님. 심층 조사는 8크레딧인데 첫 무료 혜택이 4크레딧 적용됐어요. 이번엔 4크레딧만 쓰시면 됩니다.',
  accepted: '굿 초이스, 고객님! 지금부터 제가 제대로 한번 파헤쳐 보겠습니다. 조금만 기다려주세요~ 단서 하나도 놓치지 않고 살펴볼게요.',
  done: '고객님, 조사 결과가 나왔습니다. 먼저 연락한 횟수부터 같이 살펴볼까요?',
  seohwaDeclined: '알겠습니다, 고객님. 그럼 수사 수첩으로 돌아오죠. 기록에 남은 단서부터 같이 더 살펴볼까요?',
} as const;
