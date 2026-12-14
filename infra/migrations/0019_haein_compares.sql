-- 이해인 선생님 · 두 사람의 성향 비교 (노션 유료 상품 BM 4절). 6크레딧, 결과가 정상 저장될 때 한 번 차감한다.
-- 내 검사 결과 요약과 사용자가 적은 상대 관찰, 비교 결과를 암호화해 저장한다. 상대의 유형은 저장하지 않는다(확정하지 않는다).
create table haein_compares (
  id uuid primary key,
  actor_id uuid not null references actors(id) on delete cascade,
  mode text not null check (mode in ('type', 'behavior')),
  paid integer not null default 0,
  content_enc bytea not null,
  created_at timestamptz not null default now()
);
create index haein_compares_actor on haein_compares (actor_id, created_at desc);
