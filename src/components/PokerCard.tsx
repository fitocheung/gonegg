'use client';

import React from 'react';
import type { Card as CardType, Suit, Rank } from '@/lib/types';

// 撲克牌顯示元件
// 尺寸固定：寬 60px，高 84px

const SUIT_SYMBOL: Record<Suit, string> = {
  spade: '♠',
  heart: '♥',
  club: '♣',
  diamond: '♦',
};

const SUIT_COLOR: Record<Suit, string> = {
  spade: 'text-gray-900',
  club: 'text-gray-900',
  heart: 'text-red-500',
  diamond: 'text-red-500',
};

const RANK_DISPLAY: Record<Rank, string> = {
  3: '3', 4: '4', 5: '5', 6: '6', 7: '7', 8: '8', 9: '9', 10: '10',
  11: 'J', 12: 'Q', 13: 'K', 14: 'A', 15: '2',
  16: '🃏', 17: '🃏',
};

interface PokerCardProps {
  card: CardType;
  selected?: boolean;
  onClick?: () => void;
  small?: boolean;
  faceDown?: boolean;
}

export function PokerCard({ card, selected, onClick, small, faceDown }: PokerCardProps) {
  const isJoker = card.rank === 16 || card.rank === 17;
  const suitSymbol = isJoker ? (card.rank === 17 ? '🃏' : '🃏') : SUIT_SYMBOL[card.suit];
  const color = isJoker ? 'text-gray-900' : SUIT_COLOR[card.suit];

  const w = small ? 40 : 60;
  const h = small ? 56 : 84;
  const rankFontSize = small ? 'text-xs' : 'text-sm';
  const symbolFontSize = small ? 'text-base' : 'text-2xl';

  return (
    <div
      className={`
        relative rounded-md border-2 cursor-pointer select-none
        transition-all duration-150 flex flex-col items-center justify-center
        ${selected
          ? 'bg-yellow-100 border-yellow-400 -translate-y-3 shadow-lg z-10'
          : 'bg-white border-gray-300 hover:border-blue-400 hover:-translate-y-1'
        }
      `}
      style={{ width: w, height: h, minWidth: w, minHeight: h }}
      onClick={onClick}
      role="button"
      tabIndex={0}
      onKeyDown={(e) => e.key === 'Enter' && onClick?.()}
      aria-label={`${RANK_DISPLAY[card.rank]} ${SUIT_SYMBOL[card.suit]}`}
    >
      {/* 左上角 */}
      <div className={`absolute top-0.5 left-0.5 leading-none ${color} ${rankFontSize} font-bold`}>
        {isJoker ? (card.rank === 17 ? '大王' : '小王') : RANK_DISPLAY[card.rank]}
      </div>

      {/* 中央花色 */}
      <div className={`${color} ${symbolFontSize} font-bold`}>
        {suitSymbol}
      </div>

      {/* 右下角（倒過來） */}
      <div className={`absolute bottom-0.5 right-0.5 leading-none ${color} ${rankFontSize} font-bold rotate-180`}>
        {isJoker ? (card.rank === 17 ? '大王' : '小王') : RANK_DISPLAY[card.rank]}
      </div>

      {/* 選中標記 */}
      {selected && (
        <div className="absolute -top-2 left-1/2 -translate-x-1/2 bg-yellow-400 text-xs font-bold px-1 rounded">
          ✓
        </div>
      )}
    </div>
  );
}

// 背面的撲克牌（未翻開）
export function CardBack({ small }: { small?: boolean }) {
  const w = small ? 40 : 60;
  const h = small ? 56 : 84;

  return (
    <div
      className="rounded-md border-2 border-blue-800 bg-blue-700 flex items-center justify-center"
      style={{ width: w, height: h, minWidth: w, minHeight: h }}
    >
      {/* 撲克牌背面花紋 */}
      <div className="w-full h-full m-1 bg-blue-900 rounded-sm flex flex-col items-center justify-center gap-0.5 p-1">
        {['♠', '♥', '♣', '♦'].map((s, i) => (
          <span key={i} className={s === '♥' || s === '♦' ? 'text-red-500 text-xs' : 'text-blue-200 text-xs'}>
            {s}
          </span>
        ))}
      </div>
    </div>
  );
}

// 牌堆疊顯示（用於桌上已出的牌）
export function PlayedCards({ cards, small }: { cards: CardType[]; small?: boolean }) {
  if (cards.length === 0) return null;

  return (
    <div className="flex items-center gap-0">
      {cards.map((card, i) => (
        <div
          key={card.id}
          className="relative"
          style={{ marginLeft: i === 0 ? 0 : -(small ? 16 : 24), zIndex: i }}
        >
          <PokerCard card={card} small={small} />
        </div>
      ))}
    </div>
  );
}

// 將 card id 轉成 Card 物件（需要牌組）
export function cardIdToCard(id: string, allCards: CardType[]): CardType | undefined {
  return allCards.find((c) => c.id === id);
}
