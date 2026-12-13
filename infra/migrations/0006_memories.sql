-- 상담 기억 (노션 최종기획안 1.9·1.9.1·1.9.2): 기억이 켜진 동안 사용자가 직접 보낸 고민의 주제와 요약.
-- 방마다 최신 요약 한 건만 둔다(새 요약이 직전 요약을 대체한다). 원문·상대 식별정보는 넣지 않는다. 요약은 암호화해 저장한다.
-- 끄기(동의 철회)·방 삭제·개별 삭제·내 데이터 삭제 때 지체 없이 지운다.
create table memories (
  id uuid primary key,
  actor_id uuid not null references actors(id) on delete cascade,
  room_ref uuid not null,
  character text not null,
  topic text,
  summary_enc bytea not null,
  last_at timestamptz not null,
  created_at timestamptz not null default now(),
  unique (actor_id, room_ref)
);
create index memories_actor_last on memories (actor_id, last_at desc);
