/** 마이그레이션 실행: `npm run db:migrate` (DATABASE_URL 필요). 배포 때 서버를 올리기 전에 한 번 돌린다 */
import { connect, withRawSql } from './db/client.js';
import { migrate } from './db/migrate.js';

const url = process.env.DATABASE_URL;
if (!url) {
  console.error('DATABASE_URL 이 필요해요.');
  process.exit(1);
}
const { pool, close } = connect(url, 1);
try {
  const applied = await withRawSql(pool, (raw) => migrate(raw));
  console.log(applied.length ? `적용: ${applied.join(', ')}` : '새로 적용할 마이그레이션이 없어요.');
} catch (error) {
  console.error('마이그레이션 실패:', error instanceof Error ? error.message : error);
  process.exitCode = 1;
} finally {
  await close();
}
