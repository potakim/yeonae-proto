-- 이해인 선생님 · 성향 비교 결과의 설명 1회 (노션 이해인 4.2 · 유료 상품 BM 「유료 결과마다 설명 질문 1회 포함」).
-- 유료 결과마다 한 번, 상담 턴보다 먼저 쓴다.
alter table haein_compares add column explain_used boolean not null default false;
