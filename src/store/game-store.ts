// ============================================================
// 遊戲狀態 Store（Zustand）
// 管理 WebSocket 連線、伺服器訊息、客戶端本地狀態
// ============================================================

import { create } from 'zustand';
import type { Card, ClientRoomState, Play, RecommendationMode, RoomSummary, Seat, ServerMessage } from '../lib/types';
import { buildAllDecks } from '../lib/deck';
import { suggestPlayWithStrategy } from '../lib/analyzer';

const WS_URL = process.env.NEXT_PUBLIC_WS_URL || 'ws://localhost:3001';

interface TableAction {
  seat: Seat;
  type: 'play' | 'pass';
  play?: Play;
  timestamp: number;
}

interface GameStore {
  // WebSocket
  ws: WebSocket | null;
  connected: boolean;
  playerId: string | null;
  nickname: string | null;
  mySeat: Seat | null;

  // 房間
  roomId: string | null;
  rooms: RoomSummary[];
  roomState: ClientRoomState | null;
  handCards: Card[];           // 自己的手牌
  selectedCardIds: Set<string>; // 選中的牌
  recommendationMode: RecommendationMode;
  recommendationReason: string | null;
  lastAction: TableAction | null;

  // UI
  errorMsg: string | null;

  // 動作
  connect: (playerId: string) => void;
  setNickname: (nickname: string) => void;
  reconnect: () => void;
  disconnect: () => void;
  listRooms: () => void;
  createRoom: () => void;
  joinRoom: (roomId: string, nickname: string) => void;
  sendReady: () => void;
  sendAddBot: (mode?: RecommendationMode) => void;
  sendRemoveBot: (seat: Seat) => void;
  sendSetBotMode: (seat: Seat, mode: RecommendationMode) => void;
  sendPlay: (cardIds: string[]) => void;
  sendPass: () => void;
  recommendPlay: () => void;
  setRecommendationMode: (mode: RecommendationMode) => void;
  sendTributeGive: (cardId: string) => void;
  sendTributeReturn: (cardId: string) => void;
  toggleCard: (cardId: string) => void;
  clearError: () => void;
}

export const useGameStore = create<GameStore>((set, get) => ({
  ws: null,
  connected: false,
  playerId: null,
  nickname: null,
  mySeat: null,
  roomId: null,
  rooms: [],
  roomState: null,
  handCards: [],
  selectedCardIds: new Set(),
  recommendationMode: 'balanced',
  recommendationReason: null,
  lastAction: null,
  errorMsg: null,

  connect: (playerId) => {
    const existing = get().ws;
    if (existing) existing.close();

    const ws = new WebSocket(WS_URL);

    ws.onopen = () => {
      set({ connected: true, playerId, ws, errorMsg: null });
    };

    ws.onmessage = (event) => {
      try {
        const msg: ServerMessage = JSON.parse(event.data as string);
        handleServerMessage(msg, set, get);
      } catch {
        console.error('Failed to parse message');
      }
    };

    ws.onerror = () => {
      set({ connected: false, errorMsg: '連線錯誤' });
    };

    ws.onclose = () => {
      const roomState = get().roomState;
      set({
        connected: false,
        ws: null,
        ...(roomState ? { errorMsg: '連線中斷，目前已由 Bot 託管，可重新連線接管。' } : {}),
      });
    };
  },

  setNickname: (nickname) => set({ nickname }),

  reconnect: () => {
    const { playerId, roomId, nickname } = get();
    if (!playerId || !roomId || !nickname) return;

    get().connect(playerId);
    const checkConnected = setInterval(() => {
      const state = get();
      if (state.connected) {
        clearInterval(checkConnected);
        state.joinRoom(roomId, nickname);
      }
    }, 100);
    setTimeout(() => clearInterval(checkConnected), 3000);
  },

  disconnect: () => {
    const ws = get().ws;
    if (ws) ws.close();
    set({ ws: null, connected: false, roomId: null, mySeat: null, roomState: null, rooms: [], handCards: [], selectedCardIds: new Set(), recommendationReason: null });
  },

  listRooms: () => {
    const ws = get().ws;
    if (!ws || ws.readyState !== WebSocket.OPEN) return;
    ws.send(JSON.stringify({ type: 'LIST_ROOMS', playerId: get().playerId ?? undefined }));
  },

  createRoom: () => {
    const ws = get().ws;
    if (!ws || ws.readyState !== WebSocket.OPEN) return;
    ws.send(JSON.stringify({ type: 'CREATE_ROOM' }));
  },

  joinRoom: (roomId, nickname) => {
    const ws = get().ws;
    if (!ws || ws.readyState !== WebSocket.OPEN) return;
    ws.send(JSON.stringify({ type: 'JOIN_ROOM', roomId, playerId: get().playerId, nickname }));
    set({ roomId, nickname });
  },

  sendReady: () => {
    const ws = get().ws;
    if (!ws || ws.readyState !== WebSocket.OPEN) return;
    ws.send(JSON.stringify({ type: 'READY' }));
  },

  sendAddBot: (mode = 'balanced') => {
    const ws = get().ws;
    if (!ws || ws.readyState !== WebSocket.OPEN) return;
    ws.send(JSON.stringify({ type: 'ADD_BOT', mode }));
  },

  sendRemoveBot: (seat) => {
    const ws = get().ws;
    if (!ws || ws.readyState !== WebSocket.OPEN) return;
    ws.send(JSON.stringify({ type: 'REMOVE_BOT', seat }));
  },

  sendSetBotMode: (seat, mode) => {
    const ws = get().ws;
    if (!ws || ws.readyState !== WebSocket.OPEN) return;
    ws.send(JSON.stringify({ type: 'SET_BOT_MODE', seat, mode }));
  },

  sendPlay: (cardIds) => {
    const ws = get().ws;
    if (!ws || ws.readyState !== WebSocket.OPEN) return;
    set({ recommendationReason: null });
    ws.send(JSON.stringify({ type: 'PLAY_CARDS', cardIds }));
  },

  sendPass: () => {
    const ws = get().ws;
    if (!ws || ws.readyState !== WebSocket.OPEN) return;
    set({ recommendationReason: null, selectedCardIds: new Set() });
    ws.send(JSON.stringify({ type: 'PASS' }));
  },

  recommendPlay: () => {
    const state = get();
    if (!state.roomState) return;
    if (state.roomState.phase !== 'PLAYING') return;
    if (state.mySeat === null || state.roomState.turnSeat !== state.mySeat) return;
    if (!state.roomState.tableTopPlay) return;

    const suggestion = suggestPlayWithStrategy(
      state.handCards,
      state.roomState.tableTopPlay,
      state.roomState.level
      ,
      {
        mode: state.recommendationMode,
        mySeat: state.mySeat,
        lastPlaySeat: state.roomState.lastPlaySeat,
        players: state.roomState.players.map((player) => ({
          seat: player.seat,
          team: player.team,
          remaining: player.remaining,
        })),
      }
    );

    if (!suggestion.play) {
      set({ selectedCardIds: new Set(), recommendationReason: suggestion.reason });
      return;
    }

    set({
      selectedCardIds: new Set(suggestion.play.cardIds),
      recommendationReason: suggestion.reason,
    });
  },

  setRecommendationMode: (mode) => set({ recommendationMode: mode }),

  sendTributeGive: (cardId) => {
    const ws = get().ws;
    if (!ws || ws.readyState !== WebSocket.OPEN) return;
    ws.send(JSON.stringify({ type: 'TRIBUTE_GIVE', cardId }));
  },

  sendTributeReturn: (cardId) => {
    const ws = get().ws;
    if (!ws || ws.readyState !== WebSocket.OPEN) return;
    ws.send(JSON.stringify({ type: 'TRIBUTE_RETURN', cardId }));
  },

  toggleCard: (cardId) => {
    const selected = new Set(get().selectedCardIds);
    if (selected.has(cardId)) {
      selected.delete(cardId);
    } else {
      selected.add(cardId);
    }
    set({ selectedCardIds: selected });
  },

  clearError: () => set({ errorMsg: null }),
}));

// ---- 訊息處理 ----

function handleServerMessage(
  msg: ServerMessage,
  set: (partial: Partial<GameStore>) => void,
  get: () => GameStore
): void {
  switch (msg.type) {
    case 'JOINED': {
      const msg2 = msg as { type: 'JOINED'; seat: Seat; handCardIds: string[]; roomState: ClientRoomState };
      const allCards = buildAllDecks();
      const handCards = (msg2.handCardIds ?? [])
        .map((id) => allCards.find((c) => c.id === id))
        .filter(Boolean) as Card[];
      set({
        mySeat: msg2.seat,
        roomState: msg2.roomState,
        rooms: [],
        handCards,
        selectedCardIds: new Set(),
        recommendationReason: null,
        lastAction: null,
        errorMsg: null,
      });
      break;
    }

    case 'ROOM_LIST': {
      set({ rooms: msg.rooms });
      break;
    }

    case 'ROOM_CREATED': {
      const nickname = get().nickname;
      if (!nickname) {
        set({ errorMsg: '請先輸入名字' });
        setTimeout(() => set({ errorMsg: null }), 3000);
        break;
      }

      get().joinRoom(msg.roomId, nickname);
      break;
    }

    case 'STATE_SYNC': {
      // STATE_SYNC 本身不帶手牌，只更新房間狀態
      const clearRecommendation = get().mySeat !== null && msg.roomState.turnSeat !== get().mySeat;
      set({ roomState: msg.roomState, ...(clearRecommendation ? { recommendationReason: null } : {}) });
      break;
    }

    case 'HAND_DEALT': {
      const msg2 = msg as { type: 'HAND_DEALT'; handCardIds: string[]; roomState: ClientRoomState };
      const allCards = buildAllDecks();
      const handCards = (msg2.handCardIds ?? [])
        .map((id) => allCards.find((c) => c.id === id))
        .filter(Boolean) as Card[];
      set({
        handCards,
        roomState: msg2.roomState ?? get().roomState,
        selectedCardIds: new Set(),
        recommendationReason: null,
        lastAction: null,
        errorMsg: null,
      });
      break;
    }

    case 'PLAY_ACCEPTED': {
      const lastAction: TableAction = {
        seat: msg.seat,
        type: 'play',
        play: msg.play,
        timestamp: Date.now(),
      };

      // 從手牌移除已出的牌
      const mySeat = get().mySeat;
      if (msg.seat === mySeat) {
        const play = msg.play;
        const remaining = get().handCards.filter(
          (c: Card) => !play.cardIds.includes(c.id)
        );
        const roomId = get().roomId;
        if (typeof window !== 'undefined' && roomId) {
          localStorage.setItem(`gonegg_hand_${roomId}_${mySeat}`, JSON.stringify(remaining));
        }
        set({ handCards: remaining, selectedCardIds: new Set(), recommendationReason: null, lastAction });
      } else {
        set({ lastAction });
      }
      break;
    }

    case 'PLAYER_PASSED': {
      set({
        lastAction: {
          seat: msg.seat,
          type: 'pass',
          timestamp: Date.now(),
        },
      });
      break;
    }

    case 'PLAYER_FINISHED': {
      const mySeat = get().mySeat;
      if (msg.seat === mySeat) {
        set({ handCards: [], selectedCardIds: new Set(), recommendationReason: null });
      }
      break;
    }

    case 'PLAYER_LEFT': {
      // 可以在 UI 中顯示提示
      break;
    }

    case 'PLAY_REJECTED': {
      set({ errorMsg: msg.reason });
      setTimeout(() => set({ errorMsg: null }), 3000);
      break;
    }

    case 'ERROR': {
      set({ errorMsg: msg.message });
      setTimeout(() => set({ errorMsg: null }), 3000);
      break;
    }

    case 'ROUND_FINISHED': {
      // 可以顯示結算彈窗
      set({ errorMsg: `🏆 隊伍 ${msg.winnerTeam} 獲勝！升 ${msg.levelChange > 0 ? '+' : ''}${msg.levelChange} 級 → ${rankName(msg.newLevel)}`, recommendationReason: null });
      setTimeout(() => set({ errorMsg: null }), 5000);
      break;
    }
  }
}

function rankName(level: number): string {
  const names: Record<number, string> = {
    11: 'J', 12: 'Q', 13: 'K', 14: 'A',
  };
  return names[level] ?? String(level);
}
