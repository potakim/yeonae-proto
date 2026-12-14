/**
 * 타로 덱 78장 (노션 아르카 7.8 「덱」: 라이더 웨이트 스미스 계열, 메이저 22 + 마이너 56, 정·역방향).
 * 번호는 받은 이미지 파일 번호 그대로다: 00~21 메이저, 22~35 완드, 36~49 컵, 50~63 소드, 64~77 펜타클
 * (수트 안에서는 에이스, 2~10, 시종, 기사, 여왕, 왕 순서).
 * 마이너 카드의 한글 이름은 노션에 없어 앱이 정한 표기다 (기획 확인 목록).
 */
import { TAROT_CARDS } from '../../lib/ai/personas';

export const TAROT_SUITS = ['완드', '컵', '소드', '펜타클'] as const;
export const TAROT_RANKS = ['에이스', '2', '3', '4', '5', '6', '7', '8', '9', '10', '시종', '기사', '여왕', '왕'] as const;

export const TAROT_DECK: readonly string[] = [...TAROT_CARDS, ...TAROT_SUITS.flatMap((s) => TAROT_RANKS.map((r) => `${s} ${r}`))];
export const TAROT_DECK_SIZE = 78;

export type Orientation = '정방향' | '역방향';
export interface TarotCardRef {
  /** 0~77 */
  id: number;
  reversed: boolean;
}
export const isCardId = (v: unknown): v is number => typeof v === 'number' && Number.isInteger(v) && v >= 0 && v < TAROT_DECK_SIZE;
export const cardNameOf = (id: number): string => TAROT_DECK[id] ?? '';
export const orientationOf = (reversed: boolean): Orientation => (reversed ? '역방향' : '정방향');
/** 채팅 안 카드 이미지 (360×576) */
export const cardImage = (id: number): string => `/tarot/360/${String(id).padStart(2, '0')}.webp`;

/**
 * 상품 (노션 유료 상품 BM 5절 표): 오늘의 연애운 · 자유 질문 1장 · 3장 세 가지(상대방의 속마음·연락이 올 가능성·연락할까, 기다릴까)
 * · 5장(관계 흐름·재회) · 같은 질문 확장(첫 카드 유지 + 2장). 'three' 는 주제를 나누기 전에 만든 회차를 다시 열 때만 쓴다.
 */
export const TAROT_PRODUCTS = ['daily', 'question', 'heart', 'contact', 'choice', 'three', 'five', 'extend'] as const;
/** 지금 고를 수 있는 3장 상품 */
export const TAROT_THREE = ['heart', 'contact', 'choice'] as const;
export type TarotProduct = (typeof TAROT_PRODUCTS)[number];
export const isTarotProduct = (v: unknown): v is TarotProduct => (TAROT_PRODUCTS as readonly unknown[]).includes(v);

/**
 * 상품별 카드 수와 고르는 방식 (노션 아르카 1.1 「선택과 확정」):
 * 운세·자유 질문은 5장 중 1장, 3장 리딩은 5장 중 3장, 5장 리딩은 7장 중 5장. 확장은 기존 첫 카드를 두고 2장만 더 고른다.
 * replyMax 는 리딩 길이 상한 (7.6: 1·3·5장 = 320·600·900자).
 */
export const TAROT_SPEC: Record<TarotProduct, { cards: number; pick: number; of: number; replyMax: number }> = {
  daily: { cards: 1, pick: 1, of: 5, replyMax: 320 },
  question: { cards: 1, pick: 1, of: 5, replyMax: 320 },
  heart: { cards: 3, pick: 3, of: 5, replyMax: 600 },
  contact: { cards: 3, pick: 3, of: 5, replyMax: 600 },
  choice: { cards: 3, pick: 3, of: 5, replyMax: 600 },
  three: { cards: 3, pick: 3, of: 5, replyMax: 600 },
  five: { cards: 5, pick: 5, of: 7, replyMax: 900 },
  extend: { cards: 3, pick: 2, of: 5, replyMax: 600 },
};

/**
 * 여러 장 리딩에서 자리마다 보는 주제 (노션 유료 상품 BM 5절 표의 「카드 구성」).
 * 확장은 같은 절의 안내 대사("첫 카드는 지금 당신의 마음을 … 연락하는 선택과 기다리는 선택을 각각")를 따른다.
 * 'three' 는 주제를 나누기 전의 회차용이다 (그때 앱이 정한 주제).
 */
export const TAROT_POSITIONS: Record<TarotProduct, readonly string[]> = {
  daily: [''],
  question: [''],
  heart: ['겉으로 보이는 태도', '상징적 해석', '내가 고려할 행동'],
  contact: ['현재 분위기', '연락에 영향을 주는 상황', '행동 조언'],
  choice: ['연락하는 선택', '기다리는 선택', '조언'],
  three: ['지나온 흐름', '지금의 마음', '다가오는 흐름'],
  five: ['과거 관계', '내 마음', '상대 상황', '장애물', '다음 행동'],
  extend: ['지금 내 마음', '연락하는 선택', '기다리는 선택'],
};
export const positionsOf = (product: TarotProduct): readonly string[] => TAROT_POSITIONS[product];
/** 1장 → 3장 확장을 제안할 고민인가: 첫 카드가 확장 배열의 첫 주제(연락할지 기다릴지를 앞둔 내 마음)와 맞을 때만 (노션 유료 상품 BM 5절). 판정 낱말은 앱이 정했다 (기획 확인) */
export const fitsExtend = (question: string): boolean => /연락|기다|먼저 (말|톡|카톡)|답장/.test(question);

export const TAROT_MAX_QUESTION = 500;
