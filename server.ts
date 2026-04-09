// ============================================================
// 摜蛋 WebSocket 伺服器入口（獨立進程）
// 執行：npx tsx server.js
// ============================================================

import { createServer } from 'node:http';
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
const server = createServer((req, res) => {
  if (req.url === '/health') {
    res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
    res.end(JSON.stringify({ ok: true, service: 'gonegg-ws' }));
    return;
  }

  res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8' });
  res.end('Gonegg WebSocket server is running. Health check: /health\n');
});

const wss = new WebSocketServer({ server });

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

server.listen(PORT, '0.0.0.0', () => {
  console.log(`[server] HTTP health check ready on http://0.0.0.0:${PORT}/health`);
  console.log(`🎴 摜蛋 WebSocket Server running on ws://localhost:${PORT}`);
});

function shutdown(signal: string) {
  console.log(`[server] ${signal} received, shutting down gracefully...`);
  wss.clients.forEach((client) => {
    try {
      client.close();
    } catch {}
  });

  server.close(() => {
    process.exit(0);
  });

  setTimeout(() => process.exit(1), 5000).unref();
}

process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));
