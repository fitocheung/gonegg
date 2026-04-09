// ============================================================
// Bot 決策：負責在伺服器端替電腦玩家選擇出牌 / PASS
// ============================================================

import type { Card, Play, RecommendationMode, RoomState, Seat } from './types';
import { analyzeSelection, getWildcards, groupByRank, suggestPlayWithStrategy } from './analyzer';
import { buildAllDecks, isJoker, isWildcard } from './deck';

export type BotDecision =
  | { type: 'PLAY'; cardIds: string[] }
  | { type: 'PASS' };

export function decideBotAction(room: RoomState, seat: Seat): BotDecision {
  const player = room.players[seat];
  if (!player) return { type: 'PASS' };

  const allCards = buildAllDecks();
  const handCards = player.handCardIds
    .map((id) => allCards.find((card) => card.id === id))
    .filter((card): card is Card => Boolean(card));

  const mode = player.botMode ?? 'balanced';

  if (room.tableTopPlay === null) {
    const leadPlay = chooseLeadPlay(handCards, room.level, mode);
    return leadPlay ? { type: 'PLAY', cardIds: leadPlay.cardIds } : { type: 'PASS' };
  }

  const suggestion = suggestPlayWithStrategy(
    handCards,
    room.tableTopPlay,
    room.level,
    {
      mode,
      mySeat: seat,
      lastPlaySeat: room.lastPlaySeat,
      players: [0, 1, 2, 3]
        .map((s) => room.players[s as Seat])
        .filter((p): p is NonNullable<typeof p> => p !== null)
        .map((p) => ({ seat: p.seat, team: p.team, remaining: p.remaining })),
    }
  );

  return suggestion.play
    ? { type: 'PLAY', cardIds: suggestion.play.cardIds }
    : { type: 'PASS' };
}

function chooseLeadPlay(
  handCards: Card[],
  level: number,
  mode: RecommendationMode
): Play | null {
  const endgamePlay = chooseEndgameLead(handCards, level, mode);
  if (endgamePlay) return endgamePlay;

  const grouped = Array.from(
    groupByRank(handCards.filter((card) => !isWildcard(card, level))).entries()
  ).sort((a, b) => a[0] - b[0]);
  const wildcards = getWildcards(handCards, level);

  const priorities: Array<3 | 2 | 1> =
    mode === 'aggressive'
      ? [3, 2, 1]
      : mode === 'balanced'
        ? [2, 1, 3]
        : [1, 2, 3];

  for (const size of priorities) {
    if (size === 1) {
      const single = chooseSmallestSingle(handCards, level);
      if (single) return single;
      continue;
    }

    const sameRank = chooseSameRankLead(grouped, wildcards, size, level);
    if (sameRank) return sameRank;
  }

  return chooseSmallestSingle(handCards, level);
}

function chooseEndgameLead(
  handCards: Card[],
  level: number,
  mode: RecommendationMode
): Play | null {
  if (handCards.length > 5) return null;

  let best: Play | null = null;
  const path: Card[] = [];

  const shouldPrefer = (candidate: Play, current: Play | null): boolean => {
    if (!current) return true;
    if (candidate.length !== current.length) return candidate.length > current.length;
    if (mode === 'aggressive') {
      if (candidate.mainRank !== current.mainRank) return candidate.mainRank > current.mainRank;
    } else {
      if (candidate.mainRank !== current.mainRank) return candidate.mainRank < current.mainRank;
    }
    return candidate.type < current.type;
  };

  const dfs = (start: number) => {
    if (path.length > 0) {
      const plays = analyzeSelection(path, level);
      for (const play of plays) {
        if (shouldPrefer(play, best)) {
          best = play;
        }
      }
    }

    for (let i = start; i < handCards.length; i++) {
      path.push(handCards[i]);
      dfs(i + 1);
      path.pop();
    }
  };

  dfs(0);
  return best;
}

function chooseSmallestSingle(handCards: Card[], level: number): Play | null {
  const sorted = [...handCards].sort((a, b) => {
    if (a.rank !== b.rank) return a.rank - b.rank;
    if (a.suit !== b.suit) return a.suit.localeCompare(b.suit);
    return a.deck - b.deck;
  });

  const preferred =
    sorted.find((card) => !isWildcard(card, level) && !isJoker(card))
    ?? sorted.find((card) => !isJoker(card))
    ?? sorted[0];

  if (!preferred) return null;
  return analyzeSelection([preferred], level)[0] ?? null;
}

function chooseSameRankLead(
  grouped: Array<[number, Card[]]>,
  wildcards: Card[],
  size: 2 | 3,
  level: number
): Play | null {
  for (const [rank, cards] of grouped) {
    const need = size - cards.length;
    if (cards.length >= size) {
      const play = analyzeSelection(cards.slice(0, size), level).find((candidate) => candidate.length === size);
      if (play) return play;
      continue;
    }

    if (rank >= 16) continue;
    if (need <= 0 || need > wildcards.length) continue;

    const selected = [...cards, ...wildcards.slice(0, need)];
    const play = analyzeSelection(selected, level).find((candidate) => candidate.length === size);
    if (play) return play;
  }

  return null;
}