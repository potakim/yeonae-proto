-- 같은 조건(같은 원국)의 결과만 다시 보여 준다 (노션 서화 1.5 「같은 조건의 유효한 결과가 있나?」, 4절 「재열람과 추가 요청」).
-- 원국이 바뀌었는데 무료분을 이미 썼으면 결과를 다시 쓰지 않고 이용 조건부터 확인한다. 값은 출생 정보의 해시다(원문을 남기지 않는다).
alter table seohwa_readings add column condition_sig text not null default '';
