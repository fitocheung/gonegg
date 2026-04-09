'use client';

import React, { useEffect, useMemo, useState } from 'react';
import { useGameStore } from '@/store/game-store';
import { buildAllDecks } from '@/lib/deck';
import { PokerCard, CardBack, PlayedCards } from './PokerCard';
import type { Seat, Card, ClientRoomState, Play } from '@/lib/types';
import Lobby from './Lobby';

const SEAT_LABELS: Record<Seat, string> = { 0: '北', 1: '東', 2: '南', 3: '西' };
const TEAM_NAMES = { A: '藍隊', B: '紅隊' };

export default function GameTable() {
  const {
    roomState, handCards, selectedCardIds, toggleCard,
    sendPlay, sendPass, recommendPlay, recommendationMode, recommendationReason, setRecommendationMode, mySeat, errorMsg, connected, reconnect, lastAction,
  } = useGameStore();
  const [highlightedSeat, setHighlightedSeat] = useState<Seat | null>(null);

  const allCards = useMemo(() => buildAllDecks(), []);

  const myPlayer = roomState?.players.find((p) => p.seat === mySeat);
  const iAlreadyFinished = !!myPlayer && myPlayer.remaining === 0;

  useEffect(() => {
    if (!lastAction) return;

    setHighlightedSeat(lastAction.seat);
    const timer = window.setTimeout(() => {
      setHighlightedSeat((current) => (current === lastAction.seat ? null : current));
    }, 1000);

    return () => window.clearTimeout(timer);
  }, [lastAction]);

  // phase=PLAYING 且我還沒出完，但沒有手牌 → 顯示等待同步提示
  if (roomState && roomState.phase === 'PLAYING' && !iAlreadyFinished && handCards.length === 0) {
    return (
      <div className="min-h-screen bg-green-800 flex flex-col items-center justify-center text-white">
        <div className="text-2xl font-bold animate-pulse">🃏 發牌同步中，請稍候...</div>
        <div className="text-sm text-gray-300 mt-2">等待伺服器發放手牌</div>
        <button
          onClick={() => window.location.reload()}
          className="mt-4 px-4 py-2 bg-white/20 hover:bg-white/30 rounded text-sm"
        >
          重新整理
        </button>
      </div>
    );
  }

  if (!roomState) return <Lobby />;
  if (roomState.phase === 'LOBBY') return <Lobby />;

  const isPlaying = roomState.phase === 'PLAYING';
  const isMyTurn = isPlaying && roomState.turnSeat === mySeat;
  const canPlay = isMyTurn;
  const canPass = canPlay && roomState.tableTopPlay !== null;
  const selected = Array.from(selectedCardIds);
  const teammateControlling =
    roomState.tableTopPlay !== null
    && roomState.lastPlaySeat !== null
    && roomState.lastPlaySeat !== undefined
    && mySeat !== null
    && roomState.lastPlaySeat !== mySeat
    && isTeammate(mySeat, roomState.lastPlaySeat);
  const tableActionText = getTableOwnerText(roomState.tableTopPlay, roomState.lastPlaySeat ?? null);

  const handlePlay = () => {
    if (selected.length === 0) return;
    sendPlay(selected);
  };

  return (
    <div className="min-h-screen bg-green-800 flex flex-col relative">
      {/* HUD */}
      <div className="bg-black/30 text-white px-4 py-2 flex justify-between items-center">
        <div className="font-bold">
          級數：<span className="text-yellow-300">{rankName(roomState.level)}</span>
        </div>
        <div className="text-sm">
          房間：{roomState.roomId} · 我的座位：{SEAT_LABELS[mySeat as Seat]} · {TEAM_NAMES[roomState.players.find((p) => p.seat === mySeat)?.team as 'A' | 'B']}
        </div>
        <div className="flex items-center gap-3">
          {teammateControlling && (
            <div className="text-xs font-bold px-3 py-1 rounded-full bg-blue-500/80 text-white shadow-lg">
              🫱‍🫲 隊友控場中
            </div>
          )}
          <div className={`text-sm font-bold ${isPlaying && isMyTurn ? 'text-yellow-300 animate-pulse' : 'text-gray-400'}`}>
            {!isPlaying
              ? '等待所有玩家準備'
              : isMyTurn
                ? '▶ 輪到你出牌'
                : `▶ ${SEAT_LABELS[roomState.turnSeat]} 出牌中`}
          </div>
        </div>
      </div>

      {/* 錯誤訊息 */}
      {errorMsg && (
        <div className="absolute top-12 left-1/2 -translate-x-1/2 z-50 bg-red-500 text-white px-4 py-2 rounded-lg shadow-lg text-sm font-bold animate-pulse">
          {errorMsg}
        </div>
      )}

      {!connected && (
        <div className="absolute top-24 left-1/2 -translate-x-1/2 z-40 bg-amber-100 border border-amber-400 text-amber-900 px-4 py-3 rounded-lg shadow-lg text-sm text-center">
          <div className="font-bold">目前已離線，系統正以 Bot 託管你的座位</div>
          <button
            onClick={reconnect}
            className="mt-2 px-3 py-1.5 bg-amber-500 hover:bg-amber-600 text-white rounded font-semibold"
          >
            重新連線接管
          </button>
        </div>
      )}

      {/* 牌桌 */}
      <div className="flex-1 flex items-center justify-center p-4">
        <div className="relative w-full max-w-4xl" style={{ height: 420 }}>
          {/* 桌上出的牌 */}
          <div className="absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2">
            {tableActionText && (
              <div className="mb-3 text-center">
                <div className="inline-flex items-center rounded-full bg-black/55 border border-white/20 px-4 py-1.5 text-sm font-bold text-white shadow-lg">
                  {tableActionText}
                </div>
              </div>
            )}
            {roomState.tableTopPlay && (
              <PlayedCards
                cards={roomState.tableTopPlay.cardIds
                  .map((id) => allCards.find((c) => c.id === id))
                  .filter(Boolean) as Card[]}
              />
            )}
          </div>

          {/* Pass 計數 */}
          {roomState.passCount > 0 && (
            <div className="absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 mt-20 bg-gray-500/80 text-white text-xs px-2 py-1 rounded">
              Pass × {roomState.passCount}
            </div>
          )}

          {/* 四個方向：根據我的座位決定哪個是「自己」 */}
          {/* 北 */}
          <div className="absolute top-0 left-1/2 -translate-x-1/2 -translate-y-1">
            <PlayerZone
              seat={0}
              player={roomState.players[0] ?? null}
              isMe={mySeat === 0}
              isTurn={roomState.turnSeat === 0}
              myHandCards={mySeat === 0 ? handCards : undefined}
              selectedCardIds={selectedCardIds}
              onToggleCard={mySeat === 0 ? toggleCard : undefined}
              allCards={allCards}
              isHighlighted={highlightedSeat === 0}
              horizontal
            />
          </div>

          {/* 東 */}
          <div className="absolute right-0 top-1/2 translate-y-1/2 translate-x-1">
            <PlayerZone
              seat={1}
              player={roomState.players[1] ?? null}
              isMe={mySeat === 1}
              isTurn={roomState.turnSeat === 1}
              myHandCards={mySeat === 1 ? handCards : undefined}
              selectedCardIds={selectedCardIds}
              onToggleCard={mySeat === 1 ? toggleCard : undefined}
              allCards={allCards}
              isHighlighted={highlightedSeat === 1}
              horizontal={false}
            />
          </div>

          {/* 南 */}
          <div className="absolute bottom-0 left-1/2 -translate-x-1/2 translate-y-1">
            <PlayerZone
              seat={2}
              player={roomState.players[2] ?? null}
              isMe={mySeat === 2}
              isTurn={roomState.turnSeat === 2}
              myHandCards={mySeat === 2 ? handCards : undefined}
              selectedCardIds={selectedCardIds}
              onToggleCard={mySeat === 2 ? toggleCard : undefined}
              allCards={allCards}
              isHighlighted={highlightedSeat === 2}
              horizontal
            />
          </div>

          {/* 西 */}
          <div className="absolute left-0 top-1/2 -translate-y-1/2 -translate-x-1">
            <PlayerZone
              seat={3}
              player={roomState.players[3] ?? null}
              isMe={mySeat === 3}
              isTurn={roomState.turnSeat === 3}
              myHandCards={mySeat === 3 ? handCards : undefined}
              selectedCardIds={selectedCardIds}
              onToggleCard={mySeat === 3 ? toggleCard : undefined}
              allCards={allCards}
              isHighlighted={highlightedSeat === 3}
              horizontal={false}
            />
          </div>
        </div>
      </div>

      {/* 操作區 */}
      {roomState.phase === 'PLAYING' && (
        <div className="bg-green-900/80 p-4 flex flex-col items-center gap-3">
          <div className="flex flex-wrap items-center justify-center gap-3 text-white text-sm">
            <span className="font-bold">推薦策略</span>
            <select
              value={recommendationMode}
              onChange={(e) => setRecommendationMode(e.target.value as 'conservative' | 'balanced' | 'aggressive')}
              className="px-3 py-2 rounded bg-black/30 border border-white/20"
            >
              <option value="conservative">保守</option>
              <option value="balanced">平衡</option>
              <option value="aggressive">激進</option>
            </select>
          </div>

          {/* 手牌 */}
          <HandCards
            cards={handCards}
            selected={selectedCardIds}
            onToggle={toggleCard}
            disabled={!canPlay}
          />

          {recommendationReason && (
            <div className="max-w-3xl text-sm text-blue-100 bg-blue-900/40 border border-blue-300/30 rounded-lg px-4 py-2 text-center">
              💡 {recommendationReason}
            </div>
          )}

          {/* 按鈕 */}
          <div className="flex gap-4">
            {canPass && (
              <button
                onClick={sendPass}
                className="px-6 py-2 bg-gray-500 hover:bg-gray-600 text-white font-bold rounded-lg transition-colors"
              >
                PASS
              </button>
            )}
            {canPlay && roomState.tableTopPlay && (
              <button
                onClick={recommendPlay}
                className="px-6 py-2 bg-blue-500 hover:bg-blue-600 text-white font-bold rounded-lg transition-colors"
              >
                推薦出牌
              </button>
            )}
            <button
              onClick={handlePlay}
              disabled={!canPlay || selected.length === 0}
              className="px-8 py-2 bg-yellow-500 hover:bg-yellow-600 disabled:bg-gray-300 text-black font-bold rounded-lg transition-colors text-lg"
            >
              出牌 {selected.length > 0 ? `(${selected.length}張)` : ''}
            </button>
          </div>
        </div>
      )}

      <StatsPanel roomState={roomState} />

      {/* 非 PLAYING 階段提示 */}
      {roomState.phase !== 'PLAYING' && (
        <div className="bg-green-900/80 p-4 text-center text-white">
          <div className="text-xl font-bold">{roomState.phase === 'ROUND_END' ? '本局結束' : roomState.phase === 'TRIBUTE' ? '進貢還牌' : roomState.phase}</div>
          <div className="text-sm text-gray-300 mt-1">
            {roomState.phase === 'TRIBUTE' ? '等待進貢...' : '等待結算...'}
          </div>
        </div>
      )}
    </div>
  );
}

function StatsPanel({ roomState }: { roomState: ClientRoomState }) {
  const recentHistory = roomState.matchHistory.slice(0, 5);

  return (
    <div className="bg-black/30 text-white p-4 border-t border-white/10">
      <div className="max-w-6xl mx-auto space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h3 className="text-lg font-bold">房內戰績與升級歷史</h3>
          <div className="text-sm text-gray-300">已完成局數：{roomState.roundCount}</div>
        </div>

        <div className="grid md:grid-cols-2 gap-4">
          <div className="bg-white/5 rounded-xl p-4">
            <div className="font-bold mb-3">玩家累積統計</div>
            <div className="space-y-2">
              {roomState.playerStats.map((stat, idx) => (
                <div key={idx} className="flex flex-wrap items-center justify-between gap-2 text-sm border-b border-white/10 pb-2">
                  <div className="font-semibold">
                    {SEAT_LABELS[idx as Seat]} {stat?.playerId ? stat.playerId.slice(0, 6) : '空位'}
                  </div>
                  <div className="text-gray-300">
                    勝場 {stat?.wins ?? 0} · 平均名次 {stat?.avgRank ?? 0}
                  </div>
                  <div className="text-gray-400 text-xs">
                    1st {stat?.firstCount ?? 0} / 2nd {stat?.secondCount ?? 0} / 3rd {stat?.thirdCount ?? 0} / 4th {stat?.fourthCount ?? 0}
                  </div>
                </div>
              ))}
            </div>
          </div>

          <div className="bg-white/5 rounded-xl p-4">
            <div className="font-bold mb-3">最近局數</div>
            <div className="space-y-2 text-sm">
              {recentHistory.length === 0 && (
                <div className="text-gray-400">尚未完成任何一局</div>
              )}
              {recentHistory.map((record) => (
                <div key={record.round} className="border-b border-white/10 pb-2">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-semibold">第 {record.round} 局 · 隊伍 {record.winnerTeam} 勝</span>
                    <span className="text-xs text-gray-400">{formatTime(record.timestamp)}</span>
                  </div>
                  <div className="text-gray-300 text-xs mt-1">
                    名次：{record.finishOrder.map((seat, index) => `${index + 1}.${SEAT_LABELS[seat]}`).join('  ')}
                  </div>
                  <div className="text-gray-400 text-xs mt-1">
                    升級：{rankName(record.levelBefore)} → {rankName(record.newLevel)} ({record.levelChange > 0 ? '+' : ''}{record.levelChange})
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

function PlayerZone({
  seat, player, isMe, isTurn, myHandCards, selectedCardIds, onToggleCard, allCards, isHighlighted, horizontal,
}: {
  seat: Seat;
  player: ClientRoomState['players'][number] | null;
  isMe: boolean;
  isTurn: boolean;
  myHandCards?: Card[];
  selectedCardIds?: Set<string>;
  onToggleCard?: (id: string) => void;
  allCards: Card[];
  isHighlighted?: boolean;
  horizontal?: boolean;
}) {
  const previewCards = isMe && myHandCards ? myHandCards : [];

  return (
    <div className={`flex flex-col ${horizontal ? 'items-center' : 'items-center'} relative ${isHighlighted ? 'scale-105' : ''}`}>
      {/* 玩家資訊 */}
      <div className={`px-2 py-1 rounded text-xs font-bold transition-all ${isMe ? 'bg-yellow-400 text-black ring-2 ring-yellow-300' : 'bg-black/40 text-white'} ${isHighlighted ? 'ring-4 ring-cyan-300 shadow-[0_0_24px_rgba(34,211,238,0.6)] animate-pulse' : ''}`}>
        {SEAT_LABELS[seat]}
        {player?.playerId
          ? player.isProxyBot
            ? ' 🤖託管中'
            : player.isBot
              ? ' 🤖Bot'
              : ` ${player.playerId.substring(0, 6)}`
          : ' 空位'}
        {player?.isReady ? ' ✓' : ''}
        {player?.reported ? ' 📢' : ''}
        {player?.isDisconnected ? ' 🔌' : ''}
      </div>

      {/* 手牌區域 */}
      <div className={`flex ${horizontal ? 'flex-row' : 'flex-col'}`}>
        {isMe && myHandCards ? (
          // 自己：顯示正面的可選牌（只顯示前5張作為預覽）
          myHandCards.slice(0, 5).map((card) => (
            <div key={card.id} className={horizontal ? '-ml-3' : '-mt-3'}>
              <CardBack small />
            </div>
          ))
        ) : (
          // 對手：顯示背面，數量=remaining
          Array.from({ length: Math.min(player?.remaining ?? 0, 5) }).map((_, i) => (
            <div key={i} className={horizontal ? '-ml-3' : '-mt-3'}>
              <CardBack small />
            </div>
          ))
        )}
        {isMe && player?.remaining === 0 && (
          <span className="text-emerald-300 text-xs ml-1 mt-auto font-bold">已出完</span>
        )}
        {player?.remaining && player.remaining > 5 && (
          <span className="text-white text-xs ml-1 mt-auto">+{player.remaining - 5}</span>
        )}
      </div>

      {/* Turn 標記 */}
      {isTurn && (
        <div className="absolute -top-5 left-1/2 -translate-x-1/2 bg-yellow-400 text-black text-xs px-2 py-0.5 rounded-full animate-pulse font-bold">
          ▶ 輪到此人
        </div>
      )}
    </div>
  );
}

function HandCards({
  cards, selected, onToggle, disabled,
}: {
  cards: Card[];
  selected: Set<string>;
  onToggle: (id: string) => void;
  disabled?: boolean;
}) {
  const sorted = [...cards].sort((a, b) => {
    if (a.rank !== b.rank) return a.rank - b.rank;
    if (a.suit !== b.suit) return a.suit.localeCompare(b.suit);
    return a.deck - b.deck;
  });

  return (
    <div className="flex flex-wrap justify-center gap-1 max-w-3xl">
      {sorted.map((card) => (
        <div key={card.id} onClick={() => !disabled && onToggle(card.id)}>
          <PokerCard card={card} selected={selected.has(card.id)} />
        </div>
      ))}
    </div>
  );
}

function rankName(level: number): string {
  const names: Record<number, string> = {
    11: 'J', 12: 'Q', 13: 'K', 14: 'A',
  };
  return names[level] ?? String(level);
}

function rankLabel(rank: number): string {
  const names: Record<number, string> = {
    11: 'J',
    12: 'Q',
    13: 'K',
    14: 'A',
    15: '2',
    16: '小王',
    17: '大王',
  };
  return names[rank] ?? String(rank);
}

function repeatRank(label: string, count: number): string {
  return Array.from({ length: count }, () => label).join('');
}

function getLocalizedPlayLabel(play: Play): string {
  const main = rankLabel(play.mainRank);

  switch (play.type) {
    case 'single':
      return `單張(${main})`;
    case 'pair':
      return `對子(${repeatRank(main, 2)})`;
    case 'triplet':
      return `三同張(${repeatRank(main, 3)})`;
    case 'straight':
      return `順子(${buildSequence(play.mainRank, play.length, 1)})`;
    case 'straight_pair':
      return `三連對(${buildSequence(play.mainRank, play.length / 2, 2)})`;
    case 'straight_triplet':
      return `二連三(${buildSequence(play.mainRank, play.length / 3, 3)})`;
    case 'triplet_with_pair':
      return `三帶二(${main})`;
    case 'bomb':
      return `炸彈(${main}×${play.bombSize})`;
    case 'straight_flush':
      return `同花順(${buildSequence(play.mainRank, play.length, 1)})`;
    case 'king_bomb':
      return '天王炸';
    default:
      return play.type;
  }
}

function buildSequence(startRank: number, groups: number, repeat: number): string {
  return Array.from({ length: groups }, (_, index) => repeatRank(rankLabel(startRank + index), repeat)).join('');
}

function getTableOwnerText(
  tableTopPlay: Play | null,
  lastPlaySeat: Seat | null
): string | null {
  if (tableTopPlay && lastPlaySeat !== null && lastPlaySeat !== undefined) {
    return `${SEAT_LABELS[lastPlaySeat]} 出牌：${getLocalizedPlayLabel(tableTopPlay)}`;
  }

  return null;
}

function isTeammate(a: Seat, b: Seat): boolean {
  return a % 2 === b % 2;
}

function formatTime(timestamp: number): string {
  return new Date(timestamp).toLocaleTimeString('zh-HK', {
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  });
}
