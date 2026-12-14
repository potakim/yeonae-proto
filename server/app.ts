/**
 * 네이버클라우드(등 일반 Node 서버)에서 돌리는 API 서버.
 * api/*.ts 의 핸들러를 그대로 올린다. Vercel 배포(api/*.ts 의 default export)와 같은 코드를 쓴다.
 */
import { serveStatic } from '@hono/node-server/serve-static';
import { existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { Hono } from 'hono';
import { cors } from 'hono/cors';
import { handleChat } from '../api/chat.js';
import { handleCompat } from '../api/compat.js';
import { handleTalisman } from '../api/talisman.js';
import { handleFortune } from '../api/fortune.js';
import { handleKakao } from '../api/kakao.js';
import { handlePersonality } from '../api/personality.js';
import type { Keyring } from './crypto.js';
import type { Db } from './db/client.js';
import { providerOf, type Env, type HandlerDeps } from './llm.js';
import { createV1 } from './v1/routes.js';

import { devLoginOn } from './v1/routes.js';
type Handler = (request: Request, deps?: HandlerDeps) => Promise<Response>;

export const ROUTES: Record<string, Handler> = {
  chat: handleChat,
  compat: handleCompat,
  fortune: handleFortune,
  kakao: handleKakao,
  personality: handlePersonality,
  // 타로는 /v1/tarot 로 옮겼다 (노션 아르카 5.1: 인증 전에는 질문 접수·추첨·공개·해석을 받지 않는다). 예전 /api/tarot 는 닫았다
  talisman: handleTalisman,
};

export interface AppOptions {
  env?: Env;
  /** 테스트에서 핸들러 의존성(모델 호출 등)을 주입 */
  deps?: HandlerDeps;
  /** 대화를 저장할 DB 와 암호화 키. 둘 다 있어야 /v1 이 켜진다 */
  db?: Db;
  keyring?: Keyring | null;
  now?: () => Date;
  /** 화면(vite build 결과) 폴더. 있으면 이 서버가 검토용 화면도 함께 내준다. 출시용 화면은 토스 콘솔에 올린다 */
  webDir?: string;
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

  app.use(
    '/v1/*',
    cors({
      origin: (origin) => (origins.includes(origin) ? origin : null),
      allowMethods: ['GET', 'POST', 'PATCH', 'DELETE', 'OPTIONS'],
      allowHeaders: ['content-type', 'authorization', 'x-access-code', 'x-request-id'],
      maxAge: 600,
    }),
  );

  const storage = !!(options.db && options.keyring);
  // 로드밸런서 상태 확인용. 비밀값이나 내부 주소는 돌려주지 않는다
  app.get('/healthz', (c) => c.json({ ok: true, provider: providerOf(env), storage, accessCode: !!env.INTERPRET_ACCESS_CODE, devLogin: devLoginOn(env) }));

  // 공개 주소 비용 보호: 접근 코드를 걸어 두었으면 /v1 도 같은 코드를 요구한다
  app.use('/v1/*', async (c, next): Promise<Response | void> => {
    if (c.req.method === 'OPTIONS') return next();
    if (env.INTERPRET_ACCESS_CODE && c.req.header('x-access-code') !== env.INTERPRET_ACCESS_CODE) return c.json({ error: '접근 코드가 맞지 않아요.' }, 401);
    if (!storage) return c.json({ error: '대화 저장 기능이 아직 켜지지 않았어요.', code: 'storage_off' }, 503);
    return next();
  });
  if (options.db && options.keyring) app.route('/v1', createV1({ db: options.db, keyring: options.keyring, env, deps: options.deps, now: options.now }));

  app.all('/api/:name', async (c): Promise<Response> => {
    const handler = ROUTES[c.req.param('name')];
    if (!handler) return c.json({ error: '없는 주소예요.' }, 404);
    return handler(c.req.raw, { ...options.deps, env });
  });

  app.all('/api/*', (c) => c.json({ error: '없는 주소예요.' }, 404));
  app.all('/v1/*', (c) => c.json({ error: '없는 주소예요.' }, 404));

  // 검토용 화면: 파일이 있으면 그 파일을, 없으면 index.html 을 준다 (화면이 주소로 방을 복원한다)
  const webDir = options.webDir ?? env.WEB_DIR;
  if (webDir && existsSync(join(webDir, 'index.html'))) {
    // 이름에 내용 해시가 붙는 /assets 는 오래 캐시하고, 그 밖(index.html, 그림)은 매번 확인하게 한다
    app.use('*', async (c, next) => {
      await next();
      if (c.req.method === 'GET' && c.res.ok && !c.res.headers.get('content-type')?.includes('json')) {
        c.res.headers.set('cache-control', c.req.path.startsWith('/assets/') ? 'public, max-age=31536000, immutable' : 'no-cache');
      }
    });
    app.use('*', serveStatic({ root: webDir }));
    app.get('*', async (c) => {
      // 파일 이름처럼 생긴 주소가 없으면 화면 대신 404 를 준다 (없는 그림을 html 로 돌려주지 않게)
      if (/\.[a-z0-9]{2,5}$/i.test(c.req.path)) return c.json({ error: '없는 주소예요.' }, 404);
      return c.html(await readFile(join(webDir, 'index.html'), 'utf8'));
    });
  }

  app.notFound((c) => c.json({ error: '없는 주소예요.' }, 404));
  app.onError((error, c) => {
    console.error('[server]', error instanceof Error ? error.message : error);
    return c.json({ error: '서버에서 문제가 생겼어요. 잠시 뒤 다시 시도해 주세요.' }, 500);
  });

  return app;
}
