/**
 * 네이버클라우드(등 일반 Node 서버)에서 돌리는 API 서버.
 * api/*.ts 의 핸들러를 그대로 올린다. Vercel 배포(api/*.ts 의 default export)와 같은 코드를 쓴다.
 */
import { Hono } from 'hono';
import { cors } from 'hono/cors';
import { handleChat } from '../api/chat.js';
import { handleCompat } from '../api/compat.js';
import { handleFortune } from '../api/fortune.js';
import { handleKakao } from '../api/kakao.js';
import { handlePersonality } from '../api/personality.js';
import { handleTarot } from '../api/tarot.js';
import { providerOf, type Env, type HandlerDeps } from './llm.js';

type Handler = (request: Request, deps?: HandlerDeps) => Promise<Response>;

export const ROUTES: Record<string, Handler> = {
  chat: handleChat,
  compat: handleCompat,
  fortune: handleFortune,
  kakao: handleKakao,
  personality: handlePersonality,
  tarot: handleTarot,
};

export interface AppOptions {
  env?: Env;
  /** 테스트에서 핸들러 의존성(모델 호출 등)을 주입 */
  deps?: HandlerDeps;
  /** 요청 한 건이 끝날 때 불린다. 본문·대화 내용은 넘기지 않는다 */
  onRequest?: (entry: { id: string; method: string; path: string; status: number; ms: number }) => void;
}

/** ALLOWED_ORIGINS="https://a.example,https://b.example". 비어 있으면 다른 출처의 브라우저 요청을 허용하지 않는다 */
export const allowedOrigins = (env: Env): string[] =>
  (env.ALLOWED_ORIGINS ?? '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);

export function createApp(options: AppOptions = {}) {
  const env = options.env ?? process.env;
  const origins = allowedOrigins(env);
  const app = new Hono();

  app.use('*', async (c, next) => {
    const started = Date.now();
    const id = c.req.header('x-request-id') || crypto.randomUUID();
    await next();
    c.header('x-request-id', id);
    options.onRequest?.({ id, method: c.req.method, path: c.req.path, status: c.res.status, ms: Date.now() - started });
  });

  app.use(
    '/api/*',
    cors({
      origin: (origin) => (origins.includes(origin) ? origin : null),
      allowMethods: ['POST', 'OPTIONS'],
      allowHeaders: ['content-type', 'x-access-code', 'x-request-id'],
      maxAge: 600,
    }),
  );

  // 로드밸런서 상태 확인용. 비밀값이나 내부 주소는 돌려주지 않는다
  app.get('/healthz', (c) => c.json({ ok: true, provider: providerOf(env) }));

  app.all('/api/:name', async (c): Promise<Response> => {
    const handler = ROUTES[c.req.param('name')];
    if (!handler) return c.json({ error: '없는 주소예요.' }, 404);
    return handler(c.req.raw, { ...options.deps, env });
  });

  app.notFound((c) => c.json({ error: '없는 주소예요.' }, 404));
  app.onError((error, c) => {
    console.error('[server]', error instanceof Error ? error.message : error);
    return c.json({ error: '서버에서 문제가 생겼어요. 잠시 뒤 다시 시도해 주세요.' }, 500);
  });

  return app;
}
