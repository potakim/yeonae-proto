-- 이용자 설정: 상담 기억 시트를 보여 줬는지와 상담 기억 켜짐/꺼짐 (노션 최종기획안 1.9.1).
-- 노출 여부와 설정을 따로 둔다. 기본값은 꺼짐.
create table actor_settings (
  actor_id uuid primary key references actors(id) on delete cascade,
  memory_sheet_shown_at timestamptz,
  memory_on boolean not null default false,
  memory_changed_at timestamptz
);
