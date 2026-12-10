/**
 * HyperCLOVA X (CLOVA Studio Chat Completions v3) 연결부.
 * server/llm.ts 의 CallModel 과 같은 모양이라 LLM_PROVIDER=clova 로 바꿔 끼울 수 있다.
 *
 * CLOVA Studio 문서 기준 제약 (2026-12 확인)
 *  - JSON 구조 출력(responseFormat)은 HCX-007 에서만 되고, 추론(thinking)과 함께 쓸 수 없다 → thinking.effort = 'none'
 *  - 이미지 입력은 HCX-005 에서만 되고 그 모델은 구조 출력이 안 된다 → 이 연결부는 이미지 요청을 받지 않는다
 *  - JSON Schema 는 일부만 지원한다 (pattern 미지원, additionalProperties 는 문서에 없음) → 보내기 전에 걸러낸다
 */
import type { CallArgs, CallModel, CallResult } from '../llm.js';

export const CLOVA_BASE_URL = 'https://clovastudio.stream.ntruss.com';
/** 구조 출력이 되는 유일한 모델 */
export const CLOVA_STRUCTURED_MODEL = 'HCX-007';
/** 문서상 maxCompletionTokens 상한 */
const MAX_COMPLETION_TOKENS = 32768;

export class ClovaError extends Error {
  status: number;
  code: string | null;
  constructor(message: string, status: number, code: string | null = null) {
    super(message);
    this.name = 'ClovaError';
    this.status = status;
    this.code = code;
  }
}

/** CLOVA 가 받는 키워드만 남긴다. description 은 모델이 필드 뜻을 읽는 데 쓰므로 둔다 */
const DROPPED_KEYWORDS = new Set(['additionalProperties', 'pattern', 'minLength', 'maxLength', '$schema', 'title', 'default', 'examples']);

export function toClovaSchema(schema: unknown): unknown {
  if (Array.isArray(schema)) return schema.map(toClovaSchema);
  if (!schema || typeof schema !== 'object') return schema;
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(schema as Record<string, unknown>)) {
    if (DROPPED_KEYWORDS.has(key)) continue;
    if (key === 'properties' && value && typeof value === 'object') {
      // properties 의 키는 필드 이름이므로 거르지 않는다
      out[key] = Object.fromEntries(Object.entries(value as Record<string, unknown>).map(([name, sub]) => [name, toClovaSchema(sub)]));
    } else if (key === 'enum' || key === 'required') {
      out[key] = value;
    } else {
      out[key] = toClovaSchema(value);
    }
  }
  return out;
}

export interface ClovaOptions {
  baseUrl?: string;
  /** 테스트에서 주입 */
  fetchImpl?: typeof fetch;
  /** 요청 ID 생성 (테스트에서 고정) */
  requestId?: () => string;
  temperature?: number;
}

interface ClovaResponse {
  status?: { code?: string; message?: string };
  result?: {
    message?: { role?: string; content?: string };
    finishReason?: string | null;
    usage?: { promptTokens?: number; completionTokens?: number };
  };
}

/** CLOVA finishReason → 이 코드가 쓰는 stop 값 (callJson 이 'max_tokens' 를 보고 재시도한다) */
const stopOf = (reason: string | null | undefined): string | null => (reason === 'length' ? 'max_tokens' : reason === 'stop' ? 'end_turn' : (reason ?? null));

export function buildClovaBody(args: CallArgs, options: ClovaOptions = {}) {
  if (typeof args.user !== 'string') {
    throw new ClovaError('이미지가 들어간 요청은 HyperCLOVA X 연결부에서 아직 지원하지 않아요.', 400, 'IMAGE_UNSUPPORTED');
  }
  return {
    messages: [{ role: 'system', content: args.system }, ...(args.history ?? []), { role: 'user', content: args.user }],
    thinking: { effort: 'none' },
    responseFormat: { type: 'json', schema: toClovaSchema(args.schema) },
    maxCompletionTokens: Math.min(args.maxTokens ?? 3000, MAX_COMPLETION_TOKENS),
    temperature: options.temperature ?? 0.5,
  };
}

export function clovaCaller(apiKey: string, options: ClovaOptions = {}): CallModel {
  const baseUrl = (options.baseUrl ?? CLOVA_BASE_URL).replace(/\/$/, '');
  const doFetch = options.fetchImpl ?? fetch;
  const requestId = options.requestId ?? (() => crypto.randomUUID().replace(/-/g, ''));
  return async (args): Promise<CallResult> => {
    // 구조 출력은 HCX-007 에서만 된다. 다른 이름(Claude 모델 이름 등)이 넘어오면 HCX-007 로 보낸다
    const model = args.model === CLOVA_STRUCTURED_MODEL ? args.model : CLOVA_STRUCTURED_MODEL;
    const res = await doFetch(`${baseUrl}/v3/chat-completions/${model}`, {
      method: 'POST',
      headers: {
        authorization: `Bearer ${apiKey}`,
        'content-type': 'application/json',
        'x-ncp-clovastudio-request-id': requestId(),
      },
      body: JSON.stringify(buildClovaBody(args, options)),
    });
    let body: ClovaResponse | null = null;
    try {
      body = (await res.json()) as ClovaResponse;
    } catch {
      body = null;
    }
    const code = body?.status?.code ?? null;
    if (!res.ok || (code !== null && code !== '20000')) {
      // 본문에는 사용자가 보낸 글이 섞여 있을 수 있어 상태 코드와 CLOVA 의 상태 문구만 남긴다
      throw new ClovaError(body?.status?.message ?? `HTTP ${res.status}`, res.status, code);
    }
    const result = body?.result;
    return {
      text: result?.message?.content ?? '',
      usage: { input: result?.usage?.promptTokens ?? 0, output: result?.usage?.completionTokens ?? 0 },
      stop: stopOf(result?.finishReason),
    };
  };
}
