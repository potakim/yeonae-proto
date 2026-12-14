-- 아르카 3장 상품을 주제별 세 가지로 나눈다 (노션 유료 상품 BM 5절 표): 상대방의 속마음 · 연락이 올 가능성 · 연락할까, 기다릴까.
-- 'three' 는 나누기 전에 만든 회차를 다시 열 수 있게 남긴다.
alter table tarot_rounds drop constraint tarot_rounds_product_check;
alter table tarot_rounds add constraint tarot_rounds_product_check check (product in ('daily', 'question', 'heart', 'contact', 'choice', 'three', 'five', 'extend'));
