export interface TarotDraw {
  index: number; // 0~21 (TAROT_CARDS 순서 = 라이더-웨이트 메이저 번호)
  name: string;
  reversed: boolean;
}

/** 예전 기록(메이저 22장)의 카드도 새 덱의 같은 번호 그림으로 보여 준다 */
export const tarotImage = (index: number) => `/tarot/360/${String(index).padStart(2, '0')}.webp`;
