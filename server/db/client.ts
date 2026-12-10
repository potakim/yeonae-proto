/** PostgreSQL 연결 (운영·로컬). 테스트는 PGlite 로 같은 Db 타입을 만든다 */
import { drizzle } from 'drizzle-orm/node-postgres';
import type { PgDatabase, PgQueryResultHKT } from 'drizzle-orm/pg-core';
import pg from 'pg';
import type { RawSql } from './migrate.js';
import * as schema from './schema.js';

export type Db = PgDatabase<PgQueryResultHKT, typeof schema>;
export { schema };

export function connect(url: string, max = 10) {
  const pool = new pg.Pool({ connectionString: url, max, idleTimeoutMillis: 30_000, connectionTimeoutMillis: 5_000 });
  // 쉬고 있던 연결이 끊겨도 서버가 내려가지 않게 한다 (주소·비밀번호가 담길 수 있어 메시지만 남긴다)
  pool.on('error', (error) => console.error('[db]', error.message));
  const db: Db = drizzle(pool, { schema });
  return { db, pool, close: () => pool.end() };
}

/** 마이그레이션용: 연결 하나를 잡고 끝날 때 돌려준다 */
export async function withRawSql<T>(pool: pg.Pool, run: (raw: RawSql) => Promise<T>): Promise<T> {
  const client = await pool.connect();
  try {
    return await run({
      exec: async (sql) => void (await client.query(sql)),
      rows: async (sql) => (await client.query(sql)).rows,
    });
  } finally {
    client.release();
  }
}
