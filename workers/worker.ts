// @ts-nocheck

import { decideBotAction } from '../src/lib/bot-engine';
import {
  createEmptyPlayerStats,
  executePass,
  executePlay,
  executeTributeGive,
  executeTributeReturn,
  initRound,
  toClientState,
  validatePlay,
} from '../src/lib/game-engine';
import { SEAT_TO_TEAM } from '../src/lib/types';

const SEATS = [0, 1, 2, 3];
const textDecoder = new TextDecoder();

function shortId() {
  return crypto.randomUUID().replace(/-/g, '').slice(0, 8);
}

function createRoom(roomId) {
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

function generateRoomId(existingRooms) {
  let roomId = '';
  do {
    roomId = Math.random().toString(36).substring(2, 6).toUpperCase();
  } while (existingRooms.has(roomId));
  return roomId;
}

function findEmptySeat(room) {
  for (const seat of SEATS) {
    if (!room.players[seat]) return seat;
  }
  return null;
}

function findSeatByPlayerId(room, playerId) {
  for (const seat of SEATS) {
    if (room.players[seat]?.playerId === playerId) {
      return seat;
    }
  }
  return null;
}

function createBotPlayerId(seat) {
  return `BOT-${seat + 1}`;
}

function isHumanOwnedSeat(player) {
  return Boolean(player && (!player.isBot || player.isProxyBot === true));
}

function buildRoomSummary(room, playerId) {
  const occupiedPlayers = SEATS
    .map((seat) => room.players[seat])
    .filter((player) => player !== null);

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

export class GameServerDurableObject {
  constructor(ctx, env) {
    this.ctx = ctx;
    this.env = env;
    this.rooms = new Map();
    this.clients = new Map();
    this.ready = new Promise((resolve, reject) => {
      ctx.blockConcurrencyWhile(async () => {
        try {
          const storedRooms = await ctx.storage.get('rooms');
          this.rooms = new Map(storedRooms ?? []);

          for (const ws of ctx.getWebSockets()) {
            const attachment = ws.deserializeAttachment?.() ?? null;
            if (attachment?.playerId) {
              this.clients.set(ws, attachment);
            }
          }
          resolve(undefined);
        } catch (error) {
          reject(error);
          throw error;
        }
      });
    });
  }

  async fetch(request) {
    await this.ready;

    const upgrade = request.headers.get('Upgrade');
    if (upgrade?.toLowerCase() !== 'websocket') {
      return new Response('Gonegg Durable Object is running. Use WebSocket upgrade.', {
        headers: { 'content-type': 'text/plain; charset=utf-8' },
      });
    }

    const pair = new WebSocketPair();
    const client = pair[0];
    const server = pair[1];

    this.ctx.acceptWebSocket(server);
    const initialClient = { playerId: shortId(), roomId: '', seat: undefined };
    server.serializeAttachment?.(initialClient);
    this.clients.set(server, initialClient);

    return new Response(null, {
      status: 101,
      webSocket: client,
    });
  }

  async persistRooms() {
    await this.ctx.storage.put('rooms', Array.from(this.rooms.entries()));
  }

  getClient(ws) {
    return this.clients.get(ws) ?? ws.deserializeAttachment?.() ?? null;
  }

  setClient(ws, nextClient) {
    this.clients.set(ws, nextClient);
    ws.serializeAttachment?.(nextClient);
    return nextClient;
  }

  sendTo(ws, message) {
    try {
      ws.send(JSON.stringify(message));
    } catch {}
  }

  getRoomSummaries(playerId) {
    return Array.from(this.rooms.values())
      .map((room) => buildRoomSummary(room, playerId))
      .filter((room) => room.playerCount > 0)
      .sort((a, b) => a.roomId.localeCompare(b.roomId));
  }

  sendRoomList(ws, playerId) {
    this.sendTo(ws, {
      type: 'ROOM_LIST',
      rooms: this.getRoomSummaries(playerId),
    });
  }

  hasConnectedHumanClientInRoom(roomId) {
    for (const [, client] of this.clients) {
      if (client.roomId === roomId && client.seat !== undefined) {
        return true;
      }
    }
    return false;
  }

  broadcastLobbyRoomLists() {
    for (const [ws, client] of this.clients) {
      if (client.roomId) continue;
      this.sendRoomList(ws, client.playerId);
    }
  }

  broadcast(room, message, excludeSeat) {
    for (const [ws, client] of this.clients) {
      if (client.roomId !== room.roomId) continue;
      if (excludeSeat !== undefined && client.seat === excludeSeat) continue;
      this.sendTo(ws, message);
    }
  }

  broadcastMessages(room, messages) {
    for (const message of messages) {
      this.broadcast(room, message);
    }
  }

  findSocketByPlayerId(playerId) {
    for (const [ws, client] of this.clients) {
      if (client.playerId === playerId) return ws;
    }
    return null;
  }

  sendHandsToAll(room) {
    for (const seat of SEATS) {
      const player = room.players[seat];
      if (!player) continue;

      const targetSocket = this.findSocketByPlayerId(player.playerId);
      if (!targetSocket) continue;

      this.sendTo(targetSocket, {
        type: 'HAND_DEALT',
        handCardIds: player.handCardIds,
        roomState: toClientState(room, seat),
      });
    }
  }

  async maybeStartRound(room) {
    const allReady = SEATS.every((seat) => room.players[seat]?.isReady);
    if (allReady && room.phase === 'LOBBY') {
      initRound(room);
      this.broadcast(room, { type: 'STATE_SYNC', roomState: toClientState(room) });
      this.sendHandsToAll(room);
      this.broadcastLobbyRoomLists();
      await this.persistRooms();
      await this.runBotTurns(room);
    }
  }

  async runBotTurns(room) {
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
          this.broadcastMessages(room, messages);

          const roundFinished = messages.some((message) => message.type === 'ROUND_FINISHED');
          if (roundFinished) {
            initRound(room);
            this.broadcast(room, { type: 'STATE_SYNC', roomState: toClientState(room) });
            this.sendHandsToAll(room);
          }

          await this.persistRooms();
          continue;
        }
      }

      if (room.tableTopPlay !== null) {
        const messages = executePass(room, seat);
        this.broadcastMessages(room, messages);
        await this.persistRooms();
        continue;
      }

      return;
    }
  }

  async handleSocketMessage(ws, rawMessage) {
    await this.ready;

    const messageText = typeof rawMessage === 'string'
      ? rawMessage
      : textDecoder.decode(rawMessage);

    let message;
    try {
      message = JSON.parse(messageText);
    } catch {
      this.sendTo(ws, { type: 'ERROR', message: 'Invalid JSON' });
      return;
    }

    const client = this.getClient(ws);
    if (!client) {
      this.sendTo(ws, { type: 'ERROR', message: 'Client session not found' });
      return;
    }

    switch (message.type) {
      case 'LIST_ROOMS':
        this.handleListRooms(ws, client, message.playerId);
        break;
      case 'CREATE_ROOM':
        this.handleCreateRoom(ws);
        break;
      case 'JOIN_ROOM':
        await this.handleJoin(ws, client, message.roomId, message.playerId, message.nickname);
        break;
      case 'READY':
        await this.handleReady(client);
        break;
      case 'ADD_BOT':
        await this.handleAddBot(client, message.mode);
        break;
      case 'REMOVE_BOT':
        await this.handleRemoveBot(client, message.seat);
        break;
      case 'SET_BOT_MODE':
        await this.handleSetBotMode(client, message.seat, message.mode);
        break;
      case 'PLAY_CARDS':
        await this.handlePlay(client, message.cardIds);
        break;
      case 'PASS':
        await this.handlePass(client);
        break;
      case 'TRIBUTE_GIVE':
        await this.handleTributeGive(client, message.cardId);
        break;
      case 'TRIBUTE_RETURN':
        await this.handleTributeReturn(client, message.cardId);
        break;
      case 'GET_STATE':
        this.handleGetState(ws, client);
        break;
      default:
        this.sendTo(ws, { type: 'ERROR', message: 'Unknown message type' });
    }
  }

  handleListRooms(ws, client, playerId) {
    if (playerId && !client.roomId && client.playerId !== playerId) {
      this.clients.delete(ws);
      const nextClient = { ...client, playerId };
      this.setClient(ws, nextClient);
      this.sendRoomList(ws, playerId);
      return;
    }

    this.sendRoomList(ws, playerId ?? client.playerId);
  }

  handleCreateRoom(ws) {
    this.sendTo(ws, {
      type: 'ROOM_CREATED',
      roomId: generateRoomId(this.rooms),
    });
  }

  async handleJoin(ws, client, roomId, playerId, nickname) {
    for (const [otherWs, otherClient] of this.clients) {
      if (otherWs !== ws && otherClient.playerId === playerId) {
        this.clients.delete(otherWs);
        try {
          otherWs.close(1000, 'Replaced by newer connection');
        } catch {}
      }
    }

    const nextClient = this.setClient(ws, { ...client, playerId, roomId });

    let room = this.rooms.get(roomId);
    if (!room) {
      room = createRoom(roomId);
      this.rooms.set(roomId, room);
    }

    const hasAnyPlayer = SEATS.some((seat) => room.players[seat] !== null);
    if (!hasAnyPlayer) {
      room.phase = 'LOBBY';
      room.tableTopPlay = null;
      room.passCount = 0;
      room.finishOrder = [];
      room.tributeDonors = [];
      room.winnerTeam = undefined;
      for (const seat of SEATS) {
        if (room.players[seat]) {
          room.players[seat].isReady = false;
          room.players[seat].handCardIds = [];
          room.players[seat].remaining = 0;
        }
      }
    }

    if (room.phase === 'PLAYING') {
      const allRemaining = SEATS.map((seat) => room.players[seat]?.remaining ?? 0);
      if (allRemaining.every((remaining) => remaining === 0)) {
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
        this.sendTo(ws, { type: 'ERROR', message: '找不到原本的玩家座位' });
        return;
      }

      player.nickname = nickname;
      player.isBot = false;
      player.isProxyBot = false;
      player.isDisconnected = false;
      this.setClient(ws, { ...nextClient, seat: existingSeat });

      this.sendTo(ws, {
        type: 'JOINED',
        seat: existingSeat,
        roomState: toClientState(room, existingSeat),
        handCardIds: player.handCardIds,
      });

      this.broadcast(room, { type: 'STATE_SYNC', roomState: toClientState(room) });
      this.broadcastLobbyRoomLists();
      await this.persistRooms();

      if (room.phase === 'PLAYING') {
        await this.runBotTurns(room);
      }
      return;
    }

    const seat = findEmptySeat(room);
    if (seat === null) {
      this.sendTo(ws, { type: 'ERROR', message: '房間已滿' });
      return;
    }

    room.players[seat] = {
      playerId,
      nickname,
      seat,
      handCardIds: [],
      remaining: 0,
      team: SEAT_TO_TEAM[seat],
      isReady: false,
    };
    room.playerStats[seat] = createEmptyPlayerStats(room.players[seat]);
    this.setClient(ws, { ...nextClient, seat });

    this.sendTo(ws, {
      type: 'JOINED',
      seat,
      roomState: toClientState(room, seat),
      handCardIds: room.players[seat]?.handCardIds ?? [],
    });

    this.broadcast(room, {
      type: 'PLAYER_JOINED',
      seat,
      playerId,
      nickname,
      team: SEAT_TO_TEAM[seat],
    }, seat);

    this.broadcast(room, { type: 'STATE_SYNC', roomState: toClientState(room) });
    this.broadcastLobbyRoomLists();
    await this.persistRooms();
  }

  async handleReady(client) {
    const room = this.rooms.get(client.roomId);
    if (!room || client.seat === undefined) return;

    const player = room.players[client.seat];
    if (!player) return;

    player.isReady = true;
    this.broadcast(room, { type: 'STATE_SYNC', roomState: toClientState(room) });
    await this.persistRooms();
    await this.maybeStartRound(room);
  }

  async handleAddBot(client, mode = 'balanced') {
    const room = this.rooms.get(client.roomId);
    if (!room || client.seat === undefined) return;
    if (room.phase !== 'LOBBY') {
      const ws = this.findSocketByPlayerId(client.playerId);
      if (ws) this.sendTo(ws, { type: 'ERROR', message: '只能在大廳加入 Bot' });
      return;
    }

    const seat = findEmptySeat(room);
    if (seat === null) {
      const ws = this.findSocketByPlayerId(client.playerId);
      if (ws) this.sendTo(ws, { type: 'ERROR', message: '房間已滿，無法再加入 Bot' });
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
    room.playerStats[seat] = createEmptyPlayerStats(room.players[seat]);

    this.broadcast(room, { type: 'STATE_SYNC', roomState: toClientState(room) });
    this.broadcastLobbyRoomLists();
    await this.persistRooms();
    await this.maybeStartRound(room);
  }

  async handleRemoveBot(client, seat) {
    const room = this.rooms.get(client.roomId);
    if (!room || client.seat === undefined) return;
    if (room.phase !== 'LOBBY') {
      const ws = this.findSocketByPlayerId(client.playerId);
      if (ws) this.sendTo(ws, { type: 'ERROR', message: '只能在大廳移除 Bot' });
      return;
    }

    const player = room.players[seat];
    if (!player?.isBot || player.isProxyBot) {
      const ws = this.findSocketByPlayerId(client.playerId);
      if (ws) this.sendTo(ws, { type: 'ERROR', message: '指定座位不是 Bot' });
      return;
    }

    room.players[seat] = null;
    room.playerStats[seat] = null;
    this.broadcast(room, { type: 'STATE_SYNC', roomState: toClientState(room) });
    this.broadcastLobbyRoomLists();
    await this.persistRooms();
  }

  async handleSetBotMode(client, seat, mode) {
    const room = this.rooms.get(client.roomId);
    if (!room || client.seat === undefined) return;

    const player = room.players[seat];
    if (!player?.isBot) {
      const ws = this.findSocketByPlayerId(client.playerId);
      if (ws) this.sendTo(ws, { type: 'ERROR', message: '指定座位不是 Bot' });
      return;
    }

    player.botMode = mode;
    this.broadcast(room, { type: 'STATE_SYNC', roomState: toClientState(room) });
    await this.persistRooms();
  }

  async handlePlay(client, cardIds) {
    const room = this.rooms.get(client.roomId);
    if (!room || client.seat === undefined) return;

    const ws = this.findSocketByPlayerId(client.playerId);
    const result = validatePlay(room, client.seat, cardIds);
    if (!result.success || !result.play) {
      if (ws) this.sendTo(ws, { type: 'PLAY_REJECTED', reason: result.reason ?? 'Unknown error' });
      return;
    }

    const messages = executePlay(room, client.seat, result.play);
    this.broadcastMessages(room, messages);

    const roundFinished = messages.some((message) => message.type === 'ROUND_FINISHED');
    if (roundFinished) {
      initRound(room);
      this.broadcast(room, { type: 'STATE_SYNC', roomState: toClientState(room) });
      this.sendHandsToAll(room);
    }

    await this.persistRooms();
    await this.runBotTurns(room);
  }

  async handlePass(client) {
    const room = this.rooms.get(client.roomId);
    if (!room || client.seat === undefined) return;

    const messages = executePass(room, client.seat);
    this.broadcastMessages(room, messages);
    await this.persistRooms();
    await this.runBotTurns(room);
  }

  async handleTributeGive(client, cardId) {
    const room = this.rooms.get(client.roomId);
    if (!room || client.seat === undefined) return;

    const messages = executeTributeGive(room, client.seat, cardId);
    this.broadcastMessages(room, messages);
    await this.persistRooms();
  }

  async handleTributeReturn(client, cardId) {
    const room = this.rooms.get(client.roomId);
    if (!room || client.seat === undefined) return;

    const messages = executeTributeReturn(room, client.seat, cardId);
    this.broadcastMessages(room, messages);
    await this.persistRooms();
  }

  handleGetState(ws, client) {
    const room = this.rooms.get(client.roomId);
    if (!room) return;

    const state = toClientState(room);
    if (client.seat !== undefined) state.mySeat = client.seat;
    this.sendTo(ws, { type: 'STATE_SYNC', roomState: state });
  }

  async handleSocketClose(ws) {
    await this.ready;

    const client = this.getClient(ws);
    this.clients.delete(ws);
    if (!client?.roomId || client.seat === undefined) return;

    const room = this.rooms.get(client.roomId);
    if (!room) return;

    const player = room.players[client.seat];
    if (!player) return;

    const hasOtherConnectedHuman = this.hasConnectedHumanClientInRoom(client.roomId);
    const shouldProxyTakeover = !player.isBot && room.phase !== 'LOBBY' && hasOtherConnectedHuman;
    if (shouldProxyTakeover) {
      player.isDisconnected = true;
      player.isProxyBot = true;
      player.isBot = true;
      player.botMode = player.botMode ?? 'balanced';

      this.broadcast(room, { type: 'STATE_SYNC', roomState: toClientState(room) });
      await this.persistRooms();

      if (room.phase === 'PLAYING') {
        await this.runBotTurns(room);
      }
      this.broadcastLobbyRoomLists();
      return;
    }

    room.players[client.seat] = null;
    room.playerStats[client.seat] = null;
    this.broadcast(room, { type: 'PLAYER_LEFT', seat: client.seat });
    this.broadcast(room, { type: 'STATE_SYNC', roomState: toClientState(room) });

    const remaining = SEATS.filter((seat) => room.players[seat] !== null);
    const hasConnectedHuman = this.hasConnectedHumanClientInRoom(client.roomId);
    if (remaining.length === 0 || !hasConnectedHuman) {
      this.rooms.delete(client.roomId);
    }

    this.broadcastLobbyRoomLists();
    await this.persistRooms();
  }

  webSocketMessage(ws, message) {
    this.handleSocketMessage(ws, message).catch((error) => {
      console.error('[cf-worker] Error handling websocket message:', error);
      this.sendTo(ws, { type: 'ERROR', message: 'Internal server error' });
    });
  }

  webSocketClose(ws) {
    this.handleSocketClose(ws).catch((error) => {
      console.error('[cf-worker] Error handling websocket close:', error);
    });
  }

  webSocketError(ws, error) {
    console.error('[cf-worker] WebSocket error:', error);
  }
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);

    if (url.pathname === '/health') {
      return new Response(JSON.stringify({ ok: true, service: 'gonegg-cloudflare' }), {
        headers: { 'content-type': 'application/json; charset=utf-8' },
      });
    }

    if (url.pathname === '/ws') {
      if (request.headers.get('Upgrade')?.toLowerCase() !== 'websocket') {
        return new Response('Expected Upgrade: websocket', { status: 426 });
      }

      const id = env.GAME_SERVER.idFromName('global');
      const stub = env.GAME_SERVER.get(id);
      return stub.fetch(request);
    }

    return new Response('Gonegg Cloudflare backend is running. Use /ws for WebSocket and /health for status.\n', {
      headers: { 'content-type': 'text/plain; charset=utf-8' },
    });
  },
};