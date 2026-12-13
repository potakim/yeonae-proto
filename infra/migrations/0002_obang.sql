-- 서화 오방기: 이용자·한국 날짜당 결과 한 건 (노션 서화 1.2.1 「당일 한도와 결과 저장」)
create table obang_draws (
  actor_id uuid not null references actors(id) on delete cascade,
  kst_date date not null,
  color text not null check (color in ('blue', 'red', 'yellow', 'white', 'black')),
  slot smallint not null check (slot between 0 and 4),
  created_at timestamptz not null default now(),
  primary key (actor_id, kst_date)
);
