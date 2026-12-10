/** 서버 시작점: `npm run build:server && npm run start:server` */
import { serve } from '@hono/node-server';
import { createApp } from './app.js';
import { loadKeyring } from './crypto.js';
import { connect } from './db/client.js';

const port = Number(process.env.PORT) || 8080;

// DATABASE_URL 이 있으면 대화 저장(/v1)을 켠다. 이때 암호화 키(DATA_KEYS)가 없으면 시작하지 않는다
const keyring = loadKeyring(process.env);
const database = process.env.DATABASE_URL ? connect(process.env.DATABASE_URL) : null;
if (database && !keyring) {
  console.error('[server] DATABASE_URL 이 있는데 DATA_KEYS 가 없어요. 대화를 암호화하지 않고는 저장하지 않습니다.');
  process.exit(1);
}

const app = createApp({
  db: database?.db,
  keyring,
  // 접속 기록에는 주소·상태·걸린 시간만 남긴다 (대화 내용·개인정보는 남기지 않는다)
  onRequest: (entry) => {
    if (entry.path !== '/healthz') console.log(JSON.stringify({ t: new Date().toISOString(), ...entry }));
  },
});

const server = serve({ fetch: app.fetch, port, hostname: '0.0.0.0' }, (info) => {
  console.log(`[server] listening on :${info.port} (storage ${database ? 'on' : 'off'})`);
});

// 배포 교체 때 처리 중인 요청을 끝내고 내려간다
for (const signal of ['SIGTERM', 'SIGINT'] as const) {
  process.on(signal, () => {
    console.log(`[server] ${signal} → closing`);
    server.close(() => void (database?.close() ?? Promise.resolve()).finally(() => process.exit(0)));
    setTimeout(() => process.exit(1), 25_000).unref();
  });
}
