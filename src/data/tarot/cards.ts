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

/** 상품: 오늘의 연애운 · 자유 질문 1장 · 3장 · 5장 · 같은 질문 확장(첫 카드 유지 + 2장) */
export const TAROT_PRODUCTS = ['daily', 'question', 'three', 'five', 'extend'] as const;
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
  three: { cards: 3, pick: 3, of: 5, replyMax: 600 },
  five: { cards: 5, pick: 5, of: 7, replyMax: 900 },
  extend: { cards: 3, pick: 2, of: 5, replyMax: 600 },
};

/**
 * 여러 장 리딩에서 자리마다 보는 주제. 노션은 "각 위치의 주제를 전달"한다고만 하고 주제 이름은 정하지 않았다 → 앱이 정한 초안 (기획 확인 목록).
 */
export const TAROT_POSITIONS: Record<1 | 3 | 5, readonly string[]> = {
  1: [''],
  3: ['지나온 흐름', '지금의 마음', '다가오는 흐름'],
  5: ['지금의 상황', '내 마음', '상대의 기운', '걸리는 것', '다가오는 흐름'],
};
export const positionsOf = (count: number): readonly string[] => TAROT_POSITIONS[count === 3 ? 3 : count === 5 ? 5 : 1];

export const TAROT_MAX_QUESTION = 500;
