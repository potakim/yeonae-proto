-- 서화 결혼운 상세 풀이 (노션 서화 1.5.2·4절). 같은 조건(같은 원국·같은 조회 기간)의 결과는 한 건으로 모아 저장한다.
-- 단품을 살 때마다 항목이 늘고, 종합 리포트는 이미 산 단품 값을 뺀 값으로 나머지를 채운다. 본문은 암호화한다.
create table seohwa_marriage (
  actor_id uuid not null references actors(id) on delete cascade,
  condition_sig text not null,          -- 출생 정보의 해시 (원문은 남기지 않는다)
  period text not null,                 -- 조회 기간 (예: 2026~2030)
  owned text not null default '',       -- 산 항목 id 를 쉼표로
  full_report boolean not null default false,
  paid integer not null default 0,
  content_enc bytea not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (actor_id, condition_sig, period)
);
