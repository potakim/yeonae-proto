-- 이해인 선생님 자유 상담 (노션 이해인 4.2): 검사 여부와 무관하게 계정 최초 3턴, 이후 1턴 1크레딧. 일반 상담 턴·광고와 따로 센다.
alter table actor_settings add column haein_turns integer not null default 0;
