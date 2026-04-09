// ============================================================
// 摜蛋 WebSocket 伺服器（記憶體房間管理）
// 部署時可替換成 Cloudflare Durable Objects
// ============================================================

import type { ClientMessage, RecommendationMode, RoomState, RoomSummary, Seat, PlayerState, ServerMessage } from './types';
import { SEAT_TO_TEAM } from './types';
import { decideBotAction } from './bot-engine';
import {
  createEmptyPlayerStats,
  initRound,
  validatePlay,
  executePlay,
  executePass,
  executeTributeGive,
  executeTributeReturn,
  toClientState,
} from './game-engine';

interface ConnectedClient {
  ws: import('ws').WebSocket;
  playerId: string;
  roomId: string;
  seat?: Seat;
}

const rooms = new Map<string, RoomState>();
const clients = new Map<string, ConnectedClient>();
const playerRooms = new Map<string, string>(); // playerId -> roomId

// ---- 房間工廠 ----

function createRoom(roomId: string): RoomState {
  return {
    roomId,
    phase: 'LOBBY',
    level: 2,
    turnSeat: 0,
    tableTopPlay: null,
    lastPlaySeat: null,
    passCount: 0,
    players: { 0: null, 1: null, 2: null, 3: null },
    finishOrder: [],
    teamScores: { A: 0, B: 0 },
    tributeDonors: [],
    roundCount: 0,
    matchHistory: [],
    playerStats: { 0: null, 1: null, 2: null, 3: null },
  };
}

function generateRoomId(): string {
  let roomId = '';
  do {
    roomId = Math.random().toString(36).substring(2, 6).toUpperCase();
  } while (rooms.has(roomId));
  return roomId;
}

function findEmptySeat(room: RoomState): Seat | null {
  for (const seat of [0, 1, 2, 3] as Seat[]) {
    if (!room.players[seat]) return seat;
  }
  return null;
}

function buildRoomSummary(room: RoomState, playerId?: string): RoomSummary {
  const occupiedPlayers = ([0, 1, 2, 3] as Seat[])
    .map((seat) => room.players[seat])
    .filter((player): player is PlayerState => player !== null);

  const humanCount = occupiedPlayers.filter((player) => !player.isBot).length;
  const botCount = occupiedPlayers.filter((player) => !!player.isBot).length;
  const alreadyInRoom = playerId ? findSeatByPlayerId(room, playerId) !== null : false;

  return {
    roomId: room.roomId,
    phase: room.phase,
    playerCount: occupiedPlayers.length,
    humanCount,
    botCount,
    canJoin: alreadyInRoom || (room.phase === 'LOBBY' && findEmptySeat(room) !== null),
  };
}

function getRoomSummaries(playerId?: string): RoomSummary[] {
  return Array.from(rooms.values())
    .map((room) => buildRoomSummary(room, playerId))
    .filter((room) => room.playerCount > 0)
    .sort((a, b) => a.roomId.localeCompare(b.roomId));
}

function hasConnectedHumanClientInRoom(roomId: string): boolean {
  for (const client of clients.values()) {
    if (client.roomId === roomId && client.seat !== undefined) {
      return true;
    }
  }
  return false;
}

function broadcast(room: RoomState, message: ServerMessage, excludeSeat?: Seat): void {
  for (const client of clients.values()) {
    if (client.roomId !== room.roomId) continue;
    if (excludeSeat !== undefined && client.seat === excludeSeat) continue;
    try {
      client.ws.send(JSON.stringify(message));
    } catch {}
  }
}

function sendTo(ws: import('ws').WebSocket, message: ServerMessage): void {
  try {
    ws.send(JSON.stringify(message));
  } catch {}
}

function sendRoomList(client: ConnectedClient): void {
  sendTo(client.ws, {
    type: 'ROOM_LIST',
    rooms: getRoomSummaries(client.playerId),
  });
}

function broadcastLobbyRoomLists(): void {
  for (const client of clients.values()) {
    if (client.roomId) continue;
    sendRoomList(client);
  }
}

/** 把目前回合的手牌單播給每位玩家 */
function sendHandsToAll(room: RoomState): void {
  for (const seat of [0, 1, 2, 3] as Seat[]) {
    const p = room.players[seat];
    if (!p) continue;
    const targetClient = clients.get(p.playerId);
    if (!targetClient) continue;
    const stateWithHand = toClientState(room, seat);
    sendTo(targetClient.ws, {
      type: 'HAND_DEALT',
      handCardIds: p.handCardIds,
      roomState: stateWithHand,
    });
  }
}

function broadcastMessages(room: RoomState, messages: ServerMessage[]): void {
  for (const msg of messages) {
    broadcast(room, msg);
  }
}

function maybeStartRound(room: RoomState): void {
  const allReady = [0, 1, 2, 3].every((s) => room.players[s as Seat]?.isReady);
  if (allReady && room.phase === 'LOBBY') {
    initRound(room);
    broadcast(room, { type: 'STATE_SYNC', roomState: toClientState(room) });
    sendHandsToAll(room);
    broadcastLobbyRoomLists();
    runBotTurns(room);
  }
}

function createBotPlayerId(seat: Seat): string {
  return `BOT-${seat + 1}`;
}

function findSeatByPlayerId(room: RoomState, playerId: string): Seat | null {
  for (const seat of [0, 1, 2, 3] as Seat[]) {
    if (room.players[seat]?.playerId === playerId) {
      return seat;
    }
  }
  return null;
}

function isHumanOwnedSeat(player: PlayerState | null | undefined): boolean {
  return Boolean(player && (!player.isBot || player.isProxyBot === true));
}

function runBotTurns(room: RoomState): void {
  let guard = 0;

  while (room.phase === 'PLAYING' && guard < 50) {
    const seat = room.turnSeat;
    const player = room.players[seat];

    if (!player?.isBot) return;
    guard += 1;

    const decision = decideBotAction(room, seat);

    if (decision.type === 'PLAY') {
      const result = validatePlay(room, seat, decision.cardIds);
      if (result.success && result.play) {
        const messages = executePlay(room, seat, result.play);
        broadcastMessages(room, messages);

        const roundFinished = messages.some((m) => m.type === 'ROUND_FINISHED');
        if (roundFinished) {
          initRound(room);
          broadcast(room, { type: 'STATE_SYNC', roomState: toClientState(room) });
          sendHandsToAll(room);
        }
        continue;
      }
    }

    if (room.tableTopPlay !== null) {
      const messages = executePass(room, seat);
      broadcastMessages(room, messages);
      continue;
    }

    return;
  }
}

// ---- 訊息處理 ----

export function handleMessage(client: ConnectedClient, raw: string): void {
  let msg: ClientMessage;
  try {
    msg = JSON.parse(raw);
  } catch {
    sendTo(client.ws, { type: 'ERROR', message: 'Invalid JSON' });
    return;
  }

  switch (msg.type) {
    case 'LIST_ROOMS':
      handleListRooms(client, msg.playerId);
      break;
    case 'CREATE_ROOM':
      handleCreateRoom(client);
      break;
    case 'JOIN_ROOM':
      handleJoin(client, msg.roomId, msg.playerId, msg.nickname);
      break;
    case 'READY':
      handleReady(client);
      break;
    case 'ADD_BOT':
      handleAddBot(client, msg.mode);
      break;
    case 'REMOVE_BOT':
      handleRemoveBot(client, msg.seat);
      break;
    case 'SET_BOT_MODE':
      handleSetBotMode(client, msg.seat, msg.mode);
      break;
    case 'PLAY_CARDS':
      handlePlay(client, msg.cardIds);
      break;
    case 'PASS':
      handlePass(client);
      break;
    case 'TRIBUTE_GIVE':
      handleTributeGive(client, msg.cardId);
      break;
    case 'TRIBUTE_RETURN':
      handleTributeReturn(client, msg.cardId);
      break;
    case 'GET_STATE':
      handleGetState(client);
      break;
  }
}

function handleListRooms(client: ConnectedClient, playerId?: string): void {
  if (playerId && !client.roomId && client.playerId !== playerId) {
    clients.delete(client.playerId);
    client.playerId = playerId;
    clients.set(playerId, client);
  }

  sendTo(client.ws, {
    type: 'ROOM_LIST',
    rooms: getRoomSummaries(playerId ?? client.playerId),
  });
}

function handleCreateRoom(client: ConnectedClient): void {
  sendTo(client.ws, {
    type: 'ROOM_CREATED',
    roomId: generateRoomId(),
  });
}

function handleJoin(client: ConnectedClient, roomId: string, playerId: string, nickname: string): void {
  // 重要：JOIN_ROOM 的 playerId 才是客戶端真正身份。
  // registerClient 時先放的是臨時 ID，這裡必須把 clients map 的 key 重新綁定，
  // 否則後續 clients.get(p.playerId) 會找不到，導致 HAND_DEALT 無法送達。
  const tempId = client.playerId;
  if (tempId !== playerId) {
    clients.delete(tempId);
  }
  client.playerId = playerId;
  clients.set(playerId, client);
  client.roomId = roomId;

  let room = rooms.get(roomId);
  if (!room) {
    room = createRoom(roomId);
    rooms.set(roomId, room);
  }

  // 防止殘留 phase：若房間沒有任何玩家，強制重置為 LOBBY
  const hasAnyPlayer = [0, 1, 2, 3].some((s) => room!.players[s as Seat] !== null);
  if (!hasAnyPlayer) {
    room.phase = 'LOBBY';
    room.tableTopPlay = null;
    room.passCount = 0;
    room.finishOrder = [];
    room.tributeDonors = [];
    room.winnerTeam = undefined;
    for (const s of [0, 1, 2, 3] as Seat[]) {
      if (room.players[s]) {
        room.players[s]!.isReady = false;
        room.players[s]!.handCardIds = [];
        room.players[s]!.remaining = 0;
      }
    }
  }

  // 防呆：若 phase=PLAYING 但四家 remaining 全為 0（殘留局），也重置為 LOBBY
  if (room.phase === 'PLAYING') {
    const allRemaining = [0, 1, 2, 3].map((s) => room!.players[s as Seat]?.remaining ?? 0);
    if (allRemaining.every((r) => r === 0)) {
      room.phase = 'LOBBY';
      room.tableTopPlay = null;
      room.passCount = 0;
      room.finishOrder = [];
      room.tributeDonors = [];
      room.winnerTeam = undefined;
    }
  }

  const existingSeat = findSeatByPlayerId(room, playerId);
  if (existingSeat !== null) {
    const player = room.players[existingSeat];
    if (!player) {
      sendTo(client.ws, { type: 'ERROR', message: '找不到原本的玩家座位' });
      return;
    }

    client.seat = existingSeat;
    player.nickname = nickname;
    player.isBot = false;
    player.isProxyBot = false;
    player.isDisconnected = false;
    playerRooms.set(playerId, roomId);

    const myState = toClientState(room, existingSeat);
    sendTo(client.ws, {
      type: 'JOINED',
      seat: existingSeat,
      roomState: myState,
      handCardIds: player.handCardIds,
    });

    broadcast(room, { type: 'STATE_SYNC', roomState: toClientState(room) });
    broadcastLobbyRoomLists();
    if (room.phase === 'PLAYING') {
      runBotTurns(room);
    }
    return;
  }

  const seat = findEmptySeat(room);
  if (seat === null) {
    sendTo(client.ws, { type: 'ERROR', message: '房間已滿' });
    return;
  }

  client.seat = seat;
  room.players[seat] = {
    playerId,
    nickname,
    seat,
    handCardIds: [],
    remaining: 0,
    team: SEAT_TO_TEAM[seat],
    isReady: false,
  };
  room.playerStats[seat] = createEmptyPlayerStats(room.players[seat]!);

  playerRooms.set(playerId, roomId);

  // 告訴加入者（包含手牌）
  const myState = toClientState(room, seat);
  sendTo(client.ws, { type: 'JOINED', seat, roomState: myState, handCardIds: room.players[seat]?.handCardIds ?? [] });

  // 廣播給其他人
  broadcast(room, {
    type: 'PLAYER_JOINED',
    seat,
    playerId,
    nickname,
    team: SEAT_TO_TEAM[seat],
  }, seat);

  // 同步房間狀態給所有人
  broadcast(room, { type: 'STATE_SYNC', roomState: toClientState(room) });
  broadcastLobbyRoomLists();
}

function handleReady(client: ConnectedClient): void {
  const room = rooms.get(client.roomId);
  if (!room || client.seat === undefined) return;

  const player = room.players[client.seat];
  if (!player) return;

  player.isReady = true;

  // 廣播
  broadcast(room, { type: 'STATE_SYNC', roomState: toClientState(room) });
  maybeStartRound(room);
}

function handleAddBot(client: ConnectedClient, mode: RecommendationMode = 'balanced'): void {
  const room = rooms.get(client.roomId);
  if (!room || client.seat === undefined) return;
  if (room.phase !== 'LOBBY') {
    sendTo(client.ws, { type: 'ERROR', message: '只能在大廳加入 Bot' });
    return;
  }

  const seat = findEmptySeat(room);
  if (seat === null) {
    sendTo(client.ws, { type: 'ERROR', message: '房間已滿，無法再加入 Bot' });
    return;
  }

  room.players[seat] = {
    playerId: createBotPlayerId(seat),
    seat,
    handCardIds: [],
    remaining: 0,
    team: SEAT_TO_TEAM[seat],
    isReady: true,
    isBot: true,
    botMode: mode,
  };
  room.playerStats[seat] = createEmptyPlayerStats(room.players[seat]!);

  broadcast(room, { type: 'STATE_SYNC', roomState: toClientState(room) });
  broadcastLobbyRoomLists();
  maybeStartRound(room);
}

function handleRemoveBot(client: ConnectedClient, seat: Seat): void {
  const room = rooms.get(client.roomId);
  if (!room || client.seat === undefined) return;
  if (room.phase !== 'LOBBY') {
    sendTo(client.ws, { type: 'ERROR', message: '只能在大廳移除 Bot' });
    return;
  }

  const player = room.players[seat];
  if (!player?.isBot || player.isProxyBot) {
    sendTo(client.ws, { type: 'ERROR', message: '指定座位不是 Bot' });
    return;
  }

  room.players[seat] = null;
  room.playerStats[seat] = null;
  broadcast(room, { type: 'STATE_SYNC', roomState: toClientState(room) });
  broadcastLobbyRoomLists();
}

function handleSetBotMode(client: ConnectedClient, seat: Seat, mode: RecommendationMode): void {
  const room = rooms.get(client.roomId);
  if (!room || client.seat === undefined) return;

  const player = room.players[seat];
  if (!player?.isBot) {
    sendTo(client.ws, { type: 'ERROR', message: '指定座位不是 Bot' });
    return;
  }

  player.botMode = mode;
  broadcast(room, { type: 'STATE_SYNC', roomState: toClientState(room) });
}

function handlePlay(client: ConnectedClient, cardIds: string[]): void {
  const room = rooms.get(client.roomId);
  if (!room || client.seat === undefined) return;

  const result = validatePlay(room, client.seat, cardIds);
  if (!result.success || !result.play) {
    sendTo(client.ws, { type: 'PLAY_REJECTED', reason: result.reason ?? 'Unknown error' });
    return;
  }

  const messages = executePlay(room, client.seat, result.play);

  // 廣播所有相關訊息
  broadcastMessages(room, messages);

  // 一局結束後自動開新局（MVP）
  const roundFinished = messages.some((m) => m.type === 'ROUND_FINISHED');
  if (roundFinished) {
    initRound(room);
    broadcast(room, { type: 'STATE_SYNC', roomState: toClientState(room) });
    sendHandsToAll(room);
  }

  runBotTurns(room);
}

function handlePass(client: ConnectedClient): void {
  const room = rooms.get(client.roomId);
  if (!room || client.seat === undefined) return;

  const messages = executePass(room, client.seat);
  broadcastMessages(room, messages);
  runBotTurns(room);
}

function handleTributeGive(client: ConnectedClient, cardId: string): void {
  const room = rooms.get(client.roomId);
  if (!room || client.seat === undefined) return;

  const messages = executeTributeGive(room, client.seat, cardId);
  for (const msg of messages) {
    broadcast(room, msg);
  }
}

function handleTributeReturn(client: ConnectedClient, cardId: string): void {
  const room = rooms.get(client.roomId);
  if (!room || client.seat === undefined) return;

  const messages = executeTributeReturn(room, client.seat, cardId);
  for (const msg of messages) {
    broadcast(room, msg);
  }
}

function handleGetState(client: ConnectedClient): void {
  const room = rooms.get(client.roomId);
  if (!room) return;

  const state = toClientState(room);
  if (client.seat !== undefined) state.mySeat = client.seat;
  sendTo(client.ws, { type: 'STATE_SYNC', roomState: state });
}

export function onClose(client: ConnectedClient): void {
  const currentClient = clients.get(client.playerId);
  if (currentClient && currentClient !== client) {
    return;
  }

  clients.delete(client.playerId);

  if (!client.roomId || client.seat === undefined) return;

  const room = rooms.get(client.roomId);
  if (!room) return;

  const player = room.players[client.seat];
  if (!player) return;

  const hasOtherConnectedHuman = hasConnectedHumanClientInRoom(client.roomId);
  const shouldProxyTakeover = !player.isBot && room.phase !== 'LOBBY' && hasOtherConnectedHuman;
  if (shouldProxyTakeover) {
    player.isDisconnected = true;
    player.isProxyBot = true;
    player.isBot = true;
    player.botMode = player.botMode ?? 'balanced';

    broadcast(room, { type: 'STATE_SYNC', roomState: toClientState(room) });

    if (room.phase === 'PLAYING') {
      runBotTurns(room);
    }
    broadcastLobbyRoomLists();
    return;
  }

  // 標記玩家離開
  room.players[client.seat] = null;
  room.playerStats[client.seat] = null;
  playerRooms.delete(client.playerId);

  broadcast(room, { type: 'PLAYER_LEFT', seat: client.seat });
  broadcast(room, { type: 'STATE_SYNC', roomState: toClientState(room) });

  // 若房間空了，直接刪除避免殘留狀態
  const remaining = [0, 1, 2, 3].filter((s) => room.players[s as Seat] !== null);
  const hasConnectedHuman = hasConnectedHumanClientInRoom(client.roomId);
  if (remaining.length === 0 || !hasConnectedHuman) {
    rooms.delete(client.roomId);
  }

  broadcastLobbyRoomLists();
}

export function registerClient(ws: import('ws').WebSocket, playerId: string): ConnectedClient {
  const client: ConnectedClient = { ws, playerId, roomId: '' };
  clients.set(playerId, client);
  return client;
}

/** 啟動時調用：清空所有殘留房間，確保每次都是乾淨狀態 */
export function resetAllRooms(): void {
  rooms.clear();
  clients.clear();
  playerRooms.clear();
  console.log('[server] All rooms reset — clean state on startup');
}
