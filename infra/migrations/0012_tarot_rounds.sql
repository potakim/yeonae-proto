-- 아르카 타로 회차 (노션 아르카 5.1): 로그인과 이용 조건 확인 뒤에 회차를 만들고, 서버가 78장 중 중복 없이 추첨해 저장한다.
-- 재접속·해석 재시도는 같은 카드 배열을 돌려준다. 무료분·크레딧은 해석이 정상 저장될 때 한 번만 확정한다 (confirmed_at).
create table tarot_rounds (
  id uuid primary key,
  actor_id uuid not null references actors(id) on delete cascade,
  room_ref uuid,                 -- 이 회차를 시작한 대화방 (화면이 가진 ID)
  product text not null check (product in ('daily', 'question', 'three', 'five', 'extend')),
  origin_id uuid,                -- 확장·추가 카드의 원본 회차
  kst_date date not null,        -- 회차를 만든 한국 날짜 (오늘의 연애운의 하루 기준)
  cards jsonb not null,          -- [{ id: 0~77, reversed }] 순서대로
  revealed_at timestamptz,
  benefit text not null check (benefit in ('daily_free', 'first_free', 'credits')),
  price integer not null default 0 check (price >= 0),  -- 사용자가 확인한 크레딧 (무료면 0)
  question_enc bytea,            -- 접수한 고민 (보완 답변 포함, JSON 배열)
  last_status text,              -- 마지막 응답 상태 (need_question, out_of_scope, safety)
  reading_enc bytea,             -- 정상 저장된 해석
  paid integer,                  -- 실제로 차감한 크레딧 (무료면 0)
  confirmed_at timestamptz,
  created_at timestamptz not null default now()
);
create index tarot_rounds_actor on tarot_rounds (actor_id, created_at desc);
-- 오늘의 연애운은 이용자·한국 날짜당 한 번만 확정된다
create unique index tarot_rounds_daily on tarot_rounds (actor_id, kst_date) where product = 'daily' and confirmed_at is not null;
-- 자유 질문 최초 1장 무료, 후속 채팅 무료 턴 사용 수
alter table actor_settings add column tarot_free_used boolean not null default false;
alter table actor_settings add column tarot_follow_turns integer not null default 0;
