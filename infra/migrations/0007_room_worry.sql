-- 같은 고민 횟수와 특수기능 제안 상태 (노션 최종기획안 1.3.1 「서버 상태」). 상담방·고민 단위로 관리하며 과금 턴 수와 별개다.
-- { count: 같은 고민의 정상 답변 수, shown: 제안을 보였나, declined: 닫았나, accepted: 보냈나 }
alter table rooms add column worry jsonb not null default '{}';
