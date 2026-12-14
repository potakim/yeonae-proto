-- 일반 상담 턴 집계 (노션 일반 연애상담 BM 2.1~2.3, 최종기획안 1.2·1.3).
-- 비로그인: 상담사 4명 공용 5턴, 상담사 변경 1회. 회원: 상담사별 전용 4턴 + 최초 공용 3턴 + 가입 다음 날부터 매일 공용 3턴, 소진 뒤 1턴 1크레딧.
-- 답변이 정상 저장될 때만 1턴을 쓴다. 로그인해도 이미 쓴 턴을 다시 세거나 되돌리지 않는다.
alter table actor_settings add column anon_turns integer not null default 0;
alter table actor_settings add column anon_first text;       -- 비로그인으로 처음 답을 받은 상담사
alter table actor_settings add column anon_second text;      -- 변경 1회로 옮긴 상담사
alter table actor_settings add column member_since date;     -- 회원이 된 한국 날짜 (일일 지급은 다음 날부터)
alter table actor_settings add column shared_used integer not null default 0;   -- 최초 공용 3턴 중 쓴 수
alter table actor_settings add column daily_used integer not null default 0;    -- daily_date 에 쓴 일일 공용 턴
alter table actor_settings add column daily_date date;
alter table actor_settings add column seohwa_turns integer not null default 0;  -- 서화 전용 최초 5턴 중 쓴 수 (일반 상담·아르카와 따로)
create table counselor_turns (
  actor_id uuid not null references actors(id) on delete cascade,
  character text not null,
  used integer not null default 0,   -- 전용 4턴 중 쓴 수 (박소영·이성현은 본인 상담방과 연습방이 함께 쓴다)
  primary key (actor_id, character)
);
