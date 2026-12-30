# Tickr

A simulated crypto market with a live chart that sends fewer updates to slow connections, without ever changing the candles themselves.

The backend is written three times, in Node.js, Go and Python. All three speak the same protocol and use the same seeded generator, so for the same seed they produce the same BTC-USD trades, book and candles. The web app works with any of them. The Node.js one also has three more markets, for the watchlist.

| Folder | What it is |
|---|---|
| `node.tickr/` | Backend in Node.js: Express and `ws` |
| `go.tickr/` | Backend in Go: standard library and `coder/websocket` |
| `py.tickr/` | Backend in Python: FastAPI and Uvicorn |
| `app.tickr/` | Web app: Next.js (App Router), TypeScript, Zustand, Tailwind |
| `docs/demo.mp4` | Screen recording |

## Run it

With Docker, one command starts a backend and the web app:

```bash
BACKEND=go docker compose up --build      # or node, or py
```

Open http://localhost:3400. The backend is at http://localhost:4100 and ws://localhost:4100/ws.

Without Docker, start one backend and the web app in two terminals:

```bash
cd node.tickr && npm install && npm run dev          # Node.js 22+
cd go.tickr && go run ./cmd/tickr                    # Go 1.26+
cd py.tickr && uv run python -m app.main             # uv, Python 3.13+. Takes about 8 s to build history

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
| `ROLE` | `all` | `all`, `engine` or `server`. See Scaling with Kafka |
| `KAFKA_BROKER` | `localhost:9092` | Used by `engine` and `server` |

## Architecture

Each backend has the same parts:

| Part | Node.js (`src/`) | Go (`internal/`) | Python (`app/`) |
|---|---|---|---|
| Every number you might tune | `config/index.js` | `config/config.go` | `config.py` |
| Makes trades and the book | `services/feed.service.js` | `service/feed.go` | `services/feed.py` |
| Turns trades into candles | `services/candle.service.js` | `service/candles.go` | `services/candles.py` |
| Decides each connection's tier | `services/tier.service.js` | `service/tier.go` | `services/tier.py` |
| Runs the feed | `services/market.service.js` | `service/market.go` | `services/market.py` |
| Kafka, only when scaled | `services/log.service.js` | `service/engine.go`, `log.go` | `services/engine.py` |
| REST | `routes/v1/market/` | `handler/rest.go` | `routes/market.py` |
| WebSocket | `socket/market.socket.js` | `handler/hub.go`, `client.go` | `socket.py` |

And the web app:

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

### How each backend handles many clients at once

- **Node.js** runs one piece of code at a time. A market step always finishes before a request is answered, so nobody sees a half-finished book. No locks are needed.
- **Python** works the same way on one `asyncio` event loop. Each client has its own queue and a task that empties it, so waiting for a slow client never delays the others.
- **Go** runs in parallel on all CPU cores. One goroutine moves the market and a read-write lock protects it. Each client has one goroutine that owns all of that client's state, and the others reach it only through channels. A client whose channel is full is dropped and starts again from a snapshot, so the market never waits for anyone.

Data flows one way: backend → `marketClient` → store → components.

**App Router**, because it is the Next.js default and this is one page. The page is a client component since everything on it is live. The layout stays on the server.

**Zustand** for state, because the data arrives outside React, from a socket. The client can write to the store without hooks, and each component subscribes only to the values it shows. An order book change does not re-render the chart. React Context would re-render everything about 20 times a second.

## Watchlist

With the Node.js backend, a strip under the header shows four markets: BTC, ETH, SOL and LTC. Each has its own feed, book and candles, made by the same code (`createFeed` and `createCandles`).

- **Click** a market to open it. The same connection is used, so the tier and its measurements carry on.
- **Drag** a market to move it, or focus it and press **Shift + left or right arrow**. The order is saved in the browser (`lib/watchlist.ts`).
- Prices in the strip update once a second on every tier.
- Book and chart messages carry their `symbol`, so messages of the old market that arrive after a switch are ignored.

Go, Python and the Kafka setup run BTC-USD only. The web app hides the strip when there is only one market.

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
| `GET /api/v1/market/book` | `{ symbol, seq, bids: [[price, qty]], asks: [[price, qty]] }`, best price first. Add `?symbol=ETH-USD` for another market (Node.js) |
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
| `{ type: "book", seq, changes: [[side, price, qty]] }` | Every step. A quantity of 0 removes the price |
| `{ type: "subscribed", interval, trades, stats }` | Subscription is active, with the latest 30 trades |
| `{ type: "chart", interval, candles, trades, stats }` | Paced by the tier |
| `{ type: "quotes", quotes: [{ symbol, price, open }] }` | Watchlist prices, once a second. Node.js only |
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

**Hysteresis** (the tier file in each backend):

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

1. Updates start arriving when the socket opens. Hold them.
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
- **Clean up:** leaving the page closes the socket, stops the timers and cancels requests. The server drops connections that stop answering its own 30 s ping, or that fall too far behind (1 MB in Node.js, 10 s in Go, 300 messages in Python).

## Debug controls

They affect only your own connection.

| Control | What it does |
|---|---|
| Auto / Full / Degraded / Minimal | Forces a tier. The automatic tier keeps running and is shown beside it |
| Added latency | The server delays its pongs, so the **automatic** tiers can be seen working. 250 ms gives degraded, 600 ms gives minimal |
| Skip a book update | The server leaves out one update. The browser notices and resyncs |
| Send bad message | The server sends broken JSON |
| Drop connection | The server cuts the connection |

## Scaling with Kafka

One process is enough for a few thousand browsers. To go past that, the same code splits into two roles:

```
engine  ->  Kafka topic "market"  ->  server 1  ->  browsers
(one)       (the ordered log)     ->  server 2  ->  browsers
                                  ->  server N  ->  browsers
```

```bash
BACKEND=go docker compose -f docker-compose.kafka.yml up --build
```

This starts Kafka, one engine and two servers, on ports 4100 and 4101. Without Kafka nothing changes: `ROLE=all` is the default and runs everything in one process.

| Role | What it does |
|---|---|
| `engine` | Makes the market. Writes every step to Kafka and waits until it is stored. Every minute it also writes the full state |
| `server` | Reads the last saved state, then every step after it. Serves REST and WebSocket. Tiers live here, because they belong to a connection |

- **Every server has the same market.** Kafka keeps one order, so `seq`, `trade.id` and candles are equal everywhere. A browser can reconnect to any server.
- **A server dies:** its browsers reconnect. With a load balancer in front they land on another server.
- **The engine dies:** the market pauses. The new engine reads the log and continues from the last step, so `seq` never goes back.
- **A message arrives twice:** its `seq` is not new, so it is skipped.
- **Languages can be mixed.** All three write the same messages: `ENGINE=go BACKEND=node` works.

Run only one engine. Two would write two different markets. More symbols would mean one engine and one partition per symbol.

### What one process can hold

2,000 browsers on the fastest tier, on one laptop with the test clients on the same machine. All three delivered every update on time (10 a second).

| Backend | CPU (100% = one core) | Memory |
|---|---|---|
| Node.js | 24% | 101 MB |
| Python | 74% | 246 MB |
| Go | 111% | 136 MB |

Go used the most CPU in total here, but it can spread over all cores. Node.js and Python stop at one core per process. Real networks cost more than this test, so read these as a comparison, not a promise.

### What was left out, and when to add it

| Tool | Add it when |
|---|---|
| Redis or Valkey | Servers need to share something that changes often, such as logins or rate limits per user. The market itself already reaches every server through Kafka |
| ClickHouse | People want months of candles. One more reader of the same topic would store the trades, and REST would read old candles from it |
| Load balancer | Always, once there are two servers. Any one that supports WebSocket works, with no sticky sessions, because no server holds anything special |

## Limits

- A REST request that does not answer within 5 s fails and is tried again.
- A connection that sends more than 20 messages in a second is closed (code 1008). The web app sends about 2.
- The server takes 5,000 connections (`MAX_CLIENTS`). After that, new ones are asked to come back later (code 1013).
- If the server clock steps back, trades join the newest candle, so candles never go out of order.
- Unknown tiers, intervals, actions and message types get an `error` reply.

## Tests

```bash
cd node.tickr && npm test
cd go.tickr && go test ./...
cd py.tickr && uv run pytest
cd app.tickr && npm test
```

The three backends have the same seven tests: stepping down, stepping up, missing reports, forced tiers, candle values, one that checks all three make the same market, and one that rebuilds the market from the Kafka messages. Node.js has one more, for the four markets. The web app tests the order book's snapshot, missing-update recovery and duplicate handling, plus candles, latency, message checks and watchlist order.

## Packages

- Node.js: `express`, `ws`, `cors`, `kafkajs`.
- Go: `github.com/coder/websocket`, `github.com/segmentio/kafka-go`. Everything else is the standard library.
- Python: `fastapi`, `uvicorn`, `aiokafka`.
- Web app: `next`, `react`, `zustand` (state), `lightweight-charts` (draws candles from our own data, fetches nothing), `geist` (font), `tailwindcss`.

## Deployment

The two parts deploy separately. The backend needs a host that keeps one process running, because the market lives in memory and sockets stay open. Serverless hosting does not fit it.

- **Backend on Render:** New → Blueprint → choose this repo. `render.yaml` and the backend's `Dockerfile` do the rest. It deploys the Node.js version; change `rootDir` for another one. Set `CORS_ORIGIN` to the web app's address. Any other Docker host works too.
- **Web app on Vercel:** import the repo, set the root directory to `app.tickr`, and set `NEXT_PUBLIC_API_URL` to the backend's `https://` address. It is read at build time, so redeploy after changing it.

GitHub Actions builds every image on each push (`.github/workflows/build.yml`).

## Known limitations

- Without Kafka the market is only in memory. A restart begins again from the seed, and clients recover by themselves.
- With Kafka there is one engine and one Kafka broker. If either is down the market pauses until it is back.
- Order book updates are not slowed by the tier, since only the chart is adaptive.
- The tier is judged on round-trip time, not bandwidth. A client that cannot keep up is dropped and reconnects.
- Only the newest 500 candles are available. Scrolling back does not load more.
- The watchlist needs the Node.js backend in one process. With Kafka, each market would get its own engine and partition.
