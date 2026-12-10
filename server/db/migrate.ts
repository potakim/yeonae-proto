/**
 * infra/migrations/*.sql 을 이름 순서대로 한 번씩 적용한다.
 * 적용한 파일 이름은 schema_migrations 에 남긴다. 파일 하나는 한 트랜잭션이다.
 */
import { readFile, readdir } from 'node:fs/promises';
import { join } from 'node:path';

/** 한 연결(트랜잭션이 이어지는 연결)에서 SQL 을 실행하는 최소 인터페이스 */
export interface RawSql {
  /** 여러 문장이 든 SQL 실행 */
  exec(sql: string): Promise<void>;
  rows(sql: string): Promise<Record<string, unknown>[]>;
}

const NAME = /^\d{4}_[a-z0-9_]+\.sql$/;

export async function migrate(raw: RawSql, dir = process.env.MIGRATIONS_DIR || 'infra/migrations'): Promise<string[]> {
  await raw.exec('create table if not exists schema_migrations (name text primary key, applied_at timestamptz not null default now())');
  const done = new Set((await raw.rows('select name from schema_migrations')).map((r) => String(r.name)));
  const files = (await readdir(dir)).filter((f) => NAME.test(f)).sort();
  const applied: string[] = [];
  for (const file of files) {
    if (done.has(file)) continue;
    const sql = await readFile(join(dir, file), 'utf8');
    await raw.exec('begin');
    try {
      await raw.exec(sql);
      await raw.exec(`insert into schema_migrations (name) values ('${file}')`);
      await raw.exec('commit');
    } catch (error) {
      await raw.exec('rollback');
      throw error;
    }
    applied.push(file);
  }
  return applied;
}
