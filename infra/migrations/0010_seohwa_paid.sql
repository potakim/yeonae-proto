-- 서화의 회원 기능: 기본 궁합(계정 최초 1회 무료, 이후 5크레딧), 디지털 부적(계정 최초 1회 무료, 이후 신규 발급당 2크레딧)
alter table actor_settings add column compat_free_used boolean not null default false;
alter table actor_settings add column talisman_free_used boolean not null default false;
-- 발급한 부적: 확정 ID·당시 이름과 한자·소망·뜻풀이·실천을 보존한다. 같은 요청(request_id)은 같은 결과를 돌려준다.
create table talismans (
  id uuid primary key,
  actor_id uuid not null references actors(id) on delete cascade,
  request_id uuid not null,
  compat_ref uuid,
  talisman_id text not null,
  name text not null,
  hanja text not null,
  content_enc bytea not null, -- { wish, meaning, action }
  paid integer not null default 0,
  created_at timestamptz not null default now(),
  unique (actor_id, request_id)
);
create index talismans_actor on talismans (actor_id, created_at desc);
