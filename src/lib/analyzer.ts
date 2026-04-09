// ============================================================
// 牌型分析器：解析玩家選牌、判斷合法性、比牌大小
// 核心難點：萬能牌（逢人配）可以代替除大小王外的任意一張牌
// ============================================================

import type { Card, Play, PlaySuggestion, PlayType, Rank, RecommendationMode, Seat, Suit, Team } from './types';
import { isJoker, isWildcard } from './deck';

// ---- 輔助函式 ----

/** 點數比較：true if a > b */
export function rankGT(a: Rank, b: Rank): boolean {
  return a > b;
}

/** 點數 >= 比較 */
export function rankGE(a: Rank, b: Rank): boolean {
  return a >= b;
}

/** 根據點數排序（升冪） */
export function sortByRank(cards: Card[]): Card[] {
  return [...cards].sort((a, b) => a.rank - b.rank);
}

/** 根據點數分組，回傳 Map<rank, Card[]> */
export function groupByRank(cards: Card[]): Map<Rank, Card[]> {
  const map = new Map<Rank, Card[]>();
  for (const c of cards) {
    if (!map.has(c.rank)) map.set(c.rank, []);
    map.get(c.rank)!.push(c);
  }
  return map;
}

/** 根據花色分組 */
export function groupBySuit(cards: Card[]): Map<string, Card[]> {
  const map = new Map<string, Card[]>();
  for (const c of cards) {
    if (!map.has(c.suit)) map.set(c.suit, []);
    map.get(c.suit)!.push(c);
  }
  return map;
}

/** 取得萬能牌（不包含大小王） */
export function getWildcards(cards: Card[], level: number): Card[] {
  return cards.filter((c) => isWildcard(c, level));
}

/** 取得非萬能牌（不含大小王） */
export function getNonWildcards(cards: Card[]): Card[] {
  return cards.filter((c) => !isJoker(c) && !c.id.includes('heart_') === false === false);
}

/** 點數列表轉字串（用於 map key） */
function rankListKey(ranks: Rank[]): string {
  return [...ranks].sort((a, b) => a - b).join(',');
}

// ---- 牌型解析 ----

/**
 * 分析一組已選牌是否可以組成合法牌型
 * 考慮萬能牌替代各種可能性
 *
 * @param selected 玩家選中的牌
 * @param level    當前級數
 * @returns        所有可能的合法 Play，若無合法牌型則回傳空陣列
 */
export function analyzeSelection(selected: Card[], level: number): Play[] {
  if (selected.length === 0) return [];

  const wildcards = getWildcards(selected, level);
  const fixedCards = selected.filter((c) => !isWildcard(c, level));

  const results: Play[] = [];
  const wildCount = wildcards.length; // 只有紅心級牌才是萬能牌，大小王不算

  // ---- 1. 單張 ----
  if (selected.length === 1) {
    const c = selected[0];
    results.push(makePlay('single', selected, c.rank, 1, 0, wildCount > 0));
    return results;
  }

  // ---- 2. 對子：2 張相同點數（萬能牌可替代）----
  if (selected.length === 2) {
    const pairResults = findPairWithWildcards(fixedCards, wildCount, selected);
    results.push(...pairResults);
    return results;
  }

  // ---- 3. 三同張：3 張相同點數 ----
  if (selected.length === 3) {
    const tripletResults = findTripletWithWildcards(fixedCards, wildCount, selected);
    results.push(...tripletResults);
    return results;
  }

  // ---- 4. 炸彈：4+ 張相同點數 ----
  if (selected.length >= 4) {
    const bombResults = findBomb(selected, level);
    results.push(...bombResults);
  }

  // ---- 5. 三帶二（3+2）----
  if (selected.length === 5) {
    const tripletPairResults = findTripletWithPair(selected, level);
    results.push(...tripletPairResults);
  }

  // ---- 6. 順子（五張連續單牌）----
  if (selected.length >= 5) {
    const straightResults = findStraight(selected, level);
    results.push(...straightResults);
  }

  // ---- 7. 同花順（五張同花色順子）----
  if (selected.length >= 5) {
    const sfResults = findStraightFlush(selected, level);
    results.push(...sfResults);
  }

  // ---- 8. 三連對（每連續三對，如 334455）----
  if (selected.length >= 6 && selected.length % 2 === 0) {
    const spResults = findStraightPair(selected, level);
    results.push(...spResults);
  }

  // ---- 9. 二連三（如 333444）----
  if (selected.length === 6) {
    const stResults = findStraightTriplet(selected, level);
    results.push(...stResults);
  }

  return dedupePlays(results);
}

// ---- 具體搜尋函式 ----

/** 找對子（可用萬能牌替代一張） */
function findPairWithWildcards(
  fixedCards: Card[],
  wildCount: number,
  selected: Card[]
): Play[] {
  const results: Play[] = [];
  const groups = groupByRank(fixedCards);

  for (const [rank, cards] of groups) {
    if (cards.length === 2) {
      // 正好一對
      results.push(makePlay('pair', selected, rank, 2, 0, false));
    } else if (cards.length === 1 && wildCount >= 1 && rank < 16) {
      // 一張普通牌 + 一張萬能牌湊成一對（大小王不可被萬能牌補成對子）
      results.push(makePlay('pair', selected, rank, 2, 0, true));
    }
  }

  // 兩張萬能牌湊成一對（找任意一個實際點數）
  if (wildCount >= 2 && fixedCards.length === 0) {
    // 只有萬能牌的情況，取紅心2的點數作為代表
    results.push(makePlay('pair', selected, selected[0]?.rank ?? 2, 2, 0, true));
  }

  return results;
}

/** 找三同張（可用萬能牌替代） */
function findTripletWithWildcards(
  fixedCards: Card[],
  wildCount: number,
  selected: Card[]
): Play[] {
  const results: Play[] = [];
  const groups = groupByRank(fixedCards);

  for (const [rank, cards] of groups) {
    if (cards.length === 3) {
      results.push(makePlay('triplet', selected, rank, 3, 0, false));
    } else if (cards.length === 2 && wildCount >= 1 && rank < 16) {
      results.push(makePlay('triplet', selected, rank, 3, 0, true));
    } else if (cards.length === 1 && wildCount >= 2 && rank < 16) {
      results.push(makePlay('triplet', selected, rank, 3, 0, true));
    }
  }

  // 純萬能牌情況
  if (wildCount >= 3 && fixedCards.length === 0) {
    results.push(makePlay('triplet', selected, selected[0]?.rank ?? 2, 3, 0, true));
  }

  return results;
}

/** 找炸彈（4張或以上相同點數，或含天王炸） */
function findBomb(selected: Card[], level: number): Play[] {
  const results: Play[] = [];

  // 天王炸：4張大小王
  const jokers = selected.filter((c) => isJoker(c));
  if (jokers.length === 4) {
    results.push(makePlay('king_bomb', selected, 17, 4, 4, false));
    return results; // 天王炸最大，不用繼續
  }

  // 含大小王的炸彈（不能算正規定炸彈）
  // 純炸彈：相同點數的牌
  const nonJokers = selected.filter((c) => !isJoker(c));
  const groups = groupByRank(nonJokers);

  for (const [rank, cards] of groups) {
    const totalCount = cards.length;
    // 加上萬能牌
    const wildcards = getWildcards(selected, level);
    const extraWild = wildcards.filter((wc) => {
      // 萬能牌可以變成這個 rank
      return !cards.some((c) => c.id === wc.id);
    });
    const totalBombSize = totalCount + extraWild.length;

    if (totalBombSize >= 4) {
      const usedWild = extraWild.length > 0 || wildcards.length > 0;
      results.push(makePlay('bomb', selected, rank, totalBombSize, totalBombSize, usedWild));
    }
  }

  return results;
}

/** 找三帶二 */
function findTripletWithPair(selected: Card[], level: number): Play[] {
  const results: Play[] = [];
  const groups = groupByRank(selected.filter((c) => !isJoker(c) && !isWildcard(c, level)));
  const wildcards = getWildcards(selected, level);

  // 枚舉三張的 rank 和對子的 rank（可能相同或不同）
  for (const [tripletRank, tripletCards] of groups) {
    for (const [pairRank, pairCards] of groups) {
      // 必須剛好湊成 3+2
      const tripletNeeded = 3 - tripletCards.length;
      const pairNeeded = 2 - pairCards.length;

      if (tripletNeeded < 0 || pairNeeded < 0) continue;

      // 檢查萬能牌是否足夠
      const totalWildNeeded = Math.max(0, tripletNeeded) + Math.max(0, pairNeeded);
      const availableWild = wildcards.length;

      if (availableWild >= totalWildNeeded) {
        results.push(makePlay('triplet_with_pair', selected, tripletRank, 5, 0, totalWildNeeded > 0));
      }
    }
  }

  return results;
}

/** 找順子（5+ 張連續單牌） */
function findStraight(selected: Card[], level: number): Play[] {
  const results: Play[] = [];
  const wildcards = getWildcards(selected, level);
  const wildCount = wildcards.length;

  // 取出非萬能牌、非王牌的點數列表
  const nonJokerCards = selected.filter((c) => !isJoker(c) && !isWildcard(c, level));
  const baseRanks = [...new Set(nonJokerCards.map((c) => c.rank))].sort((a, b) => a - b);

  const needed = 5;
  const minRank = Math.max(3, baseRanks.length > 0 ? baseRanks[0] - wildCount : 3);
  const maxRank = Math.min(15, (baseRanks.length > 0 ? baseRanks[baseRanks.length - 1] + wildCount : 15));

  // 枚舉可能的順子起點
  for (let start = minRank; start <= Math.min(10, maxRank - 4); start++) {
    const straight = [];
    let wildUsed = 0;

    for (let r = start; r < start + 5; r++) {
      if (baseRanks.includes(r as Rank)) {
        straight.push(r as Rank);
      } else if (wildUsed < wildCount) {
        straight.push(r as Rank);
        wildUsed++;
      }
    }

    if (straight.length === 5) {
      const usedWild = wildUsed > 0;
      // 最小點數作為 mainRank
      results.push(makePlay('straight', selected, straight[0] as Rank, 5, 0, usedWild));
    }
  }

  return results;
}

/** 找同花順（5+ 張同花色順子） */
function findStraightFlush(selected: Card[], level: number): Play[] {
  const results: Play[] = [];
  const wildcards = getWildcards(selected, level);
  const wildCount = wildcards.length;

  // 按花色分組
  const bySuit = groupBySuit(selected);
  const suits = ['spade', 'heart', 'club', 'diamond'] as const;

  for (const suit of suits) {
    const suitCards = (bySuit.get(suit) || []).filter(
      (c) => !isJoker(c) && !isWildcard(c, level)
    );
    const baseRanks = [...new Set(suitCards.map((c) => c.rank))].sort((a, b) => a - b);

    if (baseRanks.length + wildCount < 5) continue;

    // 同花順：固定為順子中最低點數
    // 先找普通同花順
    for (let start = 3; start <= 10; start++) {
      const straight = [];
      let wildUsed = 0;

      for (let r = start; r < start + 5; r++) {
        if (baseRanks.includes(r as Rank)) {
          straight.push(r as Rank);
        } else if (wildUsed < wildCount) {
          straight.push(r as Rank);
          wildUsed++;
        }
      }

      if (straight.length === 5) {
        results.push(
          makePlay('straight_flush', selected, straight[0] as Rank, 5, 0, wildUsed > 0, suit)
        );
      }
    }
  }

  return results;
}

/** 找三連對（如 334455，張數 = 2*3 = 6） */
function findStraightPair(selected: Card[], level: number): Play[] {
  const results: Play[] = [];
  const wildcards = getWildcards(selected, level);
  const wildCount = wildcards.length;

  // 三連對最少需要 6 張
  if (selected.length < 6) return results;

  const nonJokerCards = selected.filter((c) => !isJoker(c) && !isWildcard(c, level));
  const baseRanks = [...new Set(nonJokerCards.map((c) => c.rank))].sort((a, b) => a - b);
  const groups = groupByRank(nonJokerCards);

  // 嘗試枚舉起點
  for (let start = 3; start <= 12; start++) {
    const pairs: Rank[] = [];
    let wildUsed = 0;

    for (let i = 0; i < 3; i++) {
      const r = (start + i) as Rank;
      const g = groups.get(r) || [];

      if (g.length >= 2) {
        pairs.push(r);
      } else if (g.length === 1 && wildUsed < wildCount) {
        pairs.push(r);
        wildUsed++;
      } else if (wildUsed + g.length < 2 && wildUsed < wildCount) {
        // 需要更多萬能牌
        const need = 2 - g.length;
        if (wildUsed + need <= wildCount) {
          for (let w = 0; w < need; w++) pairs.push(r);
          wildUsed += need;
        }
      }
    }

    if (pairs.length === 3) {
      results.push(
        makePlay('straight_pair', selected, pairs[0], 6, 0, wildUsed > 0)
      );
    }
  }

  return results;
}

/** 找二連三（如 333444，張數 = 3*2 = 6） */
function findStraightTriplet(selected: Card[], level: number): Play[] {
  const results: Play[] = [];
  const wildcards = getWildcards(selected, level);
  const wildCount = wildcards.length;

  if (selected.length !== 6) return results;

  const nonJokerCards = selected.filter((c) => !isJoker(c) && !isWildcard(c, level));
  const groups = groupByRank(nonJokerCards);

  for (let start = 3; start <= 12; start++) {
    const triplets: Rank[] = [];
    let wildUsed = 0;

    for (let i = 0; i < 2; i++) {
      const r = (start + i) as Rank;
      const g = groups.get(r) || [];

      if (g.length >= 3) {
        triplets.push(r);
      } else if (wildUsed + g.length < 3 && wildUsed < wildCount) {
        const need = 3 - g.length;
        if (wildUsed + need <= wildCount) {
          triplets.push(r);
          wildUsed += need;
        }
      }
    }

    if (triplets.length === 2) {
      results.push(
        makePlay('straight_triplet', selected, triplets[0], 6, 0, wildUsed > 0)
      );
    }
  }

  return results;
}

// ---- 工具函式 ----

function makePlay(
  type: PlayType,
  cardIds: Card[],
  mainRank: Rank,
  length: number,
  bombSize: number,
  usedWildcards: boolean,
  flushSuit?: Suit
): Play {
  return {
    type,
    cardIds: cardIds.map((c) => c.id),
    mainRank,
    length,
    bombSize,
    usedWildcards,
    flushSuit,
  };
}

/** 去除重複的 Play（同一牌型可能有多種萬能牌替代方式） */
function dedupePlays(plays: Play[]): Play[] {
  const seen = new Set<string>();
  return plays.filter((p) => {
    const key = `${p.type}_${p.mainRank}_${p.length}_${p.bombSize}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

// ---- 比牌核心 ----

/**
 * 牌型大小層級（數字越大越大）
 */
const PLAY_TYPE_RANK: Record<PlayType, number> = {
  pass: -1,
  single: 0,
  pair: 0,
  triplet: 0,
  straight: 0,
  straight_pair: 0,
  straight_triplet: 0,
  triplet_with_pair: 0,
  bomb: 1,
  straight_flush: 2,
  king_bomb: 3,
};

/**
 * 比較兩個 Play 的大小（針對同一輪的桌上最大牌）
 * 回傳 true if candidate 可以壓過 tableTop
 */
export function canBeat(candidate: Play, tableTop: Play, level: number): boolean {
  const candType = candidate.type;
  const topType = tableTop.type;

  // 必定能壓過的情況
  if (candType === 'king_bomb') return true;

  // 普通牌型 vs 普通牌型
  if (candType === 'bomb' && topType !== 'bomb' && topType !== 'king_bomb' && topType !== 'straight_flush') {
    return true; // 炸彈可以壓普通牌
  }

  if (candType === 'straight_flush' && topType !== 'straight_flush' && topType !== 'king_bomb') {
    return true; // 同花順可以壓非同花順
  }

  // 同類型比較
  if (candidate.type !== tableTop.type) return false;

  // 張數必須相同（同類同張）
  if (candidate.length !== tableTop.length) return false;

  // 同花順特殊：同花色同張數才能比
  if (candidate.type === 'straight_flush') {
    return candidate.mainRank > tableTop.mainRank;
  }

  // 炸彈特殊：張數多者大，同張數比點數
  if (candidate.type === 'bomb') {
    if (candidate.bombSize !== tableTop.bombSize) {
      return candidate.bombSize > tableTop.bombSize;
    }
    return candidate.mainRank > tableTop.mainRank;
  }

  // 普通牌型：點數大者勝
  return candidate.mainRank > tableTop.mainRank;
}

/**
 * 牌型分數（用於排序/顯示大小參考）
 * 數字越大牌越大
 */
export function playScore(play: Play): number {
  const typeRank = PLAY_TYPE_RANK[play.type];
  const lengthBonus = play.length * 10;
  const rankBonus = (play.mainRank - 3) * 1;
  const bombBonus = play.bombSize * 100;
  return typeRank * 1000 + bombBonus + lengthBonus + rankBonus;
}

/**
 * 從 id 清單和牌組 map 轉換成 Play[]
 */
export function analyzeByIds(
  cardIds: string[],
  cardMap: Map<string, Card>,
  level: number
): Play[] {
  const cards = cardIds
    .map((id) => cardMap.get(id))
    .filter((c): c is Card => c !== undefined);

  if (cards.length === 0) return [];
  return analyzeSelection(cards, level);
}

function updateBestPlay(current: Play | null, candidate: Play): Play {
  if (!current) return candidate;
  if (playScore(candidate) < playScore(current)) return candidate;
  if (playScore(candidate) === playScore(current) && candidate.mainRank < current.mainRank) return candidate;
  return current;
}

function findBestByExactSize(
  handCards: Card[],
  size: number,
  tableTop: Play,
  level: number
): Play | null {
  if (size <= 0 || size > handCards.length) return null;

  let best: Play | null = null;
  const path: Card[] = [];

  const dfs = (start: number): void => {
    if (path.length === size) {
      const plays = analyzeSelection(path, level);
      for (const play of plays) {
        if (canBeat(play, tableTop, level)) {
          best = updateBestPlay(best, play);
        }
      }
      return;
    }

    const remainingNeeded = size - path.length;
    for (let i = start; i <= handCards.length - remainingNeeded; i++) {
      path.push(handCards[i]);
      dfs(i + 1);
      path.pop();
    }
  };

  dfs(0);
  return best;
}

function findBestBombLikePlay(
  handCards: Card[],
  tableTop: Play,
  level: number
): Play | null {
  let best: Play | null = null;

  // 先找天然炸彈（同點數 4 張以上）
  const grouped = groupByRank(handCards.filter((card) => !isJoker(card)));
  for (const cards of grouped.values()) {
    if (cards.length < 4) continue;
    for (let size = 4; size <= cards.length; size++) {
      const subset = cards.slice(0, size);
      const plays = analyzeSelection(subset, level);
      for (const play of plays) {
        if (canBeat(play, tableTop, level)) {
          best = updateBestPlay(best, play);
        }
      }
    }
  }

  // 再補找 4~6 張組合，支援萬能牌 / 同花順 / 小型炸彈推薦
  for (const size of [4, 5, 6]) {
    const found = findBestByExactSize(handCards, size, tableTop, level);
    if (found) {
      best = updateBestPlay(best, found);
    }
  }

  return best;
}

/**
 * 從手牌中推薦一手「可壓過桌面」的牌。
 * MVP 策略：優先找同張數同類型最小可贏牌；若沒有，再找炸彈 / 同花順 / 王炸。
 */
export function suggestPlayFromHand(
  handCards: Card[],
  tableTop: Play | null,
  level: number
): Play | null {
  if (!tableTop || handCards.length === 0) return null;

  // 優先找同張數可贏牌
  const sameSizeBest = findBestByExactSize(handCards, tableTop.length, tableTop, level);
  if (sameSizeBest) return sameSizeBest;

  // 若沒有，再找炸彈 / 同花順 / 王炸等特殊牌
  return findBestBombLikePlay(handCards, tableTop, level);
}

interface SuggestPlayOptions {
  mode: RecommendationMode;
  mySeat: Seat;
  lastPlaySeat?: Seat | null;
  players: Array<{ seat: Seat; team: Team; remaining: number }>;
}

function isTeammate(mySeat: Seat, otherSeat: Seat): boolean {
  return (mySeat % 2) === (otherSeat % 2);
}

function getRemainingAfterPlay(handCards: Card[], play: Play | null): number {
  if (!play) return handCards.length;
  return handCards.length - play.cardIds.length;
}

function smallestOpponentRemaining(options: SuggestPlayOptions): number {
  return Math.min(
    ...options.players
      .filter((player) => !isTeammate(options.mySeat, player.seat))
      .map((player) => player.remaining)
  );
}

function teammateRemaining(options: SuggestPlayOptions): number {
  const teammate = options.players.find(
    (player) => player.seat !== options.mySeat && isTeammate(options.mySeat, player.seat)
  );
  return teammate?.remaining ?? 99;
}

/**
 * 進階推薦：支援保守 / 平衡 / 激進模式，並附帶推薦原因。
 */
export function suggestPlayWithStrategy(
  handCards: Card[],
  tableTop: Play | null,
  level: number,
  options: SuggestPlayOptions
): PlaySuggestion {
  if (!tableTop || handCards.length === 0) {
    return {
      play: null,
      reason: '目前是新一輪，沒有需要壓制的桌面牌型。',
      mode: options.mode,
    };
  }

  const sameSizeBest = findBestByExactSize(handCards, tableTop.length, tableTop, level);
  const bombLikeBest = findBestBombLikePlay(handCards, tableTop, level);
  const opponentDanger = smallestOpponentRemaining(options) <= 3;
  const teammateClose = teammateRemaining(options) <= 3;
  const selfEndgame = handCards.length <= 5;
  const teammateOnTop = options.lastPlaySeat !== null && options.lastPlaySeat !== undefined && isTeammate(options.mySeat, options.lastPlaySeat);
  const finishNowWithSame = getRemainingAfterPlay(handCards, sameSizeBest) === 0;
  const finishNowWithBomb = getRemainingAfterPlay(handCards, bombLikeBest) === 0;
  const finishingPlay = finishNowWithSame ? sameSizeBest : finishNowWithBomb ? bombLikeBest : null;

  if (options.mode === 'conservative') {
    if (selfEndgame && finishingPlay) {
      return {
        play: finishingPlay,
        reason: '已進入終局收官階段，保守模式也建議直接走完這手。',
        mode: options.mode,
      };
    }
    if (teammateOnTop && teammateClose) {
      return { play: null, reason: '隊友正在控場，保守模式建議先保牌，不主動蓋過隊友。', mode: options.mode };
    }
    if (sameSizeBest) {
      return { play: sameSizeBest, reason: '推薦最小可壓牌型，盡量不拆炸彈與關鍵牌。', mode: options.mode };
    }
    if (opponentDanger && bombLikeBest) {
      return { play: bombLikeBest, reason: '對手接近出完，雖然是保守模式，仍建議用炸彈級牌型攔截。', mode: options.mode };
    }
    if (bombLikeBest) {
      return { play: null, reason: '目前只有炸彈級牌型可壓，保守模式建議保留炸彈。', mode: options.mode };
    }
    return { play: null, reason: '手上沒有能壓過桌面的牌型。', mode: options.mode };
  }

  if (options.mode === 'balanced') {
    if (selfEndgame && finishingPlay) {
      return {
        play: finishingPlay,
        reason: '已進入終局手數，平衡模式建議優先選擇可直接收官的牌。',
        mode: options.mode,
      };
    }
    if (teammateOnTop && teammateClose && !finishNowWithSame && !finishNowWithBomb) {
      return { play: null, reason: '隊友已接近出完，平衡模式建議讓隊友維持優勢。', mode: options.mode };
    }
    if (sameSizeBest) {
      return { play: sameSizeBest, reason: opponentDanger ? '用最小可壓牌型先守住回合，同時保留更大的後手。' : '推薦最小可壓牌型，兼顧保牌與回合控制。', mode: options.mode };
    }
    if (opponentDanger && bombLikeBest) {
      return { play: bombLikeBest, reason: '對手快出完了，平衡模式建議使用炸彈級牌型阻斷。', mode: options.mode };
    }
    if (bombLikeBest && finishNowWithBomb) {
      return { play: bombLikeBest, reason: '這手可直接走完，平衡模式建議立即出掉。', mode: options.mode };
    }
    return { play: null, reason: bombLikeBest ? '僅剩炸彈級牌型可壓，平衡模式暫不建議浪費大牌。' : '手上沒有能壓過桌面的牌型。', mode: options.mode };
  }

  // aggressive
  if (selfEndgame && finishingPlay) {
    return {
      play: finishingPlay,
      reason: '終局收官階段，激進模式優先直接打出可出完的牌型。',
      mode: options.mode,
    };
  }
  if (teammateOnTop && teammateClose && !finishNowWithSame && !finishNowWithBomb && !opponentDanger) {
    return { play: null, reason: '隊友控場且接近出完，激進模式也不建議搶走隊友的上手機會。', mode: options.mode };
  }
  if (opponentDanger && bombLikeBest) {
    return { play: bombLikeBest, reason: '對手接近出完，激進模式建議直接用炸彈級牌型奪回主導權。', mode: options.mode };
  }
  if (sameSizeBest) {
    return { play: sameSizeBest, reason: finishNowWithSame ? '這手可以直接出完，激進模式建議立即拍出。' : '推薦可壓過桌面的牌型，主動搶回出牌權。', mode: options.mode };
  }
  if (bombLikeBest) {
    return { play: bombLikeBest, reason: '雖然需要動用炸彈級牌型，但激進模式傾向優先搶回節奏。', mode: options.mode };
  }
  return { play: null, reason: '手上沒有能壓過桌面的牌型。', mode: options.mode };
}
