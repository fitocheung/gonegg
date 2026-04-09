// ============================================================
// 摜蛋遊戲核心類型定義
// ============================================================

/** 花色：黑桃 ♠、紅心 ♥、梅花 ♣、方塊 ♦ */
export type Suit = 'spade' | 'heart' | 'club' | 'diamond';

/** 點數：3-10, J=11, Q=12, K=13, A=14, 2=15, 小王=16, 大王=17 */
export type Rank =
  | 3 | 4 | 5 | 6 | 7 | 8 | 9 | 10
  | 11 | 12 | 13 | 14 | 15
  | 16 | 17;

/** 牌的 id：deck(0或1) + suit + rank，共 108 張 */
export interface Card {
  id: string;       // e.g. "0_spade_14" (deck_suit_rank)
  deck: 0 | 1;
  suit: Suit;
  rank: Rank;
}

/** 座位：0=北, 1=東, 2=南, 3=西（北南對家、東西對家） */
export type Seat = 0 | 1 | 2 | 3;

/** 陣營 */
export type Team = 'A' | 'B';

/** 推薦出牌策略模式 */
export type RecommendationMode = 'conservative' | 'balanced' | 'aggressive';

/** 座位 -> 陣營：0,2 = A；1,3 = B */
export const SEAT_TO_TEAM: Record<Seat, Team> = {
  0: 'A', 1: 'B', 2: 'A', 3: 'B',
};

/** 玩家在房間內的狀態 */
export interface PlayerState {
  playerId: string;
  nickname?: string;
  seat: Seat;
  handCardIds: string[];
  remaining: number;
  team: Team;
  isReady: boolean;
  isBot?: boolean;
  isProxyBot?: boolean;
  isDisconnected?: boolean;
  botMode?: RecommendationMode;
  reported?: boolean;   // 是否已報牌
  /** 進貢還牌環節 */
  tributeCardId?: string;
  tributeReceivedId?: string;
}

/** 單局戰績紀錄 */
export interface MatchRecord {
  round: number;
  timestamp: number;
  finishOrder: Seat[];
  finishPlayerIds: string[];
  winnerTeam: Team;
  levelBefore: number;
  levelChange: number;
  newLevel: number;
}

/** 玩家累積統計（房內 session） */
export interface PlayerStats {
  playerId: string;
  seat: Seat;
  team: Team;
  roundsPlayed: number;
  wins: number;
  firstCount: number;
  secondCount: number;
  thirdCount: number;
  fourthCount: number;
  totalRankScore: number;
  avgRank: number;
}

/** 牌型分類 */
export type PlayType =
  | 'pass'
  | 'single'
  | 'pair'
  | 'triplet'
  | 'straight'
  | 'straight_pair'
  | 'straight_triplet'
  | 'triplet_with_pair'
  | 'bomb'
  | 'straight_flush'
  | 'king_bomb';

/** 結算後的名次（0=上游, 3=下游） */
export type RankOrder = 0 | 1 | 2 | 3;

/** 一次出牌的結構化表示 */
export interface Play {
  type: PlayType;
  /** 原始牌 ID 清單 */
  cardIds: string[];
  /** 這手牌的主點數（單牌、對子、三同張的點數；順子/同花順/二連三的最小點數） */
  mainRank: Rank;
  /** 牌張數 */
  length: number;
  /** 炸彈張數（bomb/king_bomb），其他類型為 0 */
  bombSize: number;
  /** 是否含有萬能牌（逢人配）替代 */
  usedWildcards: boolean;
  /** 同花順時記錄花色，普通炸彈為 null */
  flushSuit?: Suit;
  /** 萬能牌實際代替了哪些點數（除大小王外的任意一張） */
  wildcardTargets?: Rank[];
}

/** 推薦出牌結果 */
export interface PlaySuggestion {
  play: Play | null;
  reason: string;
  mode: RecommendationMode;
}

/** 遊戲房間階段 */
export type RoomPhase =
  | 'LOBBY'          // 等待玩家
  | 'DEALING'        // 發牌中
  | 'PLAYING'        // 出牌中
  | 'ROUND_END'      // 本局結算
  | 'TRIBUTE'        // 進貢還牌
  | 'GAME_OVER';     // 整局結束（A 級通關）

/** 房間狀態（伺服器權威） */
export interface RoomState {
  roomId: string;
  phase: RoomPhase;
  /** 當前級數（2-14，對應 2-A） */
  level: 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9 | 10 | 11 | 12 | 13 | 14;
  /** 誰的回合（座位） */
  turnSeat: Seat;
  /** 桌上最大的合法出牌（null = 新一輪） */
  tableTopPlay: Play | null;
  /** 最後一次成功出牌的座位 */
  lastPlaySeat?: Seat | null;
  /** 已經有多少人 pass 了 */
  passCount: number;
  players: Record<Seat, PlayerState | null>;
  /** 完成順序（座位） */
  finishOrder: Seat[];
  /** 本局結束後，上游的隊伍 */
  winnerTeam?: Team;
  /** 每隊當前總分（用於打到 A 的累積） */
  teamScores: Record<Team, number>;
  /** 進貢還牌：下游玩家 id[] */
  tributeDonors: Seat[];
  /** 已完成局數 */
  roundCount: number;
  /** 房內對局歷史 */
  matchHistory: MatchRecord[];
  /** 房內玩家累積統計 */
  playerStats: Record<Seat, PlayerStats | null>;
}

/** 客户端收到的精簡狀態（不含手牌） */
export interface ClientRoomState {
  roomId: string;
  phase: RoomPhase;
  level: 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9 | 10 | 11 | 12 | 13 | 14;
  turnSeat: Seat;
  tableTopPlay: Play | null;
  lastPlaySeat?: Seat | null;
  passCount: number;
  players: Array<{
    seat: Seat;
    playerId: string;
    nickname?: string;
    team: Team;
    remaining: number;
    isReady: boolean;
    isBot?: boolean;
    isProxyBot?: boolean;
    isDisconnected?: boolean;
    botMode?: RecommendationMode;
    reported?: boolean;
  }>;
  finishOrder: Seat[];
  roundCount: number;
  matchHistory: MatchRecord[];
  playerStats: Array<PlayerStats | null>;
  mySeat?: Seat;
}

export interface RoomSummary {
  roomId: string;
  phase: RoomPhase;
  playerCount: number;
  humanCount: number;
  botCount: number;
  canJoin: boolean;
}

/** WebSocket 訊息：客戶端 -> 伺服器 */
export type ClientMessage =
  | { type: 'JOIN_ROOM'; roomId: string; playerId: string; nickname: string }
  | { type: 'LIST_ROOMS'; playerId?: string }
  | { type: 'CREATE_ROOM' }
  | { type: 'READY' }
  | { type: 'ADD_BOT'; mode?: RecommendationMode }
  | { type: 'REMOVE_BOT'; seat: Seat }
  | { type: 'SET_BOT_MODE'; seat: Seat; mode: RecommendationMode }
  | { type: 'PLAY_CARDS'; cardIds: string[] }
  | { type: 'PASS' }
  | { type: 'TRIBUTE_GIVE'; cardId: string }
  | { type: 'TRIBUTE_RETURN'; cardId: string }
  | { type: 'GET_STATE' };

/** WebSocket 訊息：伺服器 -> 客戶端 */
export type ServerMessage =
  | { type: 'JOINED'; seat: Seat; roomState: ClientRoomState; handCardIds: string[] }
  | { type: 'ROOM_LIST'; rooms: RoomSummary[] }
  | { type: 'ROOM_CREATED'; roomId: string }
  | { type: 'PLAYER_JOINED'; seat: Seat; playerId: string; nickname: string; team: Team }
  | { type: 'PLAYER_LEFT'; seat: Seat }
  | { type: 'STATE_SYNC'; roomState: ClientRoomState }
  | { type: 'TURN_CHANGED'; turnSeat: Seat }
  | { type: 'PLAY_ACCEPTED'; playerId: string; seat: Seat; play: Play }
  | { type: 'PLAYER_PASSED'; playerId: string; seat: Seat }
  | { type: 'PLAY_REJECTED'; reason: string }
  | { type: 'PLAYER_FINISHED'; seat: Seat; playerId: string; order: RankOrder }
  | { type: 'ROUND_FINISHED'; winnerTeam: Team; levelChange: number; newLevel: number }
  | { type: 'TRIBUTE_PHASE'; donors: Seat[] }
  | { type: 'ERROR'; message: string }
  | { type: 'HAND_DEALT'; handCardIds: string[]; roomState: ClientRoomState };
