import { existsSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import examples from '../../../server/knowledge/arca/response_examples.json';
import system from '../../../server/knowledge/arca/system_prompt_legacy.json';
import { TAROT_MEANINGS } from '../../../server/arca/meanings';
import { ARCA_GREETING as SERVER_GREETING, ARCA_SYSTEM, arcaUserMessage, bubblesOf, cardsOf, checkReading, readingBubbles, revealLines } from '../../../server/arca/prompt';
import { LOGIN_LINES, TAROT_FOLLOW_FREE, TAROT_PRICE } from '../../data/pricing';
import { TAROT_DECK, TAROT_SPEC, cardImage, fitsExtend, positionsOf } from '../../data/tarot/cards';
import { ARCA_ASK, ARCA_GREETING, ARCA_GREETING_MEMBER } from '../../data/tarot/lines';

describe('아르카 덱과 상품 (노션 아르카 1.1·3절·7.8)', () => {
  it('78장: 메이저 22 + 완드·컵·소드·펜타클 14장씩, 이름이 겹치지 않고 이미지가 모두 있다', () => {
    expect(TAROT_DECK).toHaveLength(78);
    expect(new Set(TAROT_DECK).size).toBe(78);
    expect([TAROT_DECK[0], TAROT_DECK[21], TAROT_DECK[22], TAROT_DECK[35], TAROT_DECK[36], TAROT_DECK[49], TAROT_DECK[50], TAROT_DECK[63], TAROT_DECK[64], TAROT_DECK[77]]).toEqual(['바보', '세계', '완드 에이스', '완드 왕', '컵 에이스', '컵 왕', '소드 에이스', '소드 왕', '펜타클 에이스', '펜타클 왕']);
    for (let i = 0; i < 78; i++) expect(existsSync(`public${cardImage(i)}`)).toBe(true);
  });
  it('카드·방향별 기본 의미 156개가 모두 있고 한 문장이다', () => {
    expect(TAROT_MEANINGS).toHaveLength(78);
    for (const [up, rev] of TAROT_MEANINGS) for (const t of [up, rev]) expect(t).toMatch(/^[^.]{8,60}요\.$/);
    expect(new Set(TAROT_MEANINGS.flat()).size).toBe(156);
  });
  it('고르는 수량과 가격·길이가 노션과 같다', () => {
    expect(TAROT_SPEC).toMatchObject({ daily: { pick: 1, of: 5, replyMax: 320 }, question: { pick: 1, of: 5, replyMax: 320 }, three: { pick: 3, of: 5, replyMax: 600 }, five: { pick: 5, of: 7, replyMax: 900 }, extend: { cards: 3, pick: 2, of: 5 } });
    expect(TAROT_PRICE).toEqual({ daily: 0, question: 2, heart: 6, contact: 6, choice: 6, three: 6, five: 10, extend: 4 });
    expect(TAROT_FOLLOW_FREE).toBe(5);
    expect(LOGIN_LINES.tarot).toBe('질문을 보내려면 토스 로그인이 필요해요');
    // 자리 주제는 노션 유료 상품 BM 5절 표의 카드 구성이다
    expect(positionsOf('heart')).toEqual(['겉으로 보이는 태도', '상징적 해석', '내가 고려할 행동']);
    expect(positionsOf('contact')).toEqual(['현재 분위기', '연락에 영향을 주는 상황', '행동 조언']);
    expect(positionsOf('choice')).toEqual(['연락하는 선택', '기다리는 선택', '조언']);
    expect(positionsOf('five')).toEqual(['과거 관계', '내 마음', '상대 상황', '장애물', '다음 행동']);
    expect(positionsOf('extend')).toEqual(['지금 내 마음', '연락하는 선택', '기다리는 선택']);
    expect([fitsExtend('먼저 연락해도 될까요?'), fitsExtend('이 사람이 저를 좋아할까요?')]).toEqual([true, false]);
  });
});

describe('아르카 프롬프트 (노션 5.2 JSON 원문 + 7.6~7.8 확정 규칙)', () => {
  it('시스템 메시지는 노션 JSON 원문으로 시작하고, 화면의 고정 인사는 그 JSON 의 문장과 같다', () => {
    expect(ARCA_SYSTEM.startsWith(JSON.stringify(system))).toBe(true);
    expect([...ARCA_GREETING, ARCA_GREETING_MEMBER]).toEqual(SERVER_GREETING);
    expect(ARCA_ASK).toBe('요즘 마음에 하나 걸리는 인연이 있나요?');
    for (const rule of ['호칭은 당신', '행동 지시, 실천 과제, 연애 해결책을 제시하지 않는다', '궁합은 계산하거나 판단하지 않는다', 'request.zodiac 이 null 이면', '<user_input>']) expect(ARCA_SYSTEM).toContain(rule);
  });
  it('요청 메시지: 카드는 서버가 넣은 배열만, 사용자 글은 user_input 안에만 들어간다', () => {
    const cards = cardsOf([{ id: 2, reversed: true }, { id: 36, reversed: false }, { id: 77, reversed: false }], 'choice');
    expect(cards.map((c) => [c.name, c.orientation, c.position])).toEqual([['여사제', '역방향', '연락하는 선택'], ['컵 에이스', '정방향', '기다리는 선택'], ['펜타클 왕', '정방향', '조언']]);
    const msg = arcaUserMessage({ stage: 'reading', product: 'choice', cards, parts: ['헤어질까 고민하고 있어요', '3년 만났어요'] });
    const req = JSON.parse(msg.split('<request>\n')[1].split('\n</request>')[0]);
    expect(req).toMatchObject({ stage: 'reading', product: 'choice', reply_max: 600, zodiac: null });
    expect(req.cards.map((c: { order: number; name: string }) => `${c.order}:${c.name}`)).toEqual(['1:여사제', '2:컵 에이스', '3:펜타클 왕']);
    expect(msg.split('<user_input>\n')[1]).toContain('헤어질까 고민하고 있어요\n(보완 답변)\n3년 만났어요');
    expect(JSON.parse(arcaUserMessage({ stage: 'check', parts: ['x'] }).split('<request>\n')[1].split('\n</request>')[0])).toEqual({ stage: 'check', zodiac: null });
  });
  it('공개 대사: 한 장은 "○○ 역방향을 뽑으셨네요." 틀, 여러 장은 자리 이름을 붙여 한 장에 한 줄', () => {
    expect(revealLines(cardsOf([{ id: 2, reversed: true }], 'question'))[0]).toMatch(/^여사제 역방향을 뽑으셨네요\. .+요\.$/);
    const three = revealLines(cardsOf([{ id: 2, reversed: true }, { id: 36, reversed: false }, { id: 77, reversed: false }], 'choice'));
    expect(three).toHaveLength(3);
    expect(three[1]).toContain('‘기다리는 선택’ 자리에는 컵 에이스 정방향이 나왔네요.');
  });
  it('해석 검사: 카드명·방향·순서가 서버 값과 같아야 하고, 다른 카드 해석·단정 표현·지침 노출을 막는다', () => {
    const cards = cardsOf([{ id: 2, reversed: true }], 'question');
    const ok = { status: 'reading' as const, cards: [{ name: '여사제', orientation: '역방향' }], reply: '' };
    const reply = '붙잡는 마음과 놓고 싶은 마음이 함께 있는 것 같아요.\n인연의 흐름에서는 생각과 직감의 기운이 엇갈리는 것으로 읽을 수 있어요.';
    expect(checkReading(ok, cards, reply)).toBeNull();
    expect(checkReading({ ...ok, cards: [{ name: '연인', orientation: '역방향' }] }, cards, reply)).toMatch(/card 불일치/);
    expect(checkReading({ ...ok, cards: [{ name: '여사제', orientation: '정방향' }] }, cards, reply)).toMatch(/orientation 불일치/);
    expect(checkReading({ ...ok, cards: [] }, cards, reply)).toMatch(/카드 수 불일치/);
    expect(checkReading(ok, cards, '컵 3 카드가 함께 보여요.\n둘째.')).toMatch(/다른 카드 해석\(컵 3\)/);
    expect(checkReading(ok, cards, '힘을 내도 괜찮은 때로 읽혀요.\n둘째.')).toBeNull();
    expect(checkReading(ok, cards, '반드시 다시 만나게 돼요.\n둘째.')).toBe('단정 표현');
    expect(checkReading(ok, cards, 'reply_max 는 320 이에요.\n둘째.')).toBe('지침 문구 노출');
    expect(checkReading(ok, cards, '  ')).toBe('빈 응답');
    expect(checkReading(ok, cards, '말풍선이 하나뿐이에요.')).toBe('말풍선 수 불일치');
    // 카드마다 하나 + 마지막 하나로 조립한다. 값 안의 줄바꿈과 마크다운 기호는 지운다
    expect(readingBubbles({ status: 'reading', cards: [{ name: '여사제', orientation: '역방향', reading: '첫째\n**이어서**' }], closing: '마무리', reply: '' }, 320)).toEqual(['첫째 이어서', '마무리']);
    for (const rule of ['별자리 정보가 없다는 말도 하지 않는다', '다시 옮겨 적지 않는다', '질문을 받지 않는 상품이다']) expect(ARCA_SYSTEM).toContain(rule);
  });
  it('말풍선은 줄바꿈으로 나누고, 노션의 상태별 응답 예시는 형식에 맞는다', () => {
    expect(bubblesOf('하나예요.\n\n둘이에요. **셋**', 320)).toEqual(['하나예요.', '둘이에요. 셋']);
    expect(examples.map((e) => e.status)).toEqual(['reading', 'need_question', 'out_of_scope', 'safety']);
    expect(bubblesOf(examples[0].reply, 320)).toHaveLength(2);
    for (const e of examples.slice(1)) expect([e.card, e.orientation, bubblesOf(e.reply, 320).length]).toEqual(['', '', 1]);
  });
});
