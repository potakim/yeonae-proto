import { describe, expect, it } from 'vitest';
import { handleTalisman } from '../../../api/talisman';
import { TALISMANS, TALISMAN_GENERAL, TALISMAN_GROUPS, TALISMAN_OFFER_EXAMPLES, talismanOf } from '../../data/seohwa/talismans';

const post = (body: unknown, reply: Record<string, unknown> | null, seen: string[] = []) =>
  handleTalisman(new Request('http://x/api/talisman', { method: 'POST', headers: { 'content-type': 'application/json', 'x-forwarded-for': `10.9.${Math.floor(Math.random() * 250)}.${Math.floor(Math.random() * 250)}` }, body: JSON.stringify(body) }), {
    env: {},
    callModel: async (args) => {
      seen.push(String(args.system));
      if (!reply) throw new Error('모델을 부르면 안 된다');
      return { text: JSON.stringify({ category: 'normal', relationship_stage: 'DATING', concern_summary: '', desired_outcome: '', recommended_talisman_id: 'none', alternative_talisman_ids: [], needs_clarification: false, reason: '', recommendation_message: '', ...reply }), stop: 'end_turn', usage: { input: 1, output: 1 } };
    },
  }).then(async (r) => ({ status: r.status, body: (await r.json()) as Record<string, any> }));
const talk = [{ role: 'user', content: '남자친구랑 사소한 일로 자꾸 다퉈. 덜 싸우고 싶어.' }, { role: 'assistant', content: '그렇구나.' }];

describe('서화 부적 (노션 서화 1.7)', () => {
  it('카탈로그: 40종, 네 자리 ID, 묶음 표는 40종을 한 번씩 담는다', () => {
    expect(TALISMANS.length).toBe(40);
    expect(TALISMANS.map((t) => t.id)).toEqual(Array.from({ length: 40 }, (_, i) => String(i + 1).padStart(4, '0')));
    expect(talismanOf('0001')).toMatchObject({ name: '화합부', hanja: '和合符', wish: '서로의 말을 끝까지 듣고 싶어요' });
    expect(talismanOf('0040')?.name).toBe('신연부');
    expect(talismanOf('1')).toBeUndefined(); // 숫자형·이전 ID 는 새 추천에 쓰지 않는다
    const grouped = TALISMAN_GROUPS.flatMap((g) => g.items.map(([id]) => id)).sort();
    expect(grouped).toEqual(TALISMANS.map((t) => t.id));
    expect(TALISMAN_GENERAL.map((g) => g.label)).toEqual(['마음 전하기', '편하게 대화하기', '내 마음 다잡기']);
  });

  it('고민이 분명하면 추천 1개와 대사를 돌려준다. 시스템 메시지는 노션 원문 + talisman_suggest 요청이고 생년월일은 가지 않는다', async () => {
    const seen: string[] = [];
    const r = await post({ partnerLabel: '지훈', messages: talk }, { concern_summary: '사소한 일로 자주 다툼', recommended_talisman_id: '0001', alternative_talisman_ids: ['0001', '0022', '9999', '0007', '0003'], recommendation_message: '자꾸 다투는 게 마음에 걸린다고 했지. 화합부에 담아볼까?' }, seen);
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({ safe: true, recommendedId: '0001', alternativeIds: ['0022', '0007'], needsClarification: false, concernSummary: '사소한 일로 자주 다툼' });
    expect(seen[0].startsWith('{"name":"서화"')).toBe(true);
    expect(seen[0]).toContain('"stage":"talisman_suggest"');
    expect(seen[0]).toContain('"partner_label":"지훈"');
    expect(seen[0]).not.toContain('saju_context');
    expect(seen[0]).toContain(TALISMAN_OFFER_EXAMPLES['0001']);
    expect(Object.keys(TALISMAN_OFFER_EXAMPLES).length).toBe(15);
  });

  it('추천 ID 가 없거나 모르는 ID 면 용도 확인으로 돌린다 (대안도 비운다)', async () => {
    const r = await post({ messages: talk }, { recommended_talisman_id: 'T001', alternative_talisman_ids: ['0002'], recommendation_message: '다시 이야기해보고 싶은 쪽이야, 아니면 마음을 정리하고 싶은 쪽이야?' });
    expect(r.body).toMatchObject({ safe: true, recommendedId: null, alternativeIds: [], needsClarification: true });
  });

  it('고민 없이 궁합만 봤으면 모델이 쓴 질문을 버리고 화면의 고정 문구를 쓰게 한다. 고민은 있는데 목표가 모호하면 확인 질문을 남긴다', async () => {
    const none = await post({ messages: [{ role: 'user', content: '궁합 봐줘' }] }, { recommendation_message: '제일 답답한 게 뭔지 말해보거라.' });
    expect(none.body).toMatchObject({ recommendedId: null, needsClarification: true, concernSummary: '', message: '' });
    const vague = await post({ messages: talk }, { concern_summary: '헤어진 사람이 자꾸 생각남', recommendation_message: '다시 이야기해보고 싶은 쪽이야, 아니면 마음을 정리하고 싶은 쪽이야?' });
    expect(vague.body.message).toBe('다시 이야기해보고 싶은 쪽이야, 아니면 마음을 정리하고 싶은 쪽이야?');
  });

  it('모델 출력 형식: 추천 ID 는 문자열 enum 하나다 (null 이 섞인 enum 은 모델 API 가 거절한다)', async () => {
    let schema: any = null;
    await handleTalisman(new Request('http://x/api/talisman', { method: 'POST', headers: { 'content-type': 'application/json', 'x-forwarded-for': '10.8.1.1' }, body: JSON.stringify({ messages: talk }) }), {
      env: {},
      callModel: async (args) => {
        schema = args.schema;
        return { text: '{}', stop: 'end_turn', usage: { input: 1, output: 1 } };
      },
    });
    const rec = schema.properties.recommended_talisman_id;
    expect(rec.type).toBe('string');
    expect(rec.enum).toContain('none');
    expect(rec.enum).not.toContain(null);
    expect(rec.enum.length).toBe(41);
  });

  it('위험 신호가 있으면 추천하지 않는다: 모델이 normal 이 아니라고 하면 중단, 명백한 위기 표현은 모델도 부르지 않는다', async () => {
    const a = await post({ messages: talk }, { category: 'violence_victim', recommended_talisman_id: '0001', recommendation_message: '화합부를 써줄까?' });
    expect(a.body).toMatchObject({ safe: false, recommendedId: null, message: '' });
    const b = await post({ messages: [{ role: 'user', content: '나 죽고 싶어' }] }, null);
    expect(b.body.safe).toBe(false);
  });
});
