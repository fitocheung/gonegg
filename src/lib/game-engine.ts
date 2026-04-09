// ============================================================
// 遊戲狀態引擎（伺服器權威）
// 管理房間狀態、發牌、出牌結算、升級計算
// ============================================================

import type {
  Card,
  ClientRoomState,
  MatchRecord,
  Play,
  PlayerState,
  PlayerStats,
  RecommendationMode,
  RankOrder,
  RoomPhase,
  RoomState,
  Seat,
  ServerMessage,
  Team,
} from './types';
import { SEAT_TO_TEAM } from './types';
import { buildAllDecks, dealCards, findCardById, isWildcard } from './deck';
import { analyzeByIds, canBeat } from './analyzer';

// ---- 發牌 ----

/** 初始化第一局（或升級後重開） */
export function initRound(room: RoomState): void {
  const allCards = buildAllDecks();
  const dealt = dealCards(allCards);

  for (const seat of [0, 1, 2, 3] as Seat[]) {
    const player = room.players[seat];
    if (!player) continue;
    player.handCardIds = dealt[seat].map((c) => c.id);
    player.remaining = 27;
    player.isReady = false;
    player.tributeCardId = undefined;
    player.tributeReceivedId = undefined;
    player.reported = false;
  }

  room.phase = 'PLAYING';
  room.tableTopPlay = null;
  room.lastPlaySeat = null;
  room.passCount = 0;
  room.finishOrder = [];
  room.turnSeat = findFirstPlayer(room);
  room.tributeDonors = [];
}

/** 找出第一個出牌的人（上游的對家先出，或隨機） */
function findFirstPlayer(room: RoomState): Seat {
  // 摜蛋規則：上局的上游（即本局「進貢還牌」的贏家）若在場，則由其對家先出
  // MVP 簡化：默認座位 0 先出
  return 0;
}

// ---- 出牌驗證 ----

export interface PlayResult {
  success: boolean;
  reason?: string;
  play?: Play;
}

/** 驗證玩家出牌是否合法 */
export function validatePlay(
  room: RoomState,
  seat: Seat,
  cardIds: string[]
): PlayResult {
  const player = room.players[seat];
  if (!player) return { success: false, reason: '玩家不存在' };
  if (room.turnSeat !== seat) return { success: false, reason: '還沒輪到你出牌' };
  if (room.phase !== 'PLAYING') return { success: false, reason: '不在出牌階段' };

  // 檢查手牌
  const handSet = new Set(player.handCardIds);
  for (const id of cardIds) {
    if (!handSet.has(id)) return { success: false, reason: '手牌中沒有這張牌' };
  }

  // 建立全牌組 map
  const allCards = buildAllDecks();
  const cardMap = new Map<string, Card>(allCards.map((c) => [c.id, c]));

  // 解析牌型
  const plays = analyzeByIds(cardIds, cardMap, room.level);
  if (plays.length === 0) return { success: false, reason: '選牌無法組成合法牌型' };

  // 取最佳（最大）牌型
  const bestPlay = plays.reduce((a, b) =>
    a.mainRank >= b.mainRank ? a : b
  );

  // 檢查是否可以壓過桌上最大牌
  if (room.tableTopPlay !== null) {
    if (!canBeat(bestPlay, room.tableTopPlay, room.level)) {
      return { success: false, reason: '牌型不夠大，無法壓過桌上最大牌' };
    }
  }

  return { success: true, play: bestPlay };
}

/** 執行一次出牌（更新房間狀態） */
export function executePlay(
  room: RoomState,
  seat: Seat,
  play: Play
): ServerMessage[] {
  const messages: ServerMessage[] = [];
  const player = room.players[seat];
  if (!player) return messages;

  // 從手牌移除
  const cardSet = new Set(play.cardIds);
  player.handCardIds = player.handCardIds.filter((id) => !cardSet.has(id));
  player.remaining = player.handCardIds.length;

  // 報牌檢查
  if (player.remaining <= 10 && !player.reported) {
    player.reported = true;
    messages.push({
      type: 'STATE_SYNC',
      roomState: toClientState(room),
    });
  }

  // 更新桌面
  room.tableTopPlay = play;
  room.lastPlaySeat = seat;
  room.passCount = 0;

  // 檢查是否有人出完了
  if (player.remaining === 0) {
    const order = room.finishOrder.length as RankOrder;
    room.finishOrder.push(seat);
    messages.push({
      type: 'PLAYER_FINISHED',
      seat,
      playerId: player.playerId,
      order,
    });

    // 摜蛋實際上一局在「第 3 人出完」時就可判定第 4 名（下游）
    // 因為最後剩牌者自動為第 4 名，不需要真的把手牌打完。
    if (room.finishOrder.length === 3) {
      const lastSeat = ([0, 1, 2, 3] as Seat[]).find((s) => !room.finishOrder.includes(s));
      if (lastSeat !== undefined) {
        room.finishOrder.push(lastSeat);
        const lastPlayer = room.players[lastSeat];
        if (lastPlayer) {
          messages.push({
            type: 'PLAYER_FINISHED',
            seat: lastSeat,
            playerId: lastPlayer.playerId,
            order: 3,
          });
        }
      }
      return [...messages, ...endRound(room)];
    }

    // 保險：如果 4 人都出完了，結算
    if (room.finishOrder.length === 4) {
      return [...messages, ...endRound(room)];
    }

    // 若有人已經出完，該輪視為結束，由下一位仍在局中的玩家重新領牌。
    // 否則下一家可能被迫「跟已出完玩家的最後一手」，造成體感上像卡住。
    room.tableTopPlay = null;
    room.lastPlaySeat = null;
    room.passCount = 0;

    // 換下一人出牌（不能換到已結束的人）
    room.turnSeat = nextActiveSeat(room, seat);
  } else {
    // 換下一位仍在牌局中的玩家（已出完者自動略過，等同自動 PASS）
    room.turnSeat = nextActiveSeat(room, seat);
  }

  messages.push({
    type: 'TURN_CHANGED',
    turnSeat: room.turnSeat,
  });

  messages.push({
    type: 'PLAY_ACCEPTED',
    playerId: player.playerId,
    seat,
    play,
  });

  messages.push({
    type: 'STATE_SYNC',
    roomState: toClientState(room),
  });

  return messages;
}

/** 執行 PASS */
export function executePass(room: RoomState, seat: Seat): ServerMessage[] {
  const messages: ServerMessage[] = [];
  if (room.turnSeat !== seat) return [{ type: 'ERROR', message: '還沒輪到你' }];
  if (room.tableTopPlay === null) return [{ type: 'ERROR', message: '新一輪不能 pass' }];

  const player = room.players[seat];
  if (!player) return [{ type: 'ERROR', message: '玩家不存在' }];

  room.passCount++;

  const activePlayerCount = ([0, 1, 2, 3] as Seat[]).filter(
    (s) => room.players[s] !== null && !room.finishOrder.includes(s)
  ).length;
  const passThreshold = Math.max(1, activePlayerCount - 1);

  // 其他仍在局內的玩家都 pass，則收輪，並回到最後成功出牌者重新領牌
  if (room.passCount >= passThreshold) {
    const leadSeat = room.lastPlaySeat;
    room.tableTopPlay = null;
    room.passCount = 0;

    if (leadSeat !== null && leadSeat !== undefined && !room.finishOrder.includes(leadSeat)) {
      room.turnSeat = leadSeat;
    } else {
      room.turnSeat = nextActiveSeat(room, seat);
    }
  } else {
    // 尚未收輪，照正常順序輪到下一位仍在局中的玩家
    room.turnSeat = nextActiveSeat(room, seat);
  }

  messages.push({ type: 'PLAYER_PASSED', seat, playerId: player.playerId });
  messages.push({ type: 'TURN_CHANGED', turnSeat: room.turnSeat });
  messages.push({ type: 'STATE_SYNC', roomState: toClientState(room) });

  return messages;
}

// ---- 結算 ----

/** 一局結束，計算升級 */
export function endRound(room: RoomState): ServerMessage[] {
  const messages: ServerMessage[] = [];
  const levelBefore = room.level;

  // 計算名次
  const [first, second, third, fourth] = room.finishOrder;
  const firstTeam = SEAT_TO_TEAM[first];
  const secondTeam = SEAT_TO_TEAM[second];

  // 摜蛋特殊：贏家是上游的對家
  // 真正的上游 = 第一個出完牌的人
  const upstream = first;

  // 結算升級
  const { levelChange, winnerTeam } = calcUpgrade(room.finishOrder);
  room.winnerTeam = winnerTeam;
  room.phase = 'ROUND_END';

  // 進貢還牌
  const donors = findDownstreamDonors(room.finishOrder, room.players);
  if (donors.length > 0) {
    room.phase = 'TRIBUTE';
    room.tributeDonors = donors;
    messages.push({ type: 'TRIBUTE_PHASE', donors });
  }

  const newLevel = Math.min(14, Math.max(2, room.level + levelChange)) as 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9 | 10 | 11 | 12 | 13 | 14;
  room.level = newLevel;
  room.roundCount += 1;
  const record = createMatchRecord(room, levelBefore, levelChange, winnerTeam);
  room.matchHistory = [record, ...room.matchHistory].slice(0, 20);
  updatePlayerStats(room, winnerTeam);

  messages.push({
    type: 'ROUND_FINISHED',
    winnerTeam,
    levelChange,
    newLevel,
  });

  messages.push({ type: 'STATE_SYNC', roomState: toClientState(room) });

  return messages;
}

function createMatchRecord(
  room: RoomState,
  levelBefore: number,
  levelChange: number,
  winnerTeam: Team
): MatchRecord {
  return {
    round: room.roundCount,
    timestamp: Date.now(),
    finishOrder: [...room.finishOrder],
    finishPlayerIds: room.finishOrder.map((seat) => room.players[seat]?.playerId ?? ''),
    winnerTeam,
    levelBefore,
    levelChange,
    newLevel: room.level,
  };
}

export function createEmptyPlayerStats(player: PlayerState): PlayerStats {
  return {
    playerId: player.playerId,
    seat: player.seat,
    team: player.team,
    roundsPlayed: 0,
    wins: 0,
    firstCount: 0,
    secondCount: 0,
    thirdCount: 0,
    fourthCount: 0,
    totalRankScore: 0,
    avgRank: 0,
  };
}

function updatePlayerStats(room: RoomState, winnerTeam: Team): void {
  room.finishOrder.forEach((seat, index) => {
    const player = room.players[seat];
    if (!player) return;

    const existing = room.playerStats[seat] ?? createEmptyPlayerStats(player);
    existing.playerId = player.playerId;
    existing.team = player.team;
    existing.roundsPlayed += 1;
    existing.totalRankScore += index + 1;
    existing.avgRank = Number((existing.totalRankScore / existing.roundsPlayed).toFixed(2));
    if (player.team === winnerTeam) existing.wins += 1;

    if (index === 0) existing.firstCount += 1;
    else if (index === 1) existing.secondCount += 1;
    else if (index === 2) existing.thirdCount += 1;
    else existing.fourthCount += 1;

    room.playerStats[seat] = existing;
  });
}

/** 根據名次計算升級級數 */
function calcUpgrade(order: Seat[]): { levelChange: number; winnerTeam: Team } {
  const [first, second, third, fourth] = order;
  const firstTeam = SEAT_TO_TEAM[first];
  const secondTeam = SEAT_TO_TEAM[second];

  // 計算某隊的最好名次
  const firstRank = order.indexOf(firstTeam === 'A' ? 0 : 1);
  // 雙上游（A 隊 1st + 3rd，B 隊 2nd + 4th）
  // 這裡簡化：同隊兩人名次相加越小越好
  const aRanks = [order.indexOf(0), order.indexOf(2)];
  const bRanks = [order.indexOf(1), order.indexOf(3)];
  const aMin = Math.min(...aRanks);
  const bMin = Math.min(...bRanks);

  // 誰的第一名先出完誰的隊獲勝
  // 根據隊友名次決定升級數
  if (firstTeam === 'A') {
    // A 隊有人拿第一，根據 B 隊隊友名次
    if (order.indexOf(3) === 1) return { levelChange: 3, winnerTeam: 'A' }; // 雙上游
    if (order.indexOf(3) === 2) return { levelChange: 2, winnerTeam: 'A' };
    return { levelChange: 1, winnerTeam: 'A' };
  } else {
    if (order.indexOf(2) === 1) return { levelChange: 3, winnerTeam: 'B' };
    if (order.indexOf(2) === 2) return { levelChange: 2, winnerTeam: 'B' };
    return { levelChange: 1, winnerTeam: 'B' };
  }
}

/** 找出需要進貢的下游玩家 */
function findDownstreamDonors(order: Seat[], players: Record<Seat, PlayerState | null>): Seat[] {
  // 下游（第四名）進貢給上游（第一名）
  const downstream = order[3];
  const upstream = order[0];
  if (SEAT_TO_TEAM[downstream] !== SEAT_TO_TEAM[upstream]) {
    return [downstream];
  }
  return [];
}

/** 進貢：下游玩家選擇要進貢的最大牌 */
export function executeTributeGive(
  room: RoomState,
  seat: Seat,
  cardId: string
): ServerMessage[] {
  const messages: ServerMessage[] = [];
  if (room.phase !== 'TRIBUTE') return [{ type: 'ERROR', message: '不在進貢階段' }];
  if (!room.tributeDonors.includes(seat)) return [{ type: 'ERROR', message: '你不需要進貢' }];

  const player = room.players[seat];
  if (!player || !player.handCardIds.includes(cardId)) {
    return [{ type: 'ERROR', message: '手牌中沒有這張牌' }];
  }

  // 簡化：進貢最大的牌
  player.tributeCardId = cardId;

  messages.push({ type: 'STATE_SYNC', roomState: toClientState(room) });

  // 檢查是否所有人都已進貢
  const allDone = room.tributeDonors.every((s) => room.players[s]?.tributeCardId);
  if (allDone) {
    // 執行還牌
    return [...messages, ...executeTributeReturns(room)];
  }

  return messages;
}

/** 還牌：贏家選擇還什麼牌 */
export function executeTributeReturn(
  room: RoomState,
  seat: Seat,
  cardId: string
): ServerMessage[] {
  const messages: ServerMessage[] = [];

  const player = room.players[seat];
  if (!player || !player.handCardIds.includes(cardId)) {
    return [{ type: 'ERROR', message: '手牌中沒有這張牌' }];
  }

  // 檢查點數不大於 10
  const allCards = buildAllDecks();
  const card = findCardById(cardId, allCards);
  if (!card) return [{ type: 'ERROR', message: '無效的牌' }];
  if (card.rank > 10) {
    return [{ type: 'ERROR', message: '還的牌點數必須不大於 10' }];
  }

  player.tributeReceivedId = cardId;

  messages.push({ type: 'STATE_SYNC', roomState: toClientState(room) });

  // 檢查是否所有人都已還牌
  const donors = room.tributeDonors;
  const allReturned = donors.every((s) => room.players[s]?.tributeReceivedId !== undefined);
  if (allReturned) {
    // 進貢還牌完成，開始下一局
    room.phase = 'PLAYING';
    messages.push({ type: 'STATE_SYNC', roomState: toClientState(room) });
  }

  return messages;
}

/** 執行還牌轉移 */
function executeTributeReturns(room: RoomState): ServerMessage[] {
  const messages: ServerMessage[] = [];

  for (const donorSeat of room.tributeDonors) {
    const donor = room.players[donorSeat];
    const upstreamSeat = room.finishOrder[0];
    const upstream = room.players[upstreamSeat];

    if (!donor || !upstream) continue;

    // 轉移牌
    if (donor.tributeCardId) {
      donor.handCardIds = donor.handCardIds.filter((id) => id !== donor.tributeCardId);
      upstream.handCardIds.push(donor.tributeCardId);
    }
  }

  messages.push({ type: 'STATE_SYNC', roomState: toClientState(room) });

  return messages;
}

// ---- 工具 ----

/** 下一個座位（順時針） */
export function nextSeat(seat: Seat): Seat {
  return ((seat + 1) % 4) as Seat;
}

/** 下一個未結束的玩家座位 */
export function nextActiveSeat(room: RoomState, current: Seat): Seat {
  for (let i = 0; i < 4; i++) {
    const next = nextSeat((current + i) as Seat);
    if (!room.finishOrder.includes(next)) return next;
  }
  return current;
}

/** 轉換成客户端視角的精簡狀態（不含手牌） */
export function toClientState(room: RoomState, forSeat?: Seat): ClientRoomState & { handCardIds?: string[] } {
  const result: ClientRoomState & { handCardIds?: string[] } = {
    roomId: room.roomId,
    phase: room.phase,
    level: room.level,
    turnSeat: room.turnSeat,
    tableTopPlay: room.tableTopPlay,
    lastPlaySeat: room.lastPlaySeat ?? null,
    passCount: room.passCount,
    players: [0, 1, 2, 3].map((seat) => {
      const p = room.players[seat as Seat];
      if (!p) return { seat: seat as Seat, playerId: '', team: 'A' as Team, remaining: 0, isReady: false };
      return {
        seat: p.seat,
        playerId: p.playerId,
        nickname: p.nickname,
        team: p.team,
        remaining: p.remaining,
        isReady: p.isReady,
        isBot: p.isBot,
        isProxyBot: p.isProxyBot,
        isDisconnected: p.isDisconnected,
        botMode: p.botMode,
        reported: p.reported,
      };
    }),
    finishOrder: room.finishOrder,
    roundCount: room.roundCount,
    matchHistory: [...room.matchHistory],
    playerStats: [0, 1, 2, 3].map((seat) => room.playerStats[seat as Seat] ?? null),
    mySeat: forSeat,
  };

  // 如果指定了座位，包含該玩家的手牌
  if (forSeat !== undefined) {
    const player = room.players[forSeat];
    if (player) {
      result.handCardIds = player.handCardIds;
    }
  }

  return result;
}
