/** 서버 시작점: `npm run build:server && npm run start:server` */
import { serve } from '@hono/node-server';
import { createApp } from './app.js';

const port = Number(process.env.PORT) || 8080;

const app = createApp({
  // 접속 기록에는 주소·상태·걸린 시간만 남긴다 (대화 내용·개인정보는 남기지 않는다)
  onRequest: (entry) => {
    if (entry.path !== '/healthz') console.log(JSON.stringify({ t: new Date().toISOString(), ...entry }));
  },
});

const server = serve({ fetch: app.fetch, port, hostname: '0.0.0.0' }, (info) => {
  console.log(`[server] listening on :${info.port}`);
});

// 배포 교체 때 처리 중인 요청을 끝내고 내려간다
for (const signal of ['SIGTERM', 'SIGINT'] as const) {
  process.on(signal, () => {
    console.log(`[server] ${signal} → closing`);
    server.close(() => process.exit(0));
    setTimeout(() => process.exit(1), 25_000).unref();
  });
}
