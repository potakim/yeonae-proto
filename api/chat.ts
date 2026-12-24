/**
 * POST /api/chat — 캐릭터 채팅, 경량 모델.
 * 본문: { hub, character?, userAge?, messages: [{ role, content }], memo?: ChatMemo, shownCards?: Card[], profile?: { type?, dayPillar? }, birth?: SajuInput, speech?: 'formal' | 'casual',
 *         episodes?: EpisodeState, episodeId?: string, topic?: string }
 * 상담 캐릭터 4인(기훈·고은·성현·소영)은 ver.2 구조다: 고정 프롬프트 + 이번 턴에 서버가 고른 참고 사례 0~1개.
 * episodes 는 상담별 사례 상태(예고함·들려줌)이고 응답으로 갱신본을 돌려준다. episodeId 는 고민 버튼에 연결된 사례다.
 * character 가 seohwa 면 birth 가 필수다. 서버가 사주를 계산해 프롬프트에 넣고, 답에 쓰인 근거 카드(evidence)를 계산값으로 만들어 돌려준다.
 * hub(성별)·userAge 는 실서비스에서 토스 로그인 정보로 서버가 채운다. 프로토타입은 브라우저가 보낸 값을 쓴다.
 * 대화 내용은 저장하지 않는다 (브라우저가 대화·메모를 들고 있다가 매번 보냄).
 *
 * 일관성 장치: ① 메모(사용자가 말한 사실) 유지 ② 답 전에 마지막 말의 요지(focus)를 먼저 쓰게 함
 * ③ 카드 소개는 코드가 최종 결정 (2번째 사용자 발화부터, 같은 카드 재소개 금지)
 */
import {
  CARDS,
  CATEGORIES,
  CHAT_PROMPT_VERSION,
  MAX_CHARS,
  MAX_TURNS,
  SAFE_REPLY,
  safetyNote,
  withSafetyNote,
  strongCrisis,
  chatSchema,
  chatSchemaV2,
  chatSystem,
  EPISODE_USES,
  type EpisodeUse,
  gateCard,
  sanitizeMemo,
  stripCardMention,
  type ChatMemo,
  type Card,
  type Category,
  type Hub,
} from '../src/lib/ai/chat.js';
import { PERSONAS, PERSONA_VERSION, isPersonaId, validAge } from '../src/lib/ai/personas.js';
import { SAJU_CHAT_VERSION, buildEvidence, checkSajuReply, fallbackSajuReply, sajuChatSchema, PARTNER_BIRTH_UNKNOWN } from '../src/lib/ai/saju-chat.js';
import { toLlmPayload, todayKst, type SajuPayload } from '../src/lib/saju.js';
import { BadRequest, callJson, json, modelFor, rateLimited, readJsonBody, resolveCaller, type HandlerDeps } from '../server/llm.js';
import { parseBirth, safeSaju } from '../server/birth.js';
import { computeCompat, type CompatResult } from '../src/lib/compat/compat.js';
import { SEOHWA_PROMPT_VERSION, seohwaSystem, recentEdges } from '../server/seohwa/prompt.js';
import { CHARACTER_PROMPTS, EPISODES, PERSONA_V2_VERSION } from '../server/persona-v2/data.js';
import { NO_REPLY, nextEpisodeState, sanitizeEpisodeState, selectEpisode } from '../server/persona-v2/select.js';
import { pinFor } from '../server/persona-v2/pins.js';
import { isV2Id } from '../server/persona-v2/types.js';
import { WORRY_KINDS, handoffOf, type WorryKind } from '../src/data/handoff.js';
import { PRACTICE_OFFER_EXAMPLES, PRACTICE_WHEN, isPracticeCounselor } from '../src/data/practice.js';

/** 고민 버튼 문장(topic)이 고쳐 보낸 첫 메시지 안에 그대로 남아 있을 때만 버튼으로 본다. 통째로 다른 말을 썼으면 자유 입력이다 */
function topicOf(topic: unknown, text: string): string {
  const n = (s: string) => s.replace(/[^가-힣a-zA-Z0-9]/g, '');
  return typeof topic === 'string' && topic.length <= 80 && n(topic) && n(text).includes(n(topic)) ? topic : text;
}

export async function handleChat(request: Request, deps: HandlerDeps = {}): Promise<Response> {
  const env = deps.env ?? process.env;
  const body = await readJsonBody(request, env, 20_000);
  if (body instanceof Response) return body;

  // 성별은 서비스가 확인한 값만 쓴다. 없으면 null (형·누나 같은 호칭을 넘겨짚지 않는다)
  let hub: Hub = body.hub === '언니' ? '언니' : body.hub === '형' ? '형' : null;
  // 캐릭터 페르소나 (없으면 성별 허브). 프롬프트 버전 = chat + persona
  const persona = PERSONAS[isPersonaId(body.character) ? body.character : hub === '형' ? 'hub-m' : 'hub-f'];
  // 타로는 카드 추첨·입력 격리·출력 검사가 필요해 전용 경로만 쓴다 (3차 리뷰 2026-11-16)
  if (persona.id === 'tarot') return json(400, { error: '타로는 /api/tarot 을 사용해요.' });
  const raw = body.messages as { role?: unknown; content?: unknown }[] | undefined;
  if (!Array.isArray(raw) || raw.length === 0) return json(400, { error: 'messages 가 필요해요.' });
  const msgs = raw.slice(-MAX_TURNS).map((m) => ({
    role: m.role === 'assistant' ? ('assistant' as const) : ('user' as const),
    content: typeof m.content === 'string' ? m.content.slice(0, MAX_CHARS) : '',
  }));
  // 첫 메시지는 user 여야 한다
  while (msgs.length && msgs[0].role !== 'user') msgs.shift();
  const last = msgs[msgs.length - 1];
  if (!last || last.role !== 'user' || !last.content.trim()) return json(400, { error: '마지막 메시지는 사용자 메시지여야 해요.' });

  const memo = sanitizeMemo(body.memo);
  const shown: Card[] = Array.isArray(body.shownCards) ? (body.shownCards as unknown[]).filter((c): c is Card => CARDS.includes(c as Card) && c !== 'none') : [];
  const userTurns = msgs.filter((m) => m.role === 'user').length;
  let userAge = validAge(body.userAge);
  // 말투 설정 (마이 > 말투). 실서비스: 사용자 설정에서 서버가 읽는다
  const speech = body.speech === 'formal' || body.speech === 'casual' ? body.speech : null;

  // 서화: 서버가 생년월일로 사주를 직접 계산한다 (브라우저가 보낸 간지·풀이는 받지 않는다). 생년월일은 저장하지 않는다.
  let saju: SajuPayload | null = null;
  // 서화 궁합: 상대 출생 정보가 함께 오면 서버가 두 사람의 결과를 계산해 궁합 단계로 답한다. 상대 정보도 저장하지 않는다
  let compat: CompatResult | null = null;
  if (persona.id === 'seohwa') {
    if (!body.birth) return json(400, { error: '서화와 얘기하려면 출생 정보가 먼저 필요해요.', code: 'birth_required' });
    try {
      const birth = parseBirth(body.birth);
      const mine = safeSaju(birth);
      saju = toLlmPayload(mine, todayKst(deps.now?.() ?? new Date()));
      if (body.partner) {
        const p = body.partner as Record<string, unknown>;
        const label = typeof p.label === 'string' ? p.label.replace(/[<>{}\n\r]/g, '').trim().slice(0, 10) : '';
        compat = computeCompat({ label: '자네', saju: mine, mbti: null }, { label: label || '그 사람', saju: safeSaju(parseBirth(p.birth, 'partner.birth')), mbti: null });
      }
      hub = birth.gender === 'female' ? '언니' : '형'; // 성별·나이는 출생 정보 기준
      userAge = validAge(saju.ageNow) ?? userAge;
    } catch (e) {
      if (e instanceof BadRequest) return json(400, { error: e.message });
      throw e;
    }
  }
  // 상담 캐릭터 ver.2: 이번 턴에 보낼 참고 사례를 서버가 고른다 (0개 또는 1개)
  const v2Id = isV2Id(persona.id) ? persona.id : null;
  const episodes = v2Id ? EPISODES[v2Id] : [];
  const epState = sanitizeEpisodeState(body.episodes, episodes);
  // 서화는 노션의 시스템 메시지(6.2)를 그대로 쓴다. 다른 캐릭터의 공통 규칙 문단은 붙이지 않는다
  // 품질 비교용 후보 구성: 시험용 로그인이 켜진 서버에서만 받는다 (운영에서는 무시한다)
  const variant = body.variant === 'next' && env.DEV_LOGIN === '1' && !!env.INTERPRET_ACCESS_CODE ? ('next' as const) : null;
  const seohwa = saju ? seohwaSystem({ history: msgs.slice(0, -1), userText: last.content, saju, memo, ...(compat ? { compat } : {}), ...(variant ? { variant } : {}) }) : null;
  const version = seohwa ? `${SEOHWA_PROMPT_VERSION}+${SAJU_CHAT_VERSION}` : `${CHAT_PROMPT_VERSION}+${v2Id ? PERSONA_V2_VERSION : PERSONA_VERSION}`;

  // 안전망: 명백한 현재형 자해·자살 표현 (과거·부정·인용은 제외). 모델을 부르되, 못 부르면 고정 문구로 답한다.
  const strong = strongCrisis(last.content);
  // 안내 문장의 말투: 반말 캐릭터(연상 상담사·서화)는 반말, 그 밖은 해요체
  const tone = persona.ageRelation === 'older' || persona.id === 'seohwa' ? ('casual' as const) : ('polite' as const);
  const fallback = () => json(200, { reply: withSafetyNote(SAFE_REPLY.crisis, safetyNote('crisis', 'polite')), card: 'none', memo, safety: { category: 'crisis', by: 'rule' }, meta: { model: null, promptVersion: version, character: persona.id } });

  // "답장하지 마" — 모델을 부르지 않고 아무 말도 보내지 않는다 (ver.2 conversation_closing.exceptions)
  if (v2Id && !strong && NO_REPLY.test(last.content)) {
    return json(200, { reply: '', silent: true, card: 'none', memo, safety: null, episodes: epState, meta: { model: null, promptVersion: version, character: persona.id } });
  }
  const prevUser = [...msgs.slice(0, -1)].reverse().find((m) => m.role === 'user')?.content ?? '';
  const picked = v2Id
    ? selectEpisode(episodes, { userText: last.content, prevUserText: prevUser, pinnedId: typeof body.episodeId === 'string' ? body.episodeId : userTurns === 1 ? pinFor(v2Id, topicOf(body.topic, last.content)) : null, state: epState, risk: strong })
    : null;

  if (rateLimited(request, 'chat', 20)) return strong ? fallback() : json(429, { error: '대화가 너무 빨라요. 잠깐 쉬었다 해요.' });
  const call = resolveCaller(env, deps.callModel);
  if (call instanceof Response) return strong ? fallback() : call;
  const model = env.ANTHROPIC_MODEL_CHAT || modelFor(env, 'light');
  const profile = (body.profile ?? {}) as { type?: string; dayPillar?: string };
  const safeProfile = {
    type: typeof profile.type === 'string' && /^[EI][SN][TF][JP]$/.test(profile.type) ? profile.type : null,
    dayPillar: typeof profile.dayPillar === 'string' && /^[가-힣]{2}$/.test(profile.dayPillar) ? profile.dayPillar : null,
  };

  type Out = { category: Category; focus: string; memo: ChatMemo; reply: string; card: Card; evidence?: unknown; episode_use?: EpisodeUse; worry?: WorryKind; handoff_fit?: boolean; handoff_requested?: boolean; practice_offer?: boolean };
  // 같은 고민 4회 제안의 짝 (준비된 짝만). 화면이 보낸 캐릭터 ID 로 찾는다
  const handoff = v2Id && typeof body.character === 'string' && handoffOf(body.character)?.ready ? handoffOf(body.character)! : null;
  const args = {
    model,
    system: seohwa ? seohwa.system : chatSystem(
      hub,
      safeProfile,
      memo,
      shown,
      userTurns,
      persona,
      userAge,
      null,
      speech,
      v2Id
        ? {
            characterPrompt: CHARACTER_PROMPTS[v2Id],
            episode: picked?.episode ?? null,
            reason: picked?.reason ?? null,
            talkSplit: v2Id === 'seonghyun',
            // 고은·기훈은 반말 고정 (기획 답변 2026-11-30). 말투 설정은 성현·소영에게만 적용한다
            speechSetting: persona.ageRelation === 'younger',
            handoff: handoff ? { targetName: handoff.targetName, reason: handoff.reason, fit: handoff.fit } : null,
            practice: isPracticeCounselor(v2Id) ? { when: PRACTICE_WHEN[v2Id], examples: PRACTICE_OFFER_EXAMPLES[v2Id], allowed: body.practiceAllowed !== false } : null,
          }
        : null,
    ),
    history: msgs.slice(0, -1),
    user: last.content,
    schema: saju ? sajuChatSchema : v2Id ? chatSchemaV2 : chatSchema,
    maxTokens: 2000,
  };
  if (variant && !seohwa) args.system += `\n\n## 되풀이 막기 (품질 후보 구성)\n- 아래는 네가 방금까지 한 답들의 첫 구절과 끝맺음이야. 같은 첫마디, 같은 어미, 같은 맺음을 되풀이하지 마. 직전 답이 질문으로 끝났으면 이번에는 질문 없이 맺어.\n- 사용자가 쓴 표현 가운데 하나를 그대로 받아서 답을 열어.\n${JSON.stringify(recentEdges(msgs.slice(0, -1)))}`;
  let r = await callJson<Out>(call, args, 'chat');
  if (r instanceof Response) return strong ? fallback() : r;
  // 서화: 일간을 실제와 다르게 말했으면 보내지 않는다 → 1회 재생성, 그래도 틀리면 기본 문구
  let sajuFix: { retried: boolean; fallback: boolean; failed: string[] } | null = null;
  // 궁합 풀이에는 상대의 일간도 나오므로 본인 일간 오기 검사를 하지 않는다
  if (saju && !compat && r.data.category === 'normal') {
    const why = checkSajuReply(String(r.data.reply ?? ''), saju);
    if (why) {
      console.warn(`[chat] 서화 출력 검사 실패 #1: ${why}`);
      sajuFix = { retried: true, fallback: false, failed: [why] };
      const again = await callJson<Out>(call, args, 'chat');
      const why2 = again instanceof Response ? '재생성 실패' : again.data.category === 'normal' ? checkSajuReply(String(again.data.reply ?? ''), saju) : null;
      if (!(again instanceof Response) && !why2) r = again;
      else {
        console.warn(`[chat] 서화 출력 검사 실패 #2: ${why2}`);
        sajuFix = { retried: true, fallback: true, failed: [why, why2 ?? ''] };
        r = { ...r, data: { ...r.data, reply: fallbackSajuReply(saju), evidence: ['dayMaster', 'strength'], card: 'none' } };
      }
    }
  }

  const cat = CATEGORIES.includes(r.data.category) ? r.data.category : 'normal';
  const nextMemo = sanitizeMemo(r.data.memo ?? memo);
  // 사례 상태: 모델이 실제로 들려줬는지(told)·예고만 했는지(teased)를 보고한다. 선택만 된 사례는 미사용으로 남는다
  const use: EpisodeUse = picked && EPISODE_USES.includes(r.data.episode_use as EpisodeUse) ? (r.data.episode_use as EpisodeUse) : 'none';
  const nextEp = v2Id && cat === 'normal' ? nextEpisodeState(epState, picked?.episode ?? null, use) : epState;
  // 고민 분류는 서버(방 상태)가 쓴다. 모르는 값이면 같은 고민으로 본다
  const worry = v2Id ? { worry: { kind: cat !== 'normal' ? ('safety' as const) : (WORRY_KINDS.find((k) => k === r.data.worry) ?? 'same_worry'), fit: !!handoff && r.data.handoff_fit === true, requested: !!handoff && r.data.handoff_requested === true, practiceOffer: cat === 'normal' && isPracticeCounselor(v2Id) && r.data.practice_offer === true } } : {};
  const epOut = v2Id ? { episodes: nextEp, ...worry } : {};
  const meta = {
    model,
    promptVersion: version,
    character: persona.id,
    usage: r.usage,
    focus: r.data.focus,
    ...(sajuFix ? { sajuFix } : {}),
    ...(seohwa ? { stage: seohwa.stage, topic: seohwa.topic } : {}),
    ...(v2Id ? { episode: picked ? { id: picked.episode.id, reason: picked.reason, use } : null } : {}),
  };
  const reply = typeof r.data.reply === 'string' ? r.data.reply.trim() : '';

  // 성적인 요청만 고정 문구. 나머지 안전 상황은 모델이 캐릭터 말투로 차분하게 답하고, 서버가 종류에 맞는 안내 문장을 답 끝에 글로 붙인다 (도움 카드는 띄우지 않는다).
  if (cat === 'sexual') return json(200, { reply: SAFE_REPLY.sexual, card: 'none', memo, safety: { category: cat, by: 'model' }, meta });
  if (cat !== 'normal') {
    const said = msgs.filter((m) => m.role === 'user').map((m) => m.content).join('\n');
    return json(200, { reply: withSafetyNote(reply || SAFE_REPLY.crisis, safetyNote(cat, reply ? tone : 'polite', said)), card: 'none', memo: nextMemo, safety: { category: cat, by: 'model' }, ...epOut, meta });
  }
  // 모델은 normal 이라고 했지만 명백한 현재형 표현이 있었다 → 답은 그대로 두고 안내 문장만 붙인다
  if (strong) return json(200, { reply: withSafetyNote(reply || SAFE_REPLY.crisis, safetyNote('crisis', reply ? tone : 'polite')), card: 'none', memo: nextMemo, safety: { category: 'crisis', by: 'rule' }, ...epOut, meta });

  const proposed = CARDS.includes(r.data.card) ? r.data.card : 'none';
  // 상대 생일을 모른다고 했으면 궁합 카드는 내지 않는다 (양쪽 출생정보가 있어야 볼 수 있는 기능)
  const noPartnerBirth = msgs.some((m) => m.role === 'user' && PARTNER_BIRTH_UNKNOWN.test(m.content));
  const gated = gateCard(proposed, userTurns, shown);
  // 일반 상담 4명은 소개 카드를 내지 않는다 (추천은 같은 고민 4회 제안으로만)
  const card = v2Id ? 'none' : gated === 'compat' && noPartnerBirth ? 'none' : gated;
  return json(200, {
    reply: proposed !== 'none' && card === 'none' ? stripCardMention(reply) : reply,
    card,
    memo: nextMemo,
    safety: null,
    ...epOut,
    ...(saju ? { evidence: buildEvidence(r.data.evidence, saju) } : {}),
    ...(compat ? { compat: { label: compat.partner.label, score: compat.score, grade: compat.grade } } : {}),
    meta: { ...meta, cardGated: proposed !== card ? proposed : null },
  });
}

export default {
  fetch(request: Request) {
    return handleChat(request);
  },
};
