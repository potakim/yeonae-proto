import { describe, expect, it } from 'vitest';
import { createApp, allowedOrigins, ROUTES } from '../../../server/app';
import { callJson, friendlyError, modelFor, providerOf, resolveCaller, type CallArgs } from '../../../server/llm';
import { buildClovaBody, ClovaError, clovaCaller, toClovaSchema } from '../../../server/providers/clova';
import { chatSchemaV2 } from '../ai/chat';

const args: CallArgs = {
  model: 'HCX-007',
  system: '시스템 지침',
  history: [
    { role: 'user', content: '안녕' },
    { role: 'assistant', content: '{"reply":"안녕"}' },
  ],
  user: '요즘 연락이 줄었어',
  schema: { type: 'object', properties: { reply: { type: 'string', maxLength: 10 } }, required: ['reply'], additionalProperties: false },
  maxTokens: 900,
};

describe('HyperCLOVA X 연결부', () => {
  it('요청 본문: system 1개 + 이전 대화 + 이번 말, 구조 출력, 추론 끔', () => {
    const body = buildClovaBody(args);
    expect(body.messages.map((m) => m.role)).toEqual(['system', 'user', 'assistant', 'user']);
    expect(body.thinking).toEqual({ effort: 'none' });
    expect(body.responseFormat.type).toBe('json');
    expect(body.maxCompletionTokens).toBe(900);
  });

  it('지원하지 않는 스키마 키워드를 걸러내고 필드 이름은 건드리지 않는다', () => {
    const cleaned = toClovaSchema({
      type: 'object',
      additionalProperties: false,
      properties: { pattern: { type: 'string', pattern: '^a', description: '설명' }, list: { type: 'array', items: { type: 'object', additionalProperties: false, properties: {} } } },
      required: ['pattern'],
    }) as { properties: Record<string, Record<string, unknown>>; additionalProperties?: unknown; required: string[] };
    expect(cleaned.additionalProperties).toBeUndefined();
    expect(Object.keys(cleaned.properties)).toEqual(['pattern', 'list']);
    expect(cleaned.properties.pattern).toEqual({ type: 'string', description: '설명' });
    expect((cleaned.properties.list.items as Record<string, unknown>).additionalProperties).toBeUndefined();
    expect(cleaned.required).toEqual(['pattern']);
  });

  it('실제 채팅 스키마에 걸러낸 뒤 남는 금지 키워드가 없다', () => {
    const text = JSON.stringify(toClovaSchema(chatSchemaV2));
    expect(text).not.toContain('additionalProperties');
    expect(text).not.toContain('"pattern"');
    expect(text).toContain('episode_use');
  });

  it('응답을 CallResult 로 바꾸고, 인증 헤더·주소·모델을 맞게 보낸다', async () => {
    let seen: { url: string; init: RequestInit } | null = null;
    const call = clovaCaller('test-key', {
      requestId: () => 'req-1',
      fetchImpl: (async (url: string | URL | Request, init?: RequestInit) => {
        seen = { url: String(url), init: init! };
        return new Response(
          JSON.stringify({ status: { code: '20000', message: 'OK' }, result: { message: { role: 'assistant', content: '{"reply":"응"}' }, finishReason: 'stop', usage: { promptTokens: 39, completionTokens: 31 } } }),
          { status: 200 },
        );
      }) as typeof fetch,
    });
    // Claude 모델 이름이 넘어와도 구조 출력이 되는 HCX-007 로 보낸다
    const result = await call({ ...args, model: 'claude-haiku-5-5' });
    expect(result).toEqual({ text: '{"reply":"응"}', usage: { input: 39, output: 31 }, stop: 'end_turn' });
    expect(seen!.url).toBe('https://clovastudio.stream.ntruss.com/v3/chat-completions/HCX-007');
    const headers = seen!.init.headers as Record<string, string>;
    expect(headers.authorization).toBe('Bearer test-key');
    expect(headers['x-ncp-clovastudio-request-id']).toBe('req-1');
  });

  it('길이 초과(length)는 max_tokens 로 바뀌어 callJson 이 한 번 더 시도한다', async () => {
    let n = 0;
    const call = clovaCaller('k', {
      fetchImpl: (async () => {
        n += 1;
        const cut = n === 1;
        return new Response(JSON.stringify({ status: { code: '20000' }, result: { message: { content: cut ? '{"reply":' : '{"reply":"끝"}' }, finishReason: cut ? 'length' : 'stop', usage: {} } }), { status: 200 });
      }) as typeof fetch,
    });
    const r = await callJson<{ reply: string }>(call, args, 'test');
    expect(r instanceof Response).toBe(false);
    expect((r as { data: { reply: string } }).data.reply).toBe('끝');
    expect(n).toBe(2);
  });

  it('오류 응답은 상태 코드만 담은 ClovaError 가 되고 사용자 문구로 바뀐다', async () => {
    const call = clovaCaller('bad', { fetchImpl: (async () => new Response(JSON.stringify({ status: { code: '40100', message: 'Unauthorized' } }), { status: 401 })) as typeof fetch });
    const error = await call(args).catch((e) => e);
    expect(error).toBeInstanceOf(ClovaError);
    expect(friendlyError(error, 'HCX-007')).toContain('CLOVA_STUDIO_API_KEY');
  });

  it('이미지가 든 요청은 받지 않는다', () => {
    expect(() => buildClovaBody({ ...args, user: [{ type: 'text', text: '캡처' }] })).toThrow(ClovaError);
  });
});

describe('모델 사업자 선택', () => {
  it('기본은 Claude, LLM_PROVIDER=clova 면 HyperCLOVA X', () => {
    expect(providerOf({})).toBe('anthropic');
    expect(providerOf({ LLM_PROVIDER: ' CLOVA ' })).toBe('clova');
    expect(modelFor({}, 'light')).toBe('claude-haiku-5-5');
    expect(modelFor({ LLM_PROVIDER: 'clova' }, 'light')).toBe('HCX-007');
    expect(modelFor({ LLM_PROVIDER: 'clova' }, 'report')).toBe('HCX-007');
  });

  it('키가 없으면 어떤 키가 필요한지 알려 준다', async () => {
    const clova = resolveCaller({ LLM_PROVIDER: 'clova' });
    expect(clova instanceof Response).toBe(true);
    expect(await (clova as Response).text()).toContain('CLOVA_STUDIO_API_KEY');
    const claude = resolveCaller({});
    expect(await (claude as Response).text()).toContain('ANTHROPIC_API_KEY');
  });
});

describe('API 서버', () => {
  const app = createApp({ env: { ALLOWED_ORIGINS: 'https://ok.example, https://also.example' } });

  it('상태 확인 주소가 응답하고 요청 ID 를 돌려준다', async () => {
    const res = await app.request('/healthz');
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true, provider: 'anthropic', storage: false, accessCode: false, devLogin: false });
    expect(res.headers.get('x-request-id')).toBeTruthy();
  });

  it('/api 주소 일곱 개가 모두 연결돼 있다', () => {
    expect(Object.keys(ROUTES).sort()).toEqual(['chat', 'compat', 'fortune', 'kakao', 'personality', 'talisman']);
  });

  it('GET 은 핸들러가 405 로 답하고, 없는 주소는 404', async () => {
    expect((await app.request('/api/chat')).status).toBe(405);
    expect((await app.request('/api/none', { method: 'POST', body: '{}' })).status).toBe(404);
    expect((await app.request('/nope')).status).toBe(404);
  });

  it('허용한 출처에만 CORS 헤더를 준다', async () => {
    expect(allowedOrigins({ ALLOWED_ORIGINS: ' a , ,b ' })).toEqual(['a', 'b']);
    const ok = await app.request('/api/chat', { method: 'OPTIONS', headers: { origin: 'https://ok.example', 'access-control-request-method': 'POST' } });
    expect(ok.headers.get('access-control-allow-origin')).toBe('https://ok.example');
    const no = await app.request('/api/chat', { method: 'OPTIONS', headers: { origin: 'https://evil.example', 'access-control-request-method': 'POST' } });
    expect(no.headers.get('access-control-allow-origin')).toBeNull();
  });

  it('핸들러까지 이어진다 (접근 코드 검사 포함). 예전 타로 주소는 닫혀 있다', async () => {
    const guarded = createApp({ env: { INTERPRET_ACCESS_CODE: 'secret' } });
    const res = await guarded.request('/api/talisman', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' });
    expect(res.status).toBe(401);
    expect((await guarded.request('/api/tarot', { method: 'POST', headers: { 'content-type': 'application/json', 'x-access-code': 'secret' }, body: '{}' })).status).toBe(404);
  });

  it('요청 기록에는 주소·상태·시간만 담긴다', async () => {
    const seen: Record<string, unknown>[] = [];
    const logged = createApp({ env: {}, onRequest: (e) => seen.push(e) });
    await logged.request('/api/chat', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ messages: [{ role: 'user', content: '비밀 이야기' }] }) });
    expect(seen).toHaveLength(1);
    expect(Object.keys(seen[0]).sort()).toEqual(['id', 'method', 'ms', 'path', 'status']);
    expect(JSON.stringify(seen[0])).not.toContain('비밀');
  });
});
