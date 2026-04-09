'use client';

import React, { useEffect, useState } from 'react';
import { useGameStore } from '@/store/game-store';
import type { ClientRoomState, RecommendationMode, Seat } from '@/lib/types';

export default function Lobby() {
  const [roomId, setRoomId] = useState('');
  const [nickname, setNickname] = useState('');
  const [playerId, setPlayerId] = useState('');
  const [hydrated, setHydrated] = useState(false);

  const { connect, joinRoom, connected, roomState } = useGameStore();

  /* eslint-disable react-hooks/set-state-in-effect */
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const savedPlayerId = localStorage.getItem('gonegg_player_id');
    const savedRoomId = localStorage.getItem('gonegg_room_id');
    const savedNickname = localStorage.getItem('gonegg_nickname');
    const resolvedPlayerId = savedPlayerId ?? Math.random().toString(36).substring(2, 10);

    if (savedRoomId) setRoomId(savedRoomId);
    if (savedNickname) setNickname(savedNickname);
    setPlayerId(resolvedPlayerId);
    localStorage.setItem('gonegg_player_id', resolvedPlayerId);
    setHydrated(true);
  }, []);
  /* eslint-enable react-hooks/set-state-in-effect */

  useEffect(() => {
    if (typeof window === 'undefined' || !hydrated || !playerId) return;
    localStorage.setItem('gonegg_player_id', playerId);
  }, [hydrated, playerId]);

  useEffect(() => {
    if (typeof window === 'undefined' || !hydrated) return;
    localStorage.setItem('gonegg_room_id', roomId);
  }, [hydrated, roomId]);

  useEffect(() => {
    if (typeof window === 'undefined' || !hydrated) return;
    localStorage.setItem('gonegg_nickname', nickname);
  }, [hydrated, nickname]);

  const handleConnect = () => {
    if (!roomId.trim() || !nickname.trim() || !playerId) return;
    connect(playerId);
    // 等待連線後自動加入
    const checkConnected = setInterval(() => {
      const { connected: conn } = useGameStore.getState();
      if (conn) {
        clearInterval(checkConnected);
        joinRoom(roomId.trim(), nickname.trim());
      }
    }, 100);
    // 最多等 3 秒
    setTimeout(() => clearInterval(checkConnected), 3000);
  };

  const inRoom = !!roomState;

  return (
    <div className="min-h-screen bg-gradient-to-br from-green-800 to-green-950 flex flex-col items-center justify-center p-4">
      <div className="bg-white rounded-2xl shadow-2xl p-8 w-full max-w-md">
        <h1 className="text-4xl font-bold text-center mb-2">🎴 摜蛋</h1>
        <p className="text-center text-gray-500 mb-8">4人對戰 · 合作升級</p>

        {!inRoom ? (
          <div className="space-y-4">
            <div>
              <label className="block text-sm font-medium text-gray-700 mb-1">房間號</label>
              <input
                type="text"
                value={roomId}
                onChange={(e) => setRoomId(e.target.value)}
                placeholder="輸入或新建房間號"
                className="w-full px-4 py-2 border-2 border-gray-300 rounded-lg focus:border-green-500 focus:outline-none text-lg"
                onKeyDown={(e) => e.key === 'Enter' && handleConnect()}
              />
            </div>

            <div>
              <label className="block text-sm font-medium text-gray-700 mb-1">暱稱</label>
              <input
                type="text"
                value={nickname}
                onChange={(e) => setNickname(e.target.value)}
                placeholder="你的名字"
                className="w-full px-4 py-2 border-2 border-gray-300 rounded-lg focus:border-green-500 focus:outline-none text-lg"
                onKeyDown={(e) => e.key === 'Enter' && handleConnect()}
              />
            </div>

            <button
              onClick={handleConnect}
            disabled={!hydrated || !roomId.trim() || !nickname.trim()}
              className="w-full bg-green-600 hover:bg-green-700 disabled:bg-gray-300 text-white font-bold py-3 rounded-lg transition-colors text-lg"
            >
              {connected ? '加入房間' : '連線並加入'}
            </button>

            {!connected && (
              <p className="text-center text-gray-500 text-sm">
                💡 若一直卡在這裡，請確認另一個終端已執行：<code className="bg-gray-100 px-1 rounded">npx tsx server.ts</code>
              </p>
            )}
          </div>
        ) : (
          <WaitingRoom />
        )}
      </div>
    </div>
  );
}

function WaitingRoom() {
  const [newBotMode, setNewBotMode] = useState<RecommendationMode>('balanced');
  const { roomState, mySeat, connected, reconnect, sendReady, sendAddBot, sendRemoveBot, sendSetBotMode, disconnect } = useGameStore();

  if (!roomState) return null;

  const SEAT_LABELS = ['北', '東', '南', '西'];
  const TEAM_COLORS = { A: 'bg-blue-100 border-blue-400', B: 'bg-red-100 border-red-400' };
  const emptySeatCount = roomState.players.filter((player) => !player.playerId).length;
  const disconnectedCount = roomState.players.filter((player) => player.isDisconnected).length;

  return (
    <div className="space-y-4">
      <div className="flex justify-between items-center">
        <h2 className="text-xl font-bold">房間：{roomState.roomId}</h2>
        <div className="flex items-center gap-3">
          {!connected && (
            <button onClick={reconnect} className="text-sm text-blue-600 hover:text-blue-800 font-semibold">
              重新連線接管
            </button>
          )}
          <button onClick={disconnect} className="text-sm text-red-500 hover:text-red-700">
            退出
          </button>
        </div>
      </div>

      {!connected && (
        <div className="rounded-lg border border-amber-300 bg-amber-50 text-amber-800 px-3 py-2 text-sm">
          你目前已離線；若對局仍在進行，系統會暫時以 Bot 託管你的座位。可按「重新連線接管」取回控制權。
        </div>
      )}

      {disconnectedCount > 0 && (
        <div className="text-xs text-gray-500">
          目前有 {disconnectedCount} 個座位處於斷線託管中。
        </div>
      )}

      {/* 座位圖 */}
      <div className="relative border-2 border-gray-200 rounded-xl p-4" style={{ minHeight: 300 }}>
        {/* 北 */}
        <div className="absolute top-2 left-1/2 -translate-x-1/2">
          <SeatSlot
            seat={roomState.players[0]}
            label={SEAT_LABELS[0]}
            teamColors={TEAM_COLORS}
            mySeat={mySeat}
            onRemoveBot={sendRemoveBot}
            onSetBotMode={sendSetBotMode}
            showBotControls={roomState.phase === 'LOBBY'}
          />
        </div>
        {/* 東 */}
        <div className="absolute right-2 top-1/2 -translate-y-1/2">
          <SeatSlot
            seat={roomState.players[1]}
            label={SEAT_LABELS[1]}
            teamColors={TEAM_COLORS}
            mySeat={mySeat}
            onRemoveBot={sendRemoveBot}
            onSetBotMode={sendSetBotMode}
            showBotControls={roomState.phase === 'LOBBY'}
          />
        </div>
        {/* 南 */}
        <div className="absolute bottom-2 left-1/2 -translate-x-1/2">
          <SeatSlot
            seat={roomState.players[2]}
            label={SEAT_LABELS[2]}
            teamColors={TEAM_COLORS}
            mySeat={mySeat}
            onRemoveBot={sendRemoveBot}
            onSetBotMode={sendSetBotMode}
            showBotControls={roomState.phase === 'LOBBY'}
          />
        </div>
        {/* 西 */}
        <div className="absolute left-2 top-1/2 -translate-y-1/2">
          <SeatSlot
            seat={roomState.players[3]}
            label={SEAT_LABELS[3]}
            teamColors={TEAM_COLORS}
            mySeat={mySeat}
            onRemoveBot={sendRemoveBot}
            onSetBotMode={sendSetBotMode}
            showBotControls={roomState.phase === 'LOBBY'}
          />
        </div>

        {/* 中央 */}
        <div className="absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 text-center">
          <div className="text-2xl font-bold text-gray-400">
            {roomState.phase === 'LOBBY' ? '等待加入...' : roomState.phase}
          </div>
          <div className="text-sm text-gray-400 mt-1">
            級數：{rankName(roomState.level)}
          </div>
        </div>
      </div>

      {roomState.phase === 'LOBBY' && (
        <div className="rounded-xl border border-gray-200 p-3 bg-gray-50 space-y-3">
          <div className="text-sm font-semibold text-gray-700">電腦玩家管理</div>
          <div className="flex gap-2 items-center">
            <select
              value={newBotMode}
              onChange={(e) => setNewBotMode(e.target.value as RecommendationMode)}
              className="flex-1 px-3 py-2 border rounded-lg bg-white"
            >
              <option value="conservative">保守 Bot</option>
              <option value="balanced">平衡 Bot</option>
              <option value="aggressive">激進 Bot</option>
            </select>
            <button
              onClick={() => sendAddBot(newBotMode)}
              disabled={emptySeatCount === 0}
              className="px-4 py-2 bg-purple-600 hover:bg-purple-700 disabled:bg-gray-300 text-white font-bold rounded-lg transition-colors"
            >
              + 加入 Bot
            </button>
          </div>
          <div className="text-xs text-gray-500">
            目前可補位：{emptySeatCount} 位
          </div>
        </div>
      )}

      {/* Ready 按鈕 */}
      {roomState.phase === 'LOBBY' && (
        <button
          onClick={sendReady}
          className="w-full bg-blue-600 hover:bg-blue-700 text-white font-bold py-3 rounded-lg transition-colors text-lg"
        >
          準備 ✓
        </button>
      )}

      {roomState.phase !== 'LOBBY' && (
        <div className="text-center text-green-600 font-bold">
          遊戲開始！當前級數：{rankName(roomState.level)}
        </div>
      )}
    </div>
  );
}

type PlayerSlot = ClientRoomState['players'][number] | null;

function SeatSlot({
  seat,
  label,
  teamColors,
  mySeat,
  onRemoveBot,
  onSetBotMode,
  showBotControls,
}: {
  seat: PlayerSlot;
  label: string;
  teamColors: Record<string, string>;
  mySeat: Seat | null;
  onRemoveBot?: (seat: Seat) => void;
  onSetBotMode?: (seat: Seat, mode: RecommendationMode) => void;
  showBotControls?: boolean;
}) {
  const isMe = seat?.seat !== undefined && seat.seat === mySeat;
  const isEmpty = !seat || !seat.playerId;

  return (
    <div
      className={`
        w-24 p-2 rounded-lg border-2 text-center
        ${isEmpty ? 'border-gray-200 bg-gray-50' : teamColors[seat.team] || 'border-gray-300'}
        ${isMe ? 'ring-4 ring-yellow-400' : ''}
      `}
    >
      <div className="text-xs text-gray-400">{label}</div>
      {isEmpty ? (
        <div className="text-gray-300 text-sm">空位</div>
      ) : (
        <>
          <div className="font-bold text-sm truncate">
            {seat.isProxyBot ? '🤖 託管中' : seat.isBot ? '🤖 Bot' : seat.playerId.substring(0, 6)}
          </div>
          <div className="text-xs">
            {seat.isReady ? (
              <span className="text-green-600">✓ 已準備</span>
            ) : (
              <span className="text-gray-400">等待中</span>
            )}
          </div>
          {seat.isDisconnected && (
            <div className="text-xs text-amber-600 font-medium">斷線託管</div>
          )}
          {seat.isBot && (
            <div className="text-xs text-purple-600 font-medium">
              {botModeName(seat.botMode)}
            </div>
          )}
          <div className="text-xs text-gray-500">
            牌：{seat.remaining}
          </div>
          {showBotControls && seat.isBot && !seat.isProxyBot && onSetBotMode && onRemoveBot && (
            <div className="mt-2 space-y-1">
              <select
                value={seat.botMode ?? 'balanced'}
                onChange={(e) => onSetBotMode(seat.seat, e.target.value as RecommendationMode)}
                className="w-full text-xs px-2 py-1 border rounded bg-white"
              >
                <option value="conservative">保守</option>
                <option value="balanced">平衡</option>
                <option value="aggressive">激進</option>
              </select>
              <button
                onClick={() => onRemoveBot(seat.seat)}
                className="w-full text-xs px-2 py-1 bg-red-500 hover:bg-red-600 text-white rounded"
              >
                踢出 Bot
              </button>
            </div>
          )}
        </>
      )}
    </div>
  );
}

function botModeName(mode?: RecommendationMode): string {
  if (mode === 'conservative') return '保守';
  if (mode === 'aggressive') return '激進';
  return '平衡';
}

function rankName(level: number): string {
  const names: Record<number, string> = {
    11: 'J', 12: 'Q', 13: 'K', 14: 'A',
  };
  return names[level] ?? String(level);
}
