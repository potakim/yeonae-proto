-- 연습방 상대 노트의 회원 확정 (노션 3.1.1): 방별 최초 확정 2크레딧, 이후 실제 변경 저장 1건당 1크레딧.
-- note_paid_at 이 있으면 회원 연습이 열려 있다. 노트 본문(note_enc)은 회원이 저장하면 항목별 JSON 이다.
alter table rooms add column note_paid_at timestamptz;
