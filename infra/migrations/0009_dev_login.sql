-- 시험용 로그인과 크레딧 잔액 (2026-12-14 결정: 토스 로그인이 붙기 전까지 시험 서버에서만 쓰는 임시 로그인으로 회원 흐름을 끝까지 만든다).
-- credits: 서버가 확정한 잔액. dev_member: 시험용 로그인으로 회원이 된 이용자(토스 로그인 회원과 구분).
alter table actor_settings add column credits integer not null default 0 check (credits >= 0);
alter table actor_settings add column dev_member boolean not null default false;
