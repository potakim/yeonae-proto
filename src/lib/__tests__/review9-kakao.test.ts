import { describe, expect, it } from 'vitest';
import { computeChatStats, formatGap, interestScore, timeline, type ChatMessage } from '../kakao/stats';
import { analysisSchema, analysisSystem, excerptLine, fillGaps, keepApologies } from '../ai/kakao';
import { parseKakaoExport, toChatMessages, filterByPeriod } from '../kakao/parse';
import { handleKakao } from '../../../api/kakao';

const M = (speaker: ChatMessage['speaker'], text: string, time: string | null = null): ChatMessage => ({ speaker, text, time });
const req = (body: unknown) => new Request('http://x/api/kakao', { method: 'POST', body: JSON.stringify(body), headers: { 'x-forwarded-for': `10.7.${Math.floor(Math.random() * 250)}.${Math.floor(Math.random() * 250)}` } });
const env = { ANTHROPIC_API_KEY: 'k' };
const reading = (extra: object = {}) => ({
  headline: '판단하기 일러요',
  interestComment: '답장은 빨랐어요.',
  stage: '판단 어려움',
  signals: ['답장이 빠름'],
  worry: '없음',
  advice: '천천히',
  replySuggestions: [
    { tone: '담백하게', text: '이미 출발했는데 취소해서 미안해.' },
    { tone: '다정하게', text: '헛걸음하게 해서 정말 미안해. 많이 기다렸지?' },
    { tone: '다시 약속 잡기', text: '미안해. 괜찮다면 다른 날 다시 볼 수 있을까?' },
  ],
  apologyDue: false,
  safetyConcern: false,
  closing: '응원해요',
  ...extra,
});
const run = async (messages: ChatMessage[], out: object) => {
  let user = '';
  const res = await handleKakao(req({ messages, partnerName: '지훈' }), { env, callModel: async (a) => ((user = String(a.user)), { text: JSON.stringify(out), usage: { input: 1, output: 1 }, stop: 'end_turn' }) });
  return { status: res.status, json: (await res.json()) as { stats: { total: number; me: { messages: number }; them: { messages: number } }; meta: { extractedMessages: number }; reading: ReturnType<typeof reading>; interest: { confidence: string; score: number } }, user };
};

describe('9차 05 — 입력·통계·결과의 메시지 수가 같다', () => {
  const day1 = [M('system', '11월 1일'), M('them', '오늘 볼까?', '16:50'), M('me', '좋아', '16:52'), M('them', '미안 좀 늦어', '16:55'), M('me', '괜찮아', '17:00')];
  const day2 = [...day1, M('system', '11월 2일'), M('them', '어제 미안했어', '09:00'), M('me', '아니야', '09:05')];
  it('날짜 줄이 섞인 하루 4건(2+2)', async () => {
    const r = await run(day1, reading());
    expect(r.json.stats.total).toBe(4);
    expect([r.json.stats.me.messages, r.json.stats.them.messages]).toEqual([2, 2]);
    expect(r.json.meta.extractedMessages).toBe(4);
  });
  it('이틀 6건(3+3)', async () => {
    const r = await run(day2, reading());
    expect(r.json.meta.extractedMessages).toBe(6);
    expect(r.json.stats.me.messages + r.json.stats.them.messages).toBe(6);
  });
  it('내보내기 텍스트를 화면과 같은 길로 읽어도 입력 건수와 결과 건수가 같다', async () => {
    const text = ['2026년 11월 1일 오후 4:50, 지훈 : 오늘 볼까?', '2026년 11월 1일 오후 4:52, 나 : 좋아', '2026년 11월 1일 오후 4:55, 지훈 : 미안 좀 늦어', '2026년 11월 1일 오후 5:00, 나 : 괜찮아'].join('\n');
    const p = parseKakaoExport(text);
    const filtered = filterByPeriod(p.messages, 'all');
    const inputCount = filtered.filter((m) => !m.system).length;
    const r = await run(toChatMessages(filtered, '나'), reading());
    expect(inputCount).toBe(4);
    expect(r.json.meta.extractedMessages).toBe(inputCount);
  });
});

describe('9차 06 — 두 메시지 사이의 시간은 코드가 계산한다', () => {
  const msgs = [M('system', '11월 1일'), M('them', '약속 한 시간만 미룰 수 있을까', '16:55'), M('me', '이미 나왔는데', '17:00'), M('them', '정말 미안해', '17:01')];
  it('변경 요청 → 사과는 6분, 직전 답장 → 사과는 1분', () => {
    const at = timeline(msgs);
    expect(at[3]! - at[1]!).toBe(6);
    expect(at[3]! - at[2]!).toBe(1);
  });
  it('자정을 넘겨도 음수가 되지 않는다: 23:59 → 다음 날 00:01 은 2분', () => {
    const plain = timeline([M('me', 'a', '23:59'), M('them', 'b', '00:01')]);
    expect(plain[1]! - plain[0]!).toBe(2);
    const dated = timeline([M('system', '11월 1일'), M('me', 'a', '23:59'), M('system', '11월 2일'), M('them', 'b', '00:01')]);
    expect(dated[3]! - dated[1]!).toBe(2);
    const twoDays = timeline([M('system', '2026년 11월 1일 일요일'), M('me', 'a', '10:00'), M('system', '2026년 11월 3일 화요일'), M('them', 'b', '15:00')]);
    expect(twoDays[3]! - twoDays[1]!).toBe(2 * 1440 + 300);
  });
  it('표기: 6분 / 1시간 20분 / 2일 5시간 / 1분 이내', () => {
    expect([formatGap(6), formatGap(80), formatGap(2 * 1440 + 300), formatGap(0), formatGap(60)]).toEqual(['6분', '1시간 20분', '2일 5시간', '1분 이내', '1시간']);
  });
  it('모델이 번호로 가리킨 자리에 실제 시간이 들어간다', async () => {
    const r = await run(msgs, reading({ interestComment: '약속을 바꾸자고 한 지 {{gap:1-3}} 뒤에 사과했어요.', worry: '직전 답장 뒤로는 {{gap:2-3}}이었어요.', signals: ['{{gap:9-3}} 만에 답', '{{이상한 표기}}'] }));
    expect(r.json.reading.interestComment).toBe('약속을 바꾸자고 한 지 6분 뒤에 사과했어요.');
    expect(r.json.reading.worry).toBe('직전 답장 뒤로는 1분이었어요.');
    expect(r.json.reading.signals).toEqual(['얼마 만에 답', '얼마']); // 번호가 틀리면 숫자를 지어내지 않는다
    expect(r.user).toContain('#1 [상대] 16:55: 약속 한 시간만 미룰 수 있을까');
    expect(r.user).toContain('#3 [상대] 17:01: 정말 미안해');
    expect(r.user).not.toContain('11월 1일'); // 날짜 줄은 발췌에 넣지 않는다
  });
  it('프롬프트가 숫자를 직접 쓰지 말라고 안내한다', () => {
    expect(analysisSystem()).toContain('{{gap:시작번호-끝번호}}');
    expect(excerptLine(2, M('me', '응', '09:00'))).toBe('#2 나 09:00: 응');
    expect(fillGaps('그대로', () => 0, formatGap)).toBe('그대로');
  });
});

describe('9차 07 — 대화가 짧으면 신뢰도 낮음', () => {
  it('4건짜리 대화는 낮음이고, 프롬프트는 점수 숫자를 말하지 않게 한다', () => {
    const s = computeChatStats([M('them', '이번 주는 어려워요', '10:00'), M('me', '그럼 다음에 봐요', '10:01'), M('them', '네 ㅎㅎ', '10:02'), M('me', '좋은 하루 보내요', '10:03')]);
    expect(interestScore(s).confidence).toBe('낮음');
    expect(analysisSystem()).toMatch(/낮음.*점수 숫자를 말하지/);
  });
});

describe('9차 20 — 사과가 필요한 상황의 답장', () => {
  it('사과가 빠진 답장은 내보내지 않는다', () => {
    const list = [{ tone: '담백하게', text: '이미 출발했는데 취소해서 미안해.' }, { tone: '유쾌하게', text: '야근 끝나면 나 좀 칭찬해 줘 ㅎㅎ' }, { tone: '다시 약속 잡기', text: '헛걸음하게 해서 죄송해요. 괜찮다면 다른 날 볼 수 있을까요?' }];
    expect(keepApologies(list, true).map((r) => r.tone)).toEqual(['담백하게', '다시 약속 잡기']);
    expect(keepApologies(list, false)).toHaveLength(3);
    expect(keepApologies([{ tone: '유쾌하게', text: 'ㅎㅎ' }], true)).toHaveLength(1); // 모두 빠졌으면 그대로
  });
  it("스키마에 '다시 약속 잡기'와 apologyDue 가 있고, 서버가 걸러서 돌려준다", async () => {
    expect(analysisSchema.properties.replySuggestions.items.properties.tone.enum).toContain('다시 약속 잡기');
    expect(analysisSchema.required).toContain('apologyDue');
    const msgs = [M('them', '나 이미 출발했어', '18:00'), M('me', '미안 야근이라 못 갈 것 같아', '18:05'), M('them', '아 그래..', '18:06')];
    const r = await run(msgs, reading({ apologyDue: true, replySuggestions: [{ tone: '담백하게', text: '이미 출발했는데 취소해서 미안해.' }, { tone: '유쾌하게', text: '야근 끝나면 나 좀 칭찬해 줘 ㅎㅎ' }] }));
    expect(r.json.reading.replySuggestions.map((x) => x.tone)).toEqual(['담백하게']);
  });
});
