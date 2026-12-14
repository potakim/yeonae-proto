-- 아르카 후속 채팅 (노션 아르카 7.7·7.8): 최초 5턴 무료, 이후 1턴 1크레딧. 정상 답변이 저장될 때 1턴을 확정한다.
-- 같은 요청(id)은 저장된 답을 그대로 돌려준다. 유료 결과마다 기존 내용 설명 1회는 상담 턴보다 먼저 쓴다 (explain_used).
create table tarot_turns (
  id uuid primary key,
  actor_id uuid not null references actors(id) on delete cascade,
  round_id uuid not null references tarot_rounds(id) on delete cascade,
  content_enc bytea not null,   -- { status, intent, action, reply }
  paid integer,                 -- 차감한 크레딧 (무료 턴·미차감이면 0 또는 null)
  counted text,                 -- explain | free | credit | null(미차감)
  created_at timestamptz not null default now()
);
create index tarot_turns_round on tarot_turns (round_id, created_at);
alter table tarot_rounds add column explain_used boolean not null default false;
