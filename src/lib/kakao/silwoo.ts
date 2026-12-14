/**
 * 진실우 탐정의 조사 기준 (노션 진실우 0.2·2절·2.1). 화면과 서버가 같은 값을 쓴다.
 * 통계는 기기에서 집계하고(src/lib/kakao/report.ts), 서버에는 이 파일의 집계값만 보낸다. 카톡 원문은 보내지 않는다.
 * 캡처 이미지(OCR)와 혼합 자료는 아직 받지 않는다 → TXT 유효 메시지 수만으로 구간을 정한다.
 */
import type { KakaoReport, Pair, RecentSpan } from './report';

export const SILWOO_POLICY_VERSION = 'silwoo-2026-12-14.2';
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
  /**
   * 같은 자료 안의 기간 비교 (노션 2.5): 최근 7일과 직전 7일. 두 구간 모두 표본 기준을 채운 지표(metrics)만 비교한다.
   * 구간이 온전히 들어가지 않거나 두 구간 모두에서 기준을 채운 지표가 없으면 null.
   */
  recent?: { last: SilwooSpan; prev: SilwooSpan; metrics: ('starts' | 'reply')[] } | null;
}
export interface SilwooSpan {
  from: string;
  to: string;
  messages: Pair<number>;
  starts: Pair<number>;
  replies: Pair<{ n: number; medianMin: number | null }>;
}
const spanOf = (x: RecentSpan): SilwooSpan => ({
  from: x.from,
  to: x.to,
  messages: x.messages,
  starts: x.initiations,
  replies: { me: { n: x.replies.me.n, medianMin: x.replies.me.n >= MIN_REPLY_SAMPLES ? x.replies.me.medianMin : null }, them: { n: x.replies.them.n, medianMin: x.replies.them.n >= MIN_REPLY_SAMPLES ? x.replies.them.medianMin : null } },
});
/** 두 구간 모두 표본 기준을 채운 지표만 남긴다. 하나도 없으면 비교를 만들지 않는다 */
export function recentOf(r: Pick<KakaoReport, 'recent'>): SilwooStats['recent'] {
  if (!r.recent) return null;
  const last = spanOf(r.recent.last);
  const prev = spanOf(r.recent.prev);
  const a = comparableOf(last);
  const metrics = comparableOf(prev).filter((m) => a.includes(m));
  return metrics.length ? { last, prev, metrics } : null;
}
/** 물음표 메시지의 비율: 각자 보낸 메시지 중 몇 %인가 (소수 한 자리, 노션 2절 표) */
export const pct1 = (a: number, total: number): number | null => (total > 0 ? Math.round((a / total) * 1000) / 10 : null);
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
    recent: recentOf(r),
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

/**
 * 지표의 뜻과 세는 기준을 묻는 말에는 정해 둔 설명으로 답하고 차감하지 않는다 (노션 진실우 0.2·3절 「기존 지표 정의는 무료」).
 * 고객님의 기록을 해석해 달라는 말(누가 더, 왜, 늦은 편인가 등)은 여기에 들지 않는다.
 */
const DEFINITIONS: [RegExp, string][] = [
  [/중앙값|가운데 값/, `고객님, 중앙값은 답장 시간을 짧은 순으로 놓았을 때 가운데 값이에요. 한 사람이 연달아 보낸 말의 마지막부터 상대방의 첫 답까지를 재고, ${GAP_HOURS}시간 넘는 공백은 뺐어요. 사람마다 답장 ${MIN_REPLY_SAMPLES}건 이상일 때만 보여 드려요.`],
  [/선톡|먼저 연락|대화 시작/, `고객님, 선톡은 마지막 메시지 뒤 ${GAP_HOURS}시간 넘게 조용하다가 온 첫 메시지를 새 대화의 시작으로 센 거예요. 자정이 지났다는 이유로 새로 세지 않고, 파일의 맨 처음 대화는 뺐어요. 대화 시작이 합쳐서 ${MIN_STARTS}회 이상일 때만 비율을 보여 드려요.`],
  [/답장\s*시간/, `고객님, 답장 시간은 한 사람이 연달아 보낸 말의 마지막부터 상대방의 첫 답까지 걸린 시간이에요. ${GAP_HOURS}시간 넘는 공백 뒤의 메시지는 새 대화의 시작으로 세고 답장에서는 뺐어요.`],
  [/물음표/, '고객님, 물음표 메시지는 글 메시지 가운데 물음표가 들어간 것만 센 수예요. 비율은 각자 보낸 메시지 중 몇 퍼센트인지예요. 물음표 없이 묻는 말은 빠질 수 있어요.'],
  [/유효 메시지|제외/, '고객님, 유효 메시지는 두 분이 보낸 것 가운데 시각을 읽을 수 있는 메시지예요. 삭제된 메시지와 시각을 알 수 없는 줄, 입장·퇴장 같은 안내 줄은 뺐어요.'],
  [/대화량/, '고객님, 대화량은 각자 보낸 메시지 수예요. 사진이나 이모티콘도 한 건으로 세요.'],
];
const DEFINITION_CUE = /(뭐|뭔|무엇|무슨 뜻|뜻이|의미|어떻게\s*(세|셌|셉|계산|재|쟀|집계)|기준이|기준은)/;
const PERSONAL_CUE = /왜|마음|편인|늦|빠르|많은|적은|줄었|늘었|식었|관심|누가 더|괜찮/;
export function definitionOf(text: string): string | null {
  const t = text.trim();
  if (t.length > 40 || !DEFINITION_CUE.test(t) || PERSONAL_CUE.test(t)) return null;
  return DEFINITIONS.find(([re]) => re.test(t))?.[1] ?? null;
}
