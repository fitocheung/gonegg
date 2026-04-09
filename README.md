# 🎴 摜蛋（Guandan）Web 版

四人對戰、合作升級的撲克牌遊戲 Web 實現。

## 🚀 快速啟動

### 1. 安裝依賴
```bash
npm install
```

### 2. 啟動後端 WebSocket 伺服器（終端 1）
```bash
npm run ws
```
確認輸出：`🎴 摜蛋 WebSocket Server running on ws://localhost:3001`

### 3. 啟動前端（終端 2）
```bash
npm run dev
```
> 預設使用 webpack 模式（更穩定）。確認輸出：`Ready in xxxms`

### 4. 開始遊戲
- 瀏覽器開 `http://localhost:3000`
- 四人進入同一房間號，各自準備後開始遊戲

## 📱 與朋友用手機連線

如果你同朋友主要用手機玩，建議分成兩種情境：

### 情境 A：同一 Wi‑Fi / 同一屋企，快速測試

適合：你想先用自己手機、朋友手機直接測試，唔想即刻正式部署。

1. 找出你部電腦的區域網路 IP
   - 例如：`192.168.1.20`
2. 複製 `.env.example` 成 `.env.local`
3. 將前端 WebSocket 位址改成你部電腦的 IP：

```bash
NEXT_PUBLIC_WS_URL=ws://192.168.1.20:3001
```

4. 啟動前後端：

```bash
npm run ws
npm run dev
```

5. 手機在同一 Wi‑Fi 下打開：

```text
http://192.168.1.20:3000
```

> 注意：
> - 手機與電腦一定要在同一個 Wi‑Fi
> - 如果 macOS 防火牆彈出提示，要允許 Node/終端接受連線
> - 呢種方式只適合同網絡測試，不適合真正網上開房

---

### 情境 B：真正網上連線，朋友各自在外面用手機玩

適合：4G/5G、唔同屋企、真正公開開房。

你需要分開部署：

- **前端（Next.js）** → Vercel 或 Netlify
- **WebSocket Server（Node + ws）** → Render / Railway / Fly.io

推薦組合：

- **前端：Vercel**
- **WebSocket：Render**

#### Step 1：部署 WebSocket Server 到 Render

建立一個新的 Web Service，指向這個 repo，設定：

- **Build Command**：`npm install`
- **Start Command**：`npm run start:ws`
- **Environment Variable**：
  - `PORT=10000`（或用 Render 預設 PORT 也可以）

部署完成後，你會得到一個公開位址，例如：

```text
wss://gonegg-ws.onrender.com
```

#### Step 2：部署前端到 Vercel

將同一個 repo 部署到 Vercel，然後在前端專案設定環境變數：

```bash
NEXT_PUBLIC_WS_URL=wss://gonegg-ws.onrender.com
```

之後重新部署前端。

#### Step 3：手機直接打開前端網址

例如：

```text
https://gonegg.vercel.app
```

你同朋友都用手機打開同一網址，輸入相同房間號，即可連線對戰。

---

### 為什麼手機上一定要用 `wss://`

因為：

- 前端如果係 `https://` 網站
- 瀏覽器通常會阻止連去不安全的 `ws://`

所以正式上線時應使用：

- 前端：`https://...`
- WebSocket：`wss://...`

---

### 現時專案用到的環境變數

前端（`src/store/game-store.ts`）：

```bash
NEXT_PUBLIC_WS_URL=ws://localhost:3001
```

後端（`server.ts`）：

```bash
PORT=3001
```

你可以參考專案內的 `.env.example`。

---

### 建議你用的最簡單正式部署方案

如果你而家想最快同朋友手機開局，我建議：

1. WebSocket server 部署到 **Render**
2. 前端部署到 **Vercel**
3. 在 Vercel 設 `NEXT_PUBLIC_WS_URL`
4. 所有人用手機開前端網址進房

呢組對你依家個專案改動最少。

## 📁 專案結構

```
src/
├── lib/
│   ├── types.ts              # 類型定義
│   ├── deck.ts               # 108張牌 + 洗牌發牌
│   ├── analyzer.ts           # 牌型解析（含萬能牌）
│   ├── game-engine.ts        # 遊戲狀態機
│   └── websocket-server.ts   # WS 房間管理
├── store/
│   └── game-store.ts         # Zustand 客戶端狀態
├── components/
│   ├── PokerCard.tsx         # 撲克牌 UI
│   ├── Lobby.tsx             # 入房大廳
│   └── GameTable.tsx         # 遊戲牌桌
└── app/
    └── page.tsx              # 首頁
```

## 🎮 支援牌型

| 牌型 | 說明 |
|------|------|
| 單張 | 任意一張牌 |
| 對子 | 2張相同點數 |
| 三同張 | 3張相同點數 |
| 順子 | 5張連續單牌 |
| 三連對 | 3組連續對子 |
| 二連三 | 兩組三同張 |
| 三帶二 | 3張 + 一對 |
| 炸彈 | 4+ 張相同點數 |
| 同花順 | 同花色順子 |
| 天王炸 | 四張大小王 |

## 🃏 特殊規則

- **萬能牌（逢人配）**：紅心等於當前級數的牌，可代替任意一張
- **升級**：根據隊友名次（雙上游 +3，+2，+1）
- **進貢還牌**：下游進貢最大牌，上游還 ≤10 的牌
- **報牌**：剩 10 張以下自動公開

## 🧪 測試

參考 [TESTING.md](./TESTING.md) 的完整驗收腳本，4 人對戰可逐項驗收。

## 🔧 技術棧

- **前端**：Next.js 16 + TypeScript + Tailwind + Zustand
- **即時通訊**：WebSocket（ws）+ 自建房間狀態機
- **部署建議**：WS 伺服器 → Cloudflare Workers + Durable Objects；前端 → Cloudflare Pages
