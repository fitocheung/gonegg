// ============================================================
// 牌組建構：108 張牌（兩副，含大小王）
// ============================================================

import type { Card, Suit, Rank } from './types';

const SUITS: Suit[] = ['spade', 'heart', 'club', 'diamond'];
const RANKS: Rank[] = [3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15];
const WILDCARD_RANKS: Rank[] = [16, 17]; // 小王、大王

/**
 * 建立完整 108 張牌組
 * @param deckIndex 0 或 1，表示第幾副牌
 */
export function buildDeck(deckIndex: 0 | 1): Card[] {
  const cards: Card[] = [];

  for (const suit of SUITS) {
    for (const rank of RANKS) {
      cards.push({
        id: `${deckIndex}_${suit}_${rank}`,
        deck: deckIndex,
        suit,
        rank,
      });
    }
  }

  // 大小王
  cards.push({ id: `${deckIndex}_joker_small_${16}`, deck: deckIndex, suit: 'heart', rank: 16 });
  cards.push({ id: `${deckIndex}_joker_big_${17}`, deck: deckIndex, suit: 'heart', rank: 17 });

  return cards;
}

/** 建立全部 108 張牌 */
export function buildAllDecks(): Card[] {
  return [...buildDeck(0), ...buildDeck(1)];
}

/** 根據 id 查找 Card（需要完整的牌組 map） */
export function findCardById(id: string, allCards: Card[]): Card | undefined {
  return allCards.find((c) => c.id === id);
}

/** Fisher-Yates 洗牌 */
export function shuffle<T>(array: T[]): T[] {
  const result = [...array];
  for (let i = result.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [result[i], result[j]] = [result[j], result[i]];
  }
  return result;
}

/**
 * 發牌：將 108 張牌均分給 4 人，每人 27 張
 * @returns [seat0cards, seat1cards, seat2cards, seat3cards]
 */
export function dealCards(allCards: Card[]): Card[][] {
  const shuffled = shuffle(allCards);
  return [
    shuffled.slice(0, 27),
    shuffled.slice(27, 54),
    shuffled.slice(54, 81),
    shuffled.slice(81, 108),
  ];
}

/** 將 Card[] 轉成 id string[] */
export function cardIds(cards: Card[]): string[] {
  return cards.map((c) => c.id);
}

/** 從一堆 Card 中找出某個點數的全部牌 */
export function findByRank(cards: Card[], rank: Rank): Card[] {
  return cards.filter((c) => c.rank === rank);
}

/** 從一堆 Card 中找出某個花色的全部牌 */
export function findBySuit(cards: Card[], suit: Suit): Card[] {
  return cards.filter((c) => c.suit === suit);
}

/** 檢查是否為大小王 */
export function isJoker(card: Card): boolean {
  return card.rank === 16 || card.rank === 17;
}

/** 檢查是否為萬能牌（逢人配）：當前級數的紅心牌 */
export function isWildcard(card: Card, level: number): boolean {
  return card.suit === 'heart' && card.rank === level && level < 16;
}

/** 萬能牌可以代替除大小王外的任意一張牌 */
export function canBeWildcard(card: Card, level: number): boolean {
  return card.suit === 'heart' && card.rank === level && !isJoker(card);
}
