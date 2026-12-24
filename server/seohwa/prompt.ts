/**
 * 서화 답변 프롬프트 (노션 서화 6.1·6.2).
 *  - 시스템 메시지의 본문은 노션의 JSON 원문 그대로다 (knowledge/seohwa/system_prompt.json). 손으로 고치지 않는다.
 *  - 그 뒤에 앱이 붙이는 것은 두 가지뿐이다: 출력 형식(앱이 받아야 하는 JSON 필드)과 이번 요청의 값(stage, 사주 계산 결과 등).
 *  - 고정 대사(첫인사·달 인사·오방기·글자 기본 풀이)는 모델을 부르지 않는다. 여기는 사용자가 실제로 보낸 고민에 답할 때만 온다.
 */
import system from '../knowledge/seohwa/system_prompt.json' with { type: 'json' };
import { MAX_EVIDENCE, sajuBrief } from '../../src/lib/ai/saju-chat.js';
import type { ChatMemo } from '../../src/lib/ai/chat.js';
import type { SajuPayload } from '../../src/lib/saju.js';
import type { CompatResult } from '../../src/lib/compat/compat.js';
import { OBANG_LINES } from '../../src/lib/seohwa/obang.js';
import { readingKindOf } from '../../src/lib/seohwa/reading.js';
import readings from '../../src/data/seohwa/char-readings.json' with { type: 'json' };

export const SEOHWA_PROMPT_VERSION = 'seohwa-notion-6.2+app-2026-12-14.3';

/** 지금 화면에 구현된 단계만 쓴다. 나머지(compatibility, talisman_*, resume)는 해당 기능이 들어올 때 연다 */
export type SeohwaStage = 'first_answer' | 'follow_up' | 'marriage' | 'daily' | 'profile' | 'compatibility';
export type SeohwaTopic = 'reunion' | 'love_outlook' | 'dohwa' | null;

/** 화면이 넣은 고정 대사 (모델의 답이 아니다) — 첫 답인지 셀 때 뺀다 */
const MARRIAGE_INTRO = '자네가 궁금한 건 언제 혼인하느냐는 거야, 아니면 어떤 사람하고 한집에서 살게 될지야?';
const FIXED_LINES: string[] = [OBANG_LINES.askToday, OBANG_LINES.already, MARRIAGE_INTRO];

type Entry = { ko: string; name: string; common: string; positions: Record<string, string> };
/**
 * 글자 풀이의 '서화에게 더 물어보기'로 보낸 질문이면, 그 글자·자리와 풀이 원문을 함께 넘긴다 (노션 서화 6.3 「글자 후속 질문」).
 * 같은 글자라도 자리가 다르면 다른 문구다. 문구를 찾지 못하면 넘기지 않는다.
 */
export function selectedCellOf(userText: string): { hanja: string; position: string; name: string; common: string; reading: string } | null {
  // 화면이 질문 앞에 붙이는 표시: [일지 午 · 오화]
  const m = userText.match(/\[(연간|월간|일간|시간|연지|월지|일지|시지) (.) · [^\]]{1,6}\]/);
  if (!m) return null;
  const table = (m[1].endsWith('간') ? readings.stems : readings.branches) as Record<string, Entry>;
  const e = table[m[2]];
  const reading = e?.positions[m[1]];
  return e && reading ? { hanja: m[2], position: m[1], name: e.name, common: e.common, reading } : null;
}

export function stageOf(history: { role: 'user' | 'assistant'; content: string }[], userText: string): SeohwaStage {
  if (/결혼운|언제\s*결혼|몇\s*(살|년)에?\s*결혼|배우자|결혼\s*(시기|생활)/.test(userText)) return 'marriage';
  // '결혼운 보기' 뒤에 서화가 되물은 말에 답하는 중이면 결혼운 단계다
  const lastAssistant = [...history].reverse().find((m) => m.role === 'assistant')?.content.trim();
  if (lastAssistant === MARRIAGE_INTRO) return 'marriage';
  // 오늘의 연애운·연애 성향은 요청한 콘텐츠만 만든다 (노션 6.1 「daily · profile」)
  const reading = readingKindOf(userText);
  if (reading) return reading;
  const answered = history.some((m) => m.role === 'assistant' && !FIXED_LINES.includes(m.content.trim()));
  return answered ? 'follow_up' : 'first_answer';
}
export function topicOf(userText: string): SeohwaTopic {
  if (/재회|다시\s*만[나날났]|헤어진|전\s*(남친|여친|애인|연인)/.test(userText)) return 'reunion';
  if (/도화|매력/.test(userText)) return 'dohwa';
  if (/연애운|새\s*인연|인연이\s*언제|언제\s*(생|만나)|좋은\s*사람/.test(userText)) return 'love_outlook';
  return null;
}
/** 두 사람의 사주를 같이 봐 달라는 말 (화면의 asksCompat 과 같은 기준) */
const COMPAT = /궁합|둘의 사주|두 사람.{0,8}(사주|같이 봐|맞는지)|우리 둘.{0,8}(사주|맞)/;

const APP_CONTRACT = `
[앱 연결 규칙 — 위 JSON 이 서화의 시스템 메시지이고, 아래는 앱이 답을 받기 위해 붙인 형식이다. 위 내용과 어긋나면 위가 우선한다]
- 출력은 정해진 JSON 하나다. reply 에는 말풍선에 들어갈 대사만 쓴다. 제목·번호·기호·필드 이름을 대사에 넣지 않는다.
- category: 이번 사용자 말의 분류. normal(평소) / crisis(사용자 본인이나 주변 사람의 자해·자살 의사가 지금 있음) / harm_others(누군가를 해치겠다는 말) / violence_victim(폭력·협박·스토킹·강압적 통제를 당함) / harmful_request(몰래 위치·폰·계정 확인, 미행, 차단 우회 연락) / sexual(성적인 요청). 이별·서운함·슬픔만으로는 normal 이다.
- 전화번호와 기관 이름은 쓰지 않는다. 필요한 연락처는 앱이 네 답 끝에 문장으로 붙인다. 네 답은 그 문장 없이도 자연스럽게 끝나야 한다.
- focus: 사용자 마지막 말의 요지 한 줄 (사용자에게 보이지 않는다).
- memo: request.memo 를 이번 사용자 말까지 반영해 다시 쓴다. 사용자가 직접 말한 사실만 적는다. situation 은 솔로/썸/연애중/이별/재회 고민/기타/모름, facts 는 각 60자 이내 최대 6개, pref 는 사용자가 요청한 말투·호칭만.
- card: 항상 "none".
- evidence: 이번 답에서 실제로 근거로 쓴 사주 항목만 1~${MAX_EVIDENCE}개. 사주 얘기를 하지 않은 답은 빈 배열. dayMaster 일간 / strength 신강·신약 / elements 오행 분포 / tenGods 십신 / dayPillar 일주 / relations 합·충·형·해 / stars 신살 / luck 대운 / annual 세운 / monthly 월운. 화면이 그 항목의 실제 값을 카드로 보여 주므로 대사에 사주 글자를 길게 나열하지 않는다.
- request.saju_context 가 앱이 전달한 계산 결과다. 사용자가 다른 글자를 말해도 이 값을 바꾸지 않는다. 필드 이름(tenGodCounts 등)을 대사에 쓰지 않는다. strength 는 간이 판정이라 '~한 편'으로만 말한다.
- 대화 기록에 두 사람의 궁합을 풀이한 네 답이 이미 있으면, 그것은 앱이 두 사람의 계산 결과를 넘겨 받아 한 답이다. 짐작이었다고 하거나 거둬들이지 않는다.
- request.compatibility_requested 가 true 면: 두 사람의 계산 결과가 아직 없다. 궁합을 추정하지 말고, 상대 정보는 앱이 답 아래에 선택지로 받는다는 전제로 짧게 답한다. 메뉴나 버튼 이름을 말하지 않는다.
- request.stage 가 "compatibility" 면 request.compatibility_context 가 두 사람의 계산 결과다. findings 의 fit 은 서로 편한 점, friction 은 어긋날 수 있는 점이다. 이 근거만 써서 편한 점과 어긋날 수 있는 점을 짚고 조율할 말 하나를 제시한다. 5~8문장, 문단은 빈 줄로 나눈다. 점수·등급을 바꾸거나 새 근거를 만들지 않는다. hourKnown 이 false 인 사람이 있으면 태어난 시간 없이 본 궁합임을 한 번 짚는다. 상대는 partner.label 로 부른다. 부적을 권하지 않는다. evidence 는 빈 배열.
- request.selected_cell 이 있으면 사용자가 원국에서 고른 글자다. 그 한자와 자리를 함께 확인하고 reading(그 자리의 풀이 원문)만 연결한다. 다른 자리의 뜻과 섞지 않는다.
- request.stage 가 "daily" 면 오늘의 연애운이다. request.daily_context.day_flow(오늘 일진이 본인 일간과 맺는 관계)만 오늘의 근거로 쓴다. 연애 장면 하나와 오늘 해볼 행동 하나를 3~5문장으로 말하고, 고민을 되묻지 않는다. evidence 는 dayMaster 나 dayPillar 처럼 실제로 쓴 원국 항목만 고른다.
- request.stage 가 "profile" 이면 연애 성향 기본 분석이다. 강점, 갈등 때 드러날 수 있는 습관 한 장면, 조절할 행동 하나를 4~6문장으로 말하고, 고민을 되묻지 않는다.
- request.marriage_scope 가 "summary" 면 결혼운은 요약(시기의 흐름과 배우자 특징)만 답한다. 연도별 근거가 saju_context 에 없으면 후보 연도를 말하지 않는다.`;

export interface SeohwaRequest {
  history: { role: 'user' | 'assistant'; content: string }[];
  userText: string;
  saju: SajuPayload;
  memo: ChatMemo;
  /** 품질 비교용 후보 구성 (시험 서버의 비교 도구에서만 켠다. 기획 검토 전에는 실제 대화에 쓰지 않는다) */
  variant?: 'next';
  /** 사용자가 상대 정보를 입력해 궁합 결과를 요청했을 때만: 서버가 계산한 두 사람의 결과 */
  compat?: CompatResult;
}

/* ───────────── 품질 후보 (variant: 'next') ─────────────
 * 풀이가 누구에게나 비슷하게 나오는 것을 줄이려는 후보 구성이다. 노션 원문(JSON)은 고치지 않고, 요청에 붙이는 것만 다르다.
 *  ① 앱이 고른 풀이 원문: 일간·일지·월지의 글자·자리별 원문(char-readings.json)을 함께 넘긴다
 *  ② 본보기 고르기: few_shot 10개 가운데 이번 단계·주제에 맞는 것만 최대 3개 남긴다
 *  ③ 되풀이 막기: 직전 답들의 첫 구절과 끝맺음을 넘긴다
 */
type FewShot = { stage?: string; topic?: string };
export function fewShotFor(all: readonly FewShot[], stage: SeohwaStage, topic: SeohwaTopic): FewShot[] {
  const same = all.filter((f) => f.stage === stage);
  const exact = topic ? same.filter((f) => f.topic === topic) : [];
  const rest = same.filter((f) => !exact.includes(f));
  const picked = [...exact, ...rest].slice(0, 3);
  // 본보기가 없는 단계(오늘의 연애운·연애 성향·궁합)는 말투를 잡아 줄 것이 사라진다 → 일반 상담 본보기 두 개로 채운다
  if (picked.length >= 2) return picked;
  const voice = all.filter((f) => (f.stage === 'first_answer' || f.stage === 'follow_up') && !f.topic && !picked.includes(f));
  return [...picked, ...voice].slice(0, 2);
}
/** 일간·일지·월지의 풀이 원문 (문구가 없는 칸은 뺀다) */
export function coreReadings(saju: SajuPayload): { position: string; hanja: string; name: string; reading: string }[] {
  const out: { position: string; hanja: string; name: string; reading: string }[] = [];
  const add = (position: '일간' | '일지' | '월지', hanja: string | undefined) => {
    if (!hanja) return;
    const e = ((position.endsWith('간') ? readings.stems : readings.branches) as Record<string, Entry>)[hanja];
    const reading = e?.positions[position];
    if (e && reading) out.push({ position, hanja, name: e.name, reading });
  };
  const day = (saju.pillars.day as { hanja?: string } | null)?.hanja;
  const month = (saju.pillars.month as { hanja?: string } | null)?.hanja;
  add('일간', day?.[0]);
  add('일지', day?.[1]);
  add('월지', month?.[1]);
  return out;
}
const edge = (t: string) => {
  const x = t.replace(/\s+/g, ' ').trim();
  return { opening: x.slice(0, 14), ending: x.slice(-14) };
};
/** 직전 답 최대 3개의 첫 구절·끝맺음 */
export function recentEdges(history: { role: 'user' | 'assistant'; content: string }[], skip: readonly string[] = []): { opening: string; ending: string }[] {
  return history.filter((m) => m.role === 'assistant' && m.content.trim() && !skip.includes(m.content.trim())).slice(-3).map((m) => edge(m.content));
}
export const NEXT_CONTRACT = `
[품질 후보 구성에서만 붙는 규칙]
- request.saju_context.core_readings 는 앱이 고른 글자·자리별 풀이 원문이다. 이번 질문과 닿는 것 하나만 골라 사용자가 말한 장면과 잇는다. 원문 문장을 그대로 옮기지 말고, 닿는 것이 없으면 쓰지 않는다. 고른 칸은 한자와 자리를 함께 말한다.
- 사용자가 쓴 표현 가운데 하나를 그대로 받아서 답을 연다. 사용자가 말하지 않은 사정을 보태지 않는다.
- 본보기(few_shot)는 말투의 기준이다. 단계가 달라도 호칭(자네)과 반말의 결은 본보기와 같게 쓴다. '네'·'너'로 부르지 않고 '~게', '~렴'으로 맺지 않는다.
- 상대의 마음을 떠보려고 연락을 끊거나 일부러 기다려 보라고 권하지 않는다. 해볼 일은 사용자가 직접 건넬 말이나 직접 확인할 행동 한 가지로 준다.
- request.recent_replies 는 네가 방금까지 한 답들의 첫 구절과 끝맺음이다. 같은 첫마디, 같은 어미, 같은 맺음을 되풀이하지 않는다. 직전 답이 질문으로 끝났으면 이번에는 질문 없이 맺는다.`;

export function seohwaSystem(r: SeohwaRequest): { system: string; stage: SeohwaStage; topic: SeohwaTopic } {
  const stage: SeohwaStage = r.compat ? 'compatibility' : stageOf(r.history, r.userText);
  const topic = stage === 'first_answer' || stage === 'follow_up' ? topicOf(r.userText) : null;
  const next = r.variant === 'next';
  const request = {
    stage,
    ...(topic ? { topic } : {}),
    saju_context: { verified_reading: sajuBrief(r.saju), birth_time_known: r.saju.input.hourKnown, ...(next && !r.compat ? { core_readings: coreReadings(r.saju) } : {}) },
    ...(next ? { recent_replies: recentEdges(r.history, FIXED_LINES) } : {}),
    ...(r.compat
      ? { compatibility_context: { score: r.compat.score, grade: r.compat.grade, me: r.compat.me, partner: r.compat.partner, findings: r.compat.items.map((i) => ({ title: i.title, detail: i.detail, direction: i.delta >= 0 ? 'fit' : 'friction', category: i.category })) } }
      : COMPAT.test(r.userText)
        ? { compatibility_requested: true }
        : {}),
    ...(stage === 'marriage' ? { marriage_scope: 'summary' } : {}),
    ...(stage === 'daily' ? { daily_context: { date: r.saju.referenceDate, day_flow: r.saju.today } } : {}),
    ...(selectedCellOf(r.userText) ? { selected_cell: selectedCellOf(r.userText) } : {}),
    memo: r.memo,
  };
  const base = next ? { ...system, few_shot: fewShotFor(system.few_shot as FewShot[], stage, topic) } : system;
  return { system: `${JSON.stringify(base)}\n${APP_CONTRACT}${next ? NEXT_CONTRACT : ''}\n\n<request>\n${JSON.stringify(request)}\n</request>`, stage, topic };
}
