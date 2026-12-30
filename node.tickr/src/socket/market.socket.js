const { WebSocketServer, WebSocket } = require('ws')
const config = require('../config')
const { getQuotes, markets } = require('../services/market.service')
const tierService = require('../services/tier.service')

const MAX_WAITING_BYTES = 1_000_000
const HEARTBEAT_MS = 30_000

function send(client, message) {
  if (client.socket.readyState === WebSocket.OPEN) client.socket.send(JSON.stringify(message))
}

// Tells the client about its tier, but only when something changed.
function sendTierIfChanged(client) {
  const message = tierService.describeTier(client.tier)
  const key = JSON.stringify(message)
  if (key === client.lastTierSent) return
  client.lastTierSent = key
  send(client, message)
}

function subscribe(client, symbol, interval) {
  const { candles } = markets[symbol]
  const trades = candles.getTradesAfter(0)
  client.symbol = symbol
  client.interval = interval
  client.lastTradeId = trades.at(-1)?.id ?? 0
  client.lastCandleTime = candles.getCandles(interval).at(-1)?.time ?? 0
  send(client, { type: 'subscribed', symbol, interval, trades, stats: candles.getDayStats() })
  send(client, { type: 'quotes', quotes: getQuotes() })
}

// Sends every candle touched since the last update. If a candle closed in between,
// its final values go out together with the new one, so slow tiers lose nothing.
function sendChart(client) {
  const { symbol, interval } = client
  const market = markets[symbol].candles
  const trades = market.getTradesAfter(client.lastTradeId)
  if (trades.length === 0) return

  const candles = market.getCandlesFrom(interval, client.lastCandleTime)
  client.lastTradeId = trades.at(-1).id
  client.lastCandleTime = candles.at(-1).time
  send(client, { type: 'chart', symbol, interval, candles, trades, stats: market.getDayStats() })
}

// Debug actions only touch the connection that asked for them.
function runDebugAction(client, message) {
  if (message.action === 'skipBookUpdate') client.skipNextBookUpdate = true
  else if (message.action === 'sendMalformed') client.socket.send('{"type":"chart","candles":[{"time":"oops"')
  else if (message.action === 'disconnect') client.socket.terminate()
  else if (message.action === 'delayPongs') client.pongDelay = Math.min(Math.max(Number(message.ms) || 0, 0), 5000)
  else send(client, { type: 'error', error: 'Unknown debug action' })
}

function isSendingTooMuch(client, now) {
  if (now - client.countingSince >= 1000) {
    client.countingSince = now
    client.messageCount = 0
  }
  client.messageCount += 1
  return client.messageCount > config.maxMessagesPerSecond
}

const isPositiveNumber = (value) => Number.isFinite(value) && value >= 0

function handleMessage(client, raw) {
  if (isSendingTooMuch(client, Date.now())) return client.socket.close(1008, 'Too many messages')

  let message
  try {
    message = JSON.parse(raw)
  } catch {
    return send(client, { type: 'error', error: 'Message is not valid JSON' })
  }

  switch (message?.type) {
    case 'subscribe': {
      const symbol = message.symbol ?? config.defaultSymbol
      if (!Object.hasOwn(markets, symbol)) return send(client, { type: 'error', error: 'Unknown symbol' })
      if (!Object.hasOwn(config.intervals, message.interval)) {
        return send(client, { type: 'error', error: 'Unknown interval' })
      }
      return subscribe(client, symbol, message.interval)
    }

    case 'ping': {
      const pong = { type: 'pong', id: message.id }
      if (client.pongDelay > 0) setTimeout(() => send(client, pong), client.pongDelay)
      else send(client, pong)
      return
    }

    case 'report':
      if (!isPositiveNumber(message.latency) || !isPositiveNumber(message.jitter)) {
        return send(client, { type: 'error', error: 'latency and jitter must be numbers' })
      }
      tierService.addReport(client.tier, message, Date.now())
      return sendTierIfChanged(client)

    case 'forceTier':
      if (!tierService.forceTier(client.tier, message.tier)) {
        return send(client, { type: 'error', error: 'Unknown tier' })
      }
      return sendTierIfChanged(client)

    case 'debug':
      return runDebugAction(client, message)

    default:
      return send(client, { type: 'error', error: 'Unknown message type' })
  }
}

function attachMarketSocket(server) {
  const wss = new WebSocketServer({ server, path: '/ws', maxPayload: 4096 })
  const clients = new Set()
  let stepCount = 0

  wss.on('connection', (socket) => {
    if (clients.size >= config.maxClients) return socket.close(1013, 'Server is full')

    const client = {
      socket,
      isAlive: true,
      symbol: config.defaultSymbol,
      interval: null,
      lastTradeId: 0,
      lastCandleTime: 0,
      tier: tierService.createTierState(Date.now()),
      lastTierSent: null,
      skipNextBookUpdate: false,
      pongDelay: 0,
      countingSince: 0,
      messageCount: 0,
    }
    clients.add(client)
    sendTierIfChanged(client)

    socket.on('message', (raw) => handleMessage(client, raw))
    socket.on('pong', () => { client.isAlive = true })
    socket.on('error', () => socket.terminate())
    socket.on('close', () => clients.delete(client))
  })

  // Drops connections that died without closing. Browsers answer these pings by themselves.
  const heartbeat = setInterval(() => {
    for (const client of clients) {
      if (!client.isAlive) client.socket.terminate()
      client.isAlive = false
      client.socket.ping()
    }
  }, HEARTBEAT_MS)
  wss.on('close', () => clearInterval(heartbeat))

  function onMarketStep(bookUpdates) {
    stepCount += 1
    const now = Date.now()
    const quotes = stepCount % config.stepsBetweenQuotes === 0 ? getQuotes() : null

    for (const client of clients) {
      // Too far behind: let it reconnect and start from a fresh snapshot.
      if (client.socket.bufferedAmount > MAX_WAITING_BYTES) {
        client.socket.terminate()
        continue
      }

      if (client.skipNextBookUpdate) client.skipNextBookUpdate = false
      else send(client, bookUpdates[client.symbol])
      if (quotes && client.interval) send(client, { type: 'quotes', quotes })

      tierService.checkMissingReports(client.tier, now)
      sendTierIfChanged(client)

      const { everySteps } = tierService.getActiveTier(client.tier)
      if (client.interval && stepCount % everySteps === 0) sendChart(client)
    }
  }

  return { onMarketStep }
}

module.exports = { attachMarketSocket }
