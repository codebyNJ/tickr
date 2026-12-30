# Tickr

A simulated crypto market with a live chart that sends fewer updates to slow connections, without ever changing the candles themselves.

**Live:** https://tickr-blue.vercel.app (backend: https://tickr-api-v3p1.onrender.com)

The backend is on Render's free plan, which sleeps after 15 minutes without traffic. The first visit after that can take about a minute to connect.

| Folder | What it is |
|---|---|
| `node.tickr/` | Backend in Node.js: Express and `ws` |
| `app.tickr/` | Web app: Next.js (App Router), TypeScript, Zustand, Tailwind |
| `docs/demo.mp4` | Screen recording |

## Run it

With Docker, one command starts the backend and the web app:

```bash
docker compose up --build
```

Open http://localhost:3400. The backend is at http://localhost:4100 and ws://localhost:4100/ws.

Without Docker (needs Node.js 22 or newer), use two terminals:

```bash
cd node.tickr && npm install && npm run dev
cd app.tickr && npm install && npm run dev
```

No accounts or outside data are needed.

The web app finds the backend through one variable, `NEXT_PUBLIC_API_URL`. The WebSocket address comes from it: `http://host` becomes `ws://host/ws`, and `https://host` becomes `wss://host/ws`. Each package has an `.env.example`.

| Backend variable | Default | Meaning |
|---|---|---|
| `PORT` | `4100` | Port for REST and WebSocket |
| `SEED` | `42` | Same seed gives the same sequence of trades and book changes |
| `HISTORY_HOURS` | `24` | History made at startup. `0` shows the empty-history state |
| `CORS_ORIGIN` | `*` | Origin allowed to call REST |
| `MAX_CLIENTS` | `5000` | Most connections at once |

## Architecture

```
node.tickr/src
  config/index.js                every number you might tune
  services/feed.service.js       makes trades and the order book
  services/candle.service.js     turns trades into candles
  services/tier.service.js       decides each connection's tier
  services/market.service.js     runs all four markets
  routes/v1/market/              REST
  socket/market.socket.js        WebSocket
```

```
app.tickr
  app/                        the page
  components/                 UI only, reads the store
  hooks/                      starts and stops the connection with the page
  lib/marketStore.ts          application state
  lib/marketClient.ts         all networking: socket, REST, reconnect, resync
  lib/orderBook.ts            local order book
  lib/candles.ts              joins history and live candles
  lib/latencyMeter.ts         latency and jitter
  lib/messages.ts             checks incoming messages
```

Data flows one way: backend → `marketClient` → store → components.

Node.js runs one piece of code at a time. A market step always finishes before a request is answered, so nobody sees a half-finished book, and no locks are needed.

**App Router**, because it is the Next.js default and this is one page. The page is a client component since everything on it is live. The layout stays on the server.

**Zustand** for state, because the data arrives outside React, from a socket. The client can write to the store without hooks, and each component subscribes only to the values it shows. An order book change does not re-render the chart. React Context would re-render everything about 20 times a second.

## Watchlist

A strip under the header shows four markets: BTC, ETH, SOL and LTC. Each has its own feed, book and candles, made by the same code (`createFeed` and `createCandles`).

- **Click** a market to open it. The same connection is used, so the tier and its measurements carry on.
- **Drag** a market to move it, or focus it and press **Shift + left or right arrow**. The order is saved in the browser (`lib/watchlist.ts`).
- Prices in the strip update once a second on every tier.
- Book and chart messages carry their `symbol`, so messages of the old market that arrive after a switch are ignored.

## Generated data

The market moves one step every 100 ms:

1. The fair price moves by a small random amount.
2. The book moves to surround it: 20 bids and 20 asks, one price step apart ($0.50 for BTC-USD). One size changes on each side.
3. Zero to three trades happen. A buy takes from the lowest ask, a sell takes from the highest bid, so trades and book always agree.

All randomness comes from one seeded generator. Trade number N always has the same price, quantity and side for the same seed. Timestamps follow the real clock. History uses the same code with past timestamps.

**Precision:** prices are whole cents and quantities are whole 0.0001 units of the coin, on the server, on the wire and in the browser. Whole numbers add up exactly. They become decimals only when shown (`lib/format.ts`).

**Ordering:** trades have an `id` that goes up by one. Book updates have a `seq` that goes up by one. Candles carry `lastTradeId`, so the newer of two versions is always clear. All times are UTC milliseconds.

## REST

| Request | Returns |
|---|---|
| `GET /api/v1/market/book` | `{ symbol, seq, bids: [[price, qty]], asks: [[price, qty]] }`, best price first. Add `?symbol=ETH-USD` for another market |
| `GET /api/v1/market/candles?interval=1m` | `{ symbol, interval, candles }`, up to 500, oldest first. Intervals: `10s`, `1m`, `5m`. Also takes `symbol` |
| `GET /health` | `{ ok: true }` |

## WebSocket (`/ws`)

JSON messages, each with a `type`.

| Browser sends | Meaning |
|---|---|
| `{ type: "subscribe", symbol, interval }` | Choose the market and candle interval. Send again to change them. Without `symbol` it is BTC-USD |
| `{ type: "ping", id }` | Answered at once with `pong` |
| `{ type: "report", latency, jitter }` | Measurements in ms |
| `{ type: "forceTier", tier }` | `full`, `degraded`, `minimal`, or `null` for automatic |
| `{ type: "debug", action }` | See Debug controls |

| Server sends | Meaning |
|---|---|
| `{ type: "book", symbol, seq, changes: [[side, price, qty]] }` | Every step. A quantity of 0 removes the price |
| `{ type: "subscribed", symbol, interval, trades, stats }` | Subscription is active, with the latest 30 trades |
| `{ type: "chart", symbol, interval, candles, trades, stats }` | Paced by the tier |
| `{ type: "quotes", quotes: [{ symbol, price, open }] }` | Watchlist prices, once a second |
| `{ type: "tier", tier, automaticTier, isForced, updatesPerSecond }` | Sent when any of these change |
| `{ type: "pong", id }`, `{ type: "error", error }` | |

## Latency and jitter

Once a second the browser sends a `ping` with an id and notes the time. The server answers at once. Round trip = time the `pong` arrived − time the `ping` was sent. The last 10 round trips are kept.

- **Latency** is the median round trip.
- **Jitter** is the median difference between one round trip and the next.

Medians are used because one slow reply does not move them. With an average, a single 1-second hiccup would look like a bad connection for 10 seconds. After every pong the browser sends a `report`.

## Delivery tiers

| Tier | Chart updates | Stay while latency is at most | and jitter is at most |
|---|---|---|---|
| full | up to 10 per second | 150 ms | 50 ms |
| degraded | up to 2 per second | 400 ms | 150 ms |
| minimal | up to 1 every 2 seconds | no limit | no limit |

Why these numbers: 10 per second matches the market step and looks continuous. 2 per second still feels live. One every 2 seconds keeps the price useful at a fraction of the data. Up to 150 ms is a normal connection, and past 400 ms the delay is easy to notice.

These are upper limits. If no trade happened, nothing is sent. That is why the full tier usually shows 6 to 9 per second.

**Hysteresis** (`tier.service.js`):

- Down one tier after **3 bad reports in a row** (about 3 s).
- Up one tier after **5 good reports in a row** (about 5 s). Good means under **80%** of the better tier's limits, so going from degraded to full needs 120 ms and 40 ms.
- Anything in between resets both counts, so a connection near a limit stays where it is.
- One tier at a time. Going down is quicker than going up.

**Missing reports:** every 5 s without a report moves the connection down one tier. It climbs back with good reports as usual.

**Dropped connection:** the tier belongs to the connection and is removed with it. A new connection starts at full and is judged again. The browser sends its forced tier again if one was set.

**Why candles stay correct:** every trade updates the candles before any tier is looked at. A tier only decides *when* a connection is sent the current candles. The server remembers the last candle each connection saw and sends every candle from that one on. If a candle closed between two slow updates, its final values are included.

## Chart synchronization

1. Subscribe, and wait for `subscribed`.
2. Request history. Hold live candles that arrive meanwhile.
3. Join both lists by start time. If both have the same candle, the higher `lastTradeId` wins. This also removes duplicates.
4. Later updates are joined the same way.

Changing the interval cancels the old history request, and a reply that still arrives is ignored. Live updates name their interval, so late ones for the old interval are ignored too. A failed history request is shown and tried again every second.

## Order book synchronization

1. Updates of the chosen market start arriving after `subscribed`. Hold them.
2. Request the REST snapshot.
3. Skip held updates that the snapshot already includes. Apply the rest in order.
4. After that, each update must be exactly the previous `seq` + 1. Older ones are ignored. If one is missing, the book is marked stale, a new snapshot is requested, and updates are held again.

## Reconnecting and stale data

- After a drop, the browser waits 0.5 s, 1 s, 2 s and so on up to 10 s, with some randomness. It reconnects at once when the network comes back.
- If the browser reports it is offline, or nothing arrives for 3 s, the connection is treated as dead. The book sends 10 updates a second, so silence is never normal. A new connection gets 10 s to open.
- On reconnect it subscribes again, then reloads history and the book.
- The header says "Live" only when the order book is in sync too. Until then it says "Syncing".
- Old values stay visible but dimmed, with a "Stale" label and the time they are from. Each panel clears only when its own data is fresh.
- **Hidden tab:** pings stop, so the server moves the connection to minimal after about 10 s. When the tab returns, pings start again and the tier climbs back. If the browser had frozen the tab, it reconnects.
- **Bad messages** are logged and skipped, on both sides.
- **Clean up:** leaving the page closes the socket, stops the timers and cancels requests. The server drops connections that stop answering its own 30 s ping, or that fall more than 1 MB behind.

## Debug controls

They affect only your own connection.

| Control | What it does |
|---|---|
| Auto / Full / Degraded / Minimal | Forces a tier. The automatic tier keeps running and is shown beside it |
| Added latency | The server delays its pongs, so the **automatic** tiers can be seen working. 250 ms gives degraded, 600 ms gives minimal |
| Skip a book update | The server leaves out one update. The browser notices and resyncs |
| Send bad message | The server sends broken JSON |
| Drop connection | The server cuts the connection |

## Limits

- A REST request that does not answer within 5 s fails and is tried again.
- A connection that sends more than 20 messages in a second is closed (code 1008). The web app sends about 2.
- The server takes 5,000 connections (`MAX_CLIENTS`). After that, new ones are asked to come back later (code 1013).
- If the server clock steps back, trades join the newest candle, so candles never go out of order.
- Unknown markets, tiers, intervals, actions and message types get an `error` reply.

## Tests

```bash
cd node.tickr && npm test
cd app.tickr && npm test
```

The backend tests cover tiers (stepping down, stepping up, missing reports, forced), candle values when the clock steps back, the same seed giving the same market, and all four markets. The web app tests the order book's snapshot, missing-update recovery and duplicate handling, plus candles, latency, message checks and watchlist order.

## Packages

- Backend: `express`, `ws`, `cors`.
- Web app: `next`, `react`, `zustand` (state), `lightweight-charts` (draws candles from our own data, fetches nothing), `geist` (font), `tailwindcss`.

## Deployment

The two parts deploy separately. The backend needs a host that keeps one process running, because the market lives in memory and sockets stay open. Serverless hosting does not fit it.

- **Backend on Render:** New → Blueprint → choose this repo. `render.yaml` and the backend's `Dockerfile` do the rest. Set `CORS_ORIGIN` to the web app's address. Any other Docker host works too.
- **Web app on Vercel:** import the repo, set the root directory to `app.tickr`, and set `NEXT_PUBLIC_API_URL` to the backend's `https://` address. It is read at build time, so redeploy after changing it.

GitHub Actions builds every image on each push (`.github/workflows/build.yml`).

## Known limitations

- The market is only in memory. A restart begins again from the seed, and clients recover by themselves.
- One backend process only. Several would each have their own market. In a test on one laptop, 2,000 browsers used about a third of one CPU core.
- Order book updates are not slowed by the tier, since only the chart is adaptive.
- The tier is judged on round-trip time, not bandwidth. A client that cannot keep up is dropped and reconnects.
- Only the newest 500 candles are available. Scrolling back does not load more.
