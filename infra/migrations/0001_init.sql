-- 모두의 연애 · 2단계 초기 스키마 (익명 이용자, 대화방, 메시지, 요청 멱등)
-- 설계: 프로젝트 문서 「모두의연애_NCP_2단계_DB설계_261211」
-- *_enc 열은 앱에서 AES-256-GCM 으로 암호화한 값이다 (server/crypto.ts). DB 에서는 읽을 수 없다.

-- 계정. 토스 로그인(3단계) 전에는 비어 있다
create table users (
  id            uuid primary key,
  toss_user_key bigint unique,
  scopes        text[] not null default '{}',
  gender        text check (gender in ('MALE','FEMALE')),
  name_enc      bytea,
  birthday_enc  bytea,
  created_at    timestamptz not null default now(),
  unlinked_at   timestamptz
);

-- 이용 주체. 비로그인 임시 이용자와 회원을 한 테이블로 다룬다
create table actors (
  id           uuid primary key,
  kind         text not null check (kind in ('anon','member')),
  user_id      uuid references users(id),
  token_hash   bytea unique,                 -- 토큰의 SHA-256. 토큰 원문은 저장하지 않는다
  merged_into  uuid references actors(id) on delete set null,
  created_at   timestamptz not null default now(),
  last_seen_at timestamptz not null default now()
);

-- 상대(별칭만)
create table partners (
  id         uuid primary key,
  actor_id   uuid not null references actors(id) on delete cascade,
  alias_enc  bytea not null,
  note_enc   bytea,
  created_at timestamptz not null default now()
);
create index partners_actor_idx on partners (actor_id);

-- 대화방. 제목은 첫 메시지에서 따오므로 암호화한다
create table rooms (
  id          uuid primary key,
  actor_id    uuid not null references actors(id) on delete cascade,
  character   text not null,
  kind        text not null default 'chat' check (kind in ('chat','practice','feature')),
  title_enc   bytea not null,
  origin      text not null default 'new' check (origin in ('new','partner','continue','handoff')),
  parent_id   uuid references rooms(id) on delete set null,
  partner_id  uuid references partners(id) on delete set null,
  topic_enc   bytea,
  memo_enc    bytea,
  episodes    jsonb not null default '{}',   -- 참고 사례 상태(사례 ID 만)
  draft_enc   bytea,
  pinned      boolean not null default false,
  next_seq    integer not null default 1,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);
create index rooms_actor_idx on rooms (actor_id, updated_at desc);

-- 메시지
create table messages (
  id          uuid primary key,
  room_id     uuid not null references rooms(id) on delete cascade,
  seq         integer not null,
  sender      text not null check (sender in ('user','character','virtual_partner','advice','real_reply','fixed')),
  content_enc bytea not null,
  meta        jsonb not null default '{}',   -- card, safety, 모델 이름 등 화면 표시·운영용 값. 본문은 넣지 않는다
  request_id  uuid,
  created_at  timestamptz not null default now(),
  unique (room_id, seq)
);
create index messages_request_idx on messages (request_id) where request_id is not null;

-- 요청. 답변 생성의 멱등 키 (브라우저가 만든 요청 ID)
create table requests (
  id          uuid primary key,
  actor_id    uuid not null references actors(id) on delete cascade,
  room_id     uuid references rooms(id) on delete set null,
  kind        text not null,
  status      text not null check (status in ('accepted','succeeded','failed')),
  attempt     integer not null default 1,    -- 같은 ID 로 다시 받은 횟수. 늦게 끝난 앞 시도가 저장하지 못하게 한다
  result      jsonb,                         -- 본문 없이 메시지 ID 등만
  error       text,                          -- 오류 종류 코드. 대화 내용은 넣지 않는다
  created_at  timestamptz not null default now(),
  finished_at timestamptz
);
create index requests_actor_idx on requests (actor_id, created_at desc);
create index requests_room_open_idx on requests (room_id) where status = 'accepted';

-- 출생정보. scope: toss(토스에서 받은 값) / seohwa / arca (각 방에서 직접 입력·수정한 값)
create table births (
  id         uuid primary key,
  actor_id   uuid not null references actors(id) on delete cascade,
  owner      text not null check (owner in ('self','partner')),
  partner_id uuid references partners(id) on delete cascade,
  scope      text not null default 'seohwa' check (scope in ('toss','seohwa','arca')),
  data_enc   bytea not null,
  updated_at timestamptz not null default now()
);
create unique index births_self_idx on births (actor_id, scope) where owner = 'self';

-- 보관함(저장한 결과)
create table saved_results (
  id               uuid primary key,
  actor_id         uuid not null references actors(id) on delete cascade,
  type             text not null,
  source_character text not null,
  partner_id       uuid references partners(id) on delete set null,
  title_enc        bytea not null,
  summary_enc      bytea,
  data_enc         bytea,
  created_at       timestamptz not null default now()
);
create index saved_results_actor_idx on saved_results (actor_id, created_at desc);

-- 캐릭터별 설정(즐겨찾기, 선톡 받기)
create table character_prefs (
  actor_id  uuid not null references actors(id) on delete cascade,
  character text not null,
  favorite  boolean not null default false,
  proactive boolean not null default true,
  primary key (actor_id, character)
);
