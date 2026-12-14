-- 진실우 탐정의 카톡 조사 (노션 진실우 0·2·3절). 카톡 원문은 서버에 오지 않는다: 기기에서 집계한 숫자와 AI 해설만 저장한다.
-- 첫 조사는 일반 조사 한도까지 무료(계정당 1회), 이후 2·4·8크레딧. 리포트가 정상 저장될 때 한 번만 확정한다.
create table kakao_cases (
  id uuid primary key,
  actor_id uuid not null references actors(id) on delete cascade,
  room_ref uuid,
  tier text not null check (tier in ('small', 'normal', 'deep')),
  valid_count integer not null,
  benefit text not null check (benefit in ('free_first', 'credits')),
  paid integer not null default 0,
  explain_used boolean not null default false,   -- 유료 보고서의 기존 결과 설명 1회
  content_enc bytea not null,                    -- { stats, question, report }
  created_at timestamptz not null default now()
);
create index kakao_cases_actor on kakao_cases (actor_id, created_at desc);
alter table actor_settings add column kakao_free_used boolean not null default false;
