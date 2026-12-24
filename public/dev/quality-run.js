/**
 * 품질 비교 도구 (시험 서버 전용).
 * 브라우저 콘솔에서:  const q = await import('/dev/quality-run.js'); const out = await q.run();  q.toMarkdown(out)
 * 같은 시험 대화를 지금 구성(current)과 후보 구성(next)으로 각각 돌려 답을 나란히 모은다.
 * 저장·차감을 하지 않는 경로만 쓴다: /api/chat (대화를 저장하지 않는 핸들러), /v1/dev/arca-reading (시험 서버 전용).
 * 시험용 로그인이 꺼진 서버에서는 후보 구성이 무시돼 두 답이 같은 구성으로 나온다.
 */
const headers = () => {
  const h = { 'content-type': 'application/json', 'x-access-code': localStorage.getItem('modu-yeonae.accessCode') ?? '' };
  const t = localStorage.getItem('yeonae.actor.v1');
  if (t) h.authorization = `Bearer ${t}`;
  return h;
};
const post = async (path, body) => {
  for (let attempt = 0; ; attempt++) {
    const r = await fetch(path, { method: 'POST', headers: headers(), body: JSON.stringify(body) });
    const j = await r.json().catch(() => ({}));
    if (r.ok) return j;
    // 요청 제한(분당 횟수)에 걸리면 잠깐 쉬었다 한 번 더
    if (r.status === 429 && attempt < 2) {
      await new Promise((ok) => setTimeout(ok, 20000));
      continue;
    }
    return { error: j.error ?? `HTTP ${r.status}` };
  }
};
const EMPTY = { situation: '모름', concern: '', partner: '', facts: [], pref: '' };

/** 대화형: 사용자 말을 차례로 보내고, 받은 답을 다음 요청의 기록에 넣는다 */
async function talk(base, userLines, variant) {
  const messages = [];
  let memo = EMPTY;
  const replies = [];
  for (const line of userLines) {
    messages.push({ role: 'user', content: line });
    const j = await post('/api/chat', { ...base, messages, memo, ...(variant === 'next' ? { variant } : {}) });
    const reply = j.error ? `(오류) ${j.error}` : String(j.reply ?? '');
    replies.push(reply);
    messages.push({ role: 'assistant', content: reply });
    if (j.memo) memo = j.memo;
  }
  return replies;
}

export async function run(opts = {}) {
  const cases = await (await fetch('/dev/quality-cases.json')).json();
  const only = opts.only ?? null; // 예: ['s1','a4']
  const variants = opts.variants ?? ['current', 'next'];
  const want = (id) => !only || only.includes(id);
  const out = [];
  for (const variant of variants) {
    for (const c of cases.seohwa.filter((x) => want(x.id))) out.push({ kind: 'seohwa', id: c.id, title: c.title, variant, user: c.messages, replies: await talk({ character: 'seohwa', birth: cases.births[c.birth] }, c.messages, variant) });
    for (const c of cases.chat.filter((x) => want(x.id))) out.push({ kind: 'chat', id: c.id, title: c.title, variant, user: c.messages, replies: await talk({ character: c.character }, c.messages, variant) });
    for (const c of cases.arca.filter((x) => want(x.id))) {
      const j = await post('/v1/dev/arca-reading', { product: c.product, cards: c.cards, parts: c.parts, ...(c.zodiac ? { zodiac: c.zodiac } : {}), ...(variant === 'next' ? { variant } : {}) });
      out.push({ kind: 'arca', id: c.id, title: c.title, variant, user: c.parts, cards: j.cards ?? [], replies: j.error ? [`(오류) ${j.error}`] : (j.bubbles ?? []), check: j.check ?? null });
    }
  }
  return out;
}

/** 기획 검토용 표: 시험 대화마다 지금 답과 후보 답을 나란히 */
export function toMarkdown(out) {
  const ids = [...new Set(out.map((o) => o.id))];
  const lines = [];
  for (const id of ids) {
    const cur = out.find((o) => o.id === id && o.variant === 'current');
    const nxt = out.find((o) => o.id === id && o.variant === 'next');
    const any = cur ?? nxt;
    lines.push(`### ${id} · ${any.title}`);
    if (any.cards?.length) lines.push(`카드: ${any.cards.map((k) => `${k.position ? `[${k.position}] ` : ''}${k.name} ${k.orientation}`).join(' / ')}`);
    const turns = Math.max(any.user.length, 1);
    for (let i = 0; i < turns; i++) {
      if (any.user[i]) lines.push(`- 사용자: ${any.user[i]}`);
      const pick = (o) => (o ? (any.kind === 'arca' ? o.replies.join(' ⏎ ') : (o.replies[i] ?? '')) : '(없음)');
      lines.push(`  - 지금: ${pick(cur)}`);
      lines.push(`  - 후보: ${pick(nxt)}`);
      if (any.kind === 'arca') break;
    }
    lines.push('');
  }
  return lines.join('\n');
}
