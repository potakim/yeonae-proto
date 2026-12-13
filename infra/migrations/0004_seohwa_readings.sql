-- 서화의 결과형 풀이 (노션 서화 1.5·4절): 오늘의 연애운은 이용자·한국 날짜당 한 건, 연애 성향 기본 분석은 이용자당 한 건.
-- 같은 조건의 결과가 있으면 모델을 다시 부르지 않고 이 결과를 다시 보여 준다. 본문은 암호화해 저장한다.
create table seohwa_readings (
  actor_id uuid not null references actors(id) on delete cascade,
  kind text not null check (kind in ('daily', 'profile')),
  period text not null, -- daily: 한국 날짜(YYYY-MM-DD), profile: 'first'
  content_enc bytea not null,
  created_at timestamptz not null default now(),
  primary key (actor_id, kind, period)
);
