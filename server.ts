// ============================================================
// 摜蛋 WebSocket 伺服器入口（獨立進程）
// 執行：npx tsx server.js
// ============================================================

import { WebSocketServer } from 'ws';
import {
  registerClient,
  handleMessage,
  onClose,
  resetAllRooms,
} from './src/lib/websocket-server';

// 每次啟動都清空殘留，確保乾淨狀態
resetAllRooms();

const PORT = Number(process.env.PORT) || 3001;
const wss = new WebSocketServer({ port: PORT });

// 簡單短 ID 生成
function shortId() {
  return Math.random().toString(36).substring(2, 10);
}

wss.on('connection', (ws) => {
  const playerId = shortId();
  const client = registerClient(ws, playerId);

  console.log(`[+] Player ${playerId} connected`);

  ws.on('message', (raw: Buffer) => {
    try {
      handleMessage(client, raw.toString());
    } catch (err) {
      console.error(`[!] Error handling message from ${playerId}:`, err);
      ws.send(JSON.stringify({ type: 'ERROR', message: 'Internal server error' }));
    }
  });

  ws.on('close', () => {
    console.log(`[-] Player ${playerId} disconnected`);
    onClose(client);
  });

  ws.on('error', (err: Error) => {
    console.error(`[!] WebSocket error for ${playerId}:`, err);
  });
});

console.log(`🎴 摜蛋 WebSocket Server running on ws://localhost:${PORT}`);
