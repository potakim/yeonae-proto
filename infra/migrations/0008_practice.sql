-- 대화 연습 (노션 최종기획안 3.1 「박소영·이성현 대화 연습」, 일반 연애상담 07·09)
-- 상대 노트: 연습방마다 따로 둔다(다른 방·공통 기억과 분리). 암호화해 저장하고 방을 지우면 함께 지워진다.
-- 체험·조언 집계: 이용자 단위로 세고 방을 지워도 유지한다 (방 삭제·재생성·담당 변경으로 초기화하지 않는다).
alter table rooms add column note_enc bytea;
alter table rooms add column note_confirmed_at timestamptz;
alter table actor_settings add column practice_replies integer not null default 0;
alter table actor_settings add column advice_used integer not null default 0;
