import { fetchBook, fetchCandles, SOCKET_URL } from './api'
import { mergeCandles } from './candles'
import { LatencyMeter } from './latencyMeter'
import { addLog, DEFAULT_SYMBOL, useMarketStore } from './marketStore'
import { parseMessage } from './messages'
import { OrderBook } from './orderBook'
import type { BookUpdate, Candle, Interval, ServerMessage, TierName, Trade } from './types'

const TICK_MS = 1000
const SILENCE_LIMIT_MS = 3000 // book updates arrive 10 times a second, so 3 s of nothing means trouble
const CONNECT_LIMIT_MS = 10_000
const RETRY_MS = 1000
const MAX_RECONNECT_MS = 10_000
const RATE_WINDOW_MS = 10_000
const BOOK_ROWS = 10
const MAX_TRADES = 30

type DebugAction = 'skipBookUpdate' | 'sendMalformed' | 'disconnect'

const store = useMarketStore

// Owns the WebSocket and the REST calls, and writes the results to the store.
// Components never talk to the network directly.
class MarketClient {
  private socket: WebSocket | null = null
  private tickTimer?: ReturnType<typeof setInterval>
  private reconnectTimer?: ReturnType<typeof setTimeout>
  private reconnectAttempts = 0
  private lastMessageAt = 0

  private book = new OrderBook()
  private bookRequest = new AbortController()

  private waitingCandles: Candle[] | null = [] // live candles held back until history arrives
  private historyRequest = new AbortController()

  private meter = new LatencyMeter()
  private pings = new Map<number, number>() // ping id -> time it was sent
  private nextPingId = 1

  private chartUpdateTimes: number[] = []
  private rateStartedAt = 0

  // ---- Start and stop ----

  start() {
    this.openSocket()
    this.tickTimer = setInterval(this.tick, TICK_MS)
    document.addEventListener('visibilitychange', this.handleVisibility)
    window.addEventListener('online', this.reconnectNow)
    window.addEventListener('offline', this.reconnectLater)
  }

  stop() {
    clearInterval(this.tickTimer)
    document.removeEventListener('visibilitychange', this.handleVisibility)
    window.removeEventListener('online', this.reconnectNow)
    window.removeEventListener('offline', this.reconnectLater)
    this.closeSocket()
  }

  // ---- Actions used by the UI ----

  changeSymbol(symbol: string) {
    if (symbol === store.getState().symbol) return
    this.bookRequest.abort()
    this.historyRequest.abort()
    this.book.reset()
    this.waitingCandles = []
    store.setState({
      symbol,
      candles: [],
      isChartLive: false,
      chartError: null,
      bids: [],
      asks: [],
      isBookLive: false,
      trades: [],
      stats: null,
    })
    this.subscribe()
  }

  changeInterval(interval: Interval) {
    if (interval === store.getState().interval) return
    this.historyRequest.abort()
    this.waitingCandles = []
    store.setState({ interval, candles: [], isChartLive: false, chartError: null })
    this.subscribe()
  }

  forceTier(tier: TierName | null) {
    store.setState({ forcedTier: tier })
    this.send({ type: 'forceTier', tier })
  }

  delayPongs(ms: number) {
    store.setState({ pongDelay: ms })
    this.send({ type: 'debug', action: 'delayPongs', ms })
  }

  debug(action: DebugAction) {
    this.send({ type: 'debug', action })
  }

  // ---- Connection ----

  private openSocket() {
    const socket = new WebSocket(SOCKET_URL)
    this.socket = socket
    this.lastMessageAt = Date.now()

    socket.onopen = () => {
      if (socket !== this.socket) return
      const { forcedTier, pongDelay } = store.getState()
      addLog('Connected')
      store.setState({ status: 'live' })
      this.subscribe()
      if (forcedTier) this.forceTier(forcedTier)
      if (pongDelay) this.delayPongs(pongDelay)
    }
    socket.onmessage = (event) => {
      if (socket !== this.socket) return
      this.lastMessageAt = Date.now()
      const message = parseMessage(event.data)
      if (message) this.handleMessage(message)
      else addLog('Ignored a malformed message')
    }
    socket.onclose = () => {
      if (socket === this.socket) this.reconnectLater()
    }
  }

  // Closes the socket and marks everything on screen as stale. Values stay visible.
  private closeSocket() {
    const socket = this.socket
    this.socket = null
    socket?.close()

    clearTimeout(this.reconnectTimer)
    this.bookRequest.abort()
    this.historyRequest.abort()
    this.book.reset()
    this.waitingCandles = []
    this.meter.reset()
    this.pings.clear()
    this.chartUpdateTimes = []

    store.setState((state) => ({
      status: state.status === 'live' ? 'reconnecting' : state.status,
      staleSince: state.staleSince ?? Date.now(),
      isBookLive: false,
      isChartLive: false,
      latency: null,
      jitter: null,
      tier: null,
      automaticTier: null,
      targetRate: null,
      effectiveRate: null,
      updateAges: [],
    }))
  }

  // Waits 0.5 s, 1 s, 2 s ... up to 10 s, with some randomness so clients do not all return at once.
  private reconnectLater = () => {
    if (store.getState().status === 'live') addLog('Connection lost, reconnecting')
    this.closeSocket()
    const longest = Math.min(500 * 2 ** this.reconnectAttempts, MAX_RECONNECT_MS)
    this.reconnectAttempts += 1
    this.reconnectTimer = setTimeout(() => this.openSocket(), longest * (0.5 + Math.random() / 2))
  }

  private reconnectNow = () => {
    this.closeSocket()
    this.openSocket()
  }

  private subscribe() {
    const { symbol, interval } = store.getState()
    this.send({ type: 'subscribe', symbol, interval })
  }

  private send(message: object) {
    if (this.socket?.readyState === WebSocket.OPEN) this.socket.send(JSON.stringify(message))
  }

  // ---- Runs once a second ----

  private tick = () => {
    if (document.hidden || !this.socket) return

    const isOpen = this.socket.readyState === WebSocket.OPEN
    if (Date.now() - this.lastMessageAt > (isOpen ? SILENCE_LIMIT_MS : CONNECT_LIMIT_MS)) {
      addLog('No answer from the server')
      this.reconnectLater()
      return
    }
    if (isOpen) {
      const id = this.nextPingId++
      this.pings.set(id, performance.now())
      this.send({ type: 'ping', id })
      this.updateRate()
    }
  }

  // A hidden tab stops pinging, so the server moves it to a slower tier by itself.
  private handleVisibility = () => {
    if (document.hidden) {
      addLog('Tab hidden, pings paused')
      return
    }
    addLog('Tab visible again')
    this.meter.reset()
    this.pings.clear()
    this.tick()
  }

  // ---- Incoming messages ----

  private handleMessage(message: ServerMessage) {
    // After switching market, a few messages of the old one can still arrive.
    if (message.type === 'book' || message.type === 'chart' || message.type === 'subscribed') {
      if ((message.symbol ?? DEFAULT_SYMBOL) !== store.getState().symbol) return
    }

    switch (message.type) {
      case 'book':
        return this.handleBookUpdate(message)

      case 'subscribed':
        if (message.interval !== store.getState().interval) return
        this.reconnectAttempts = 0
        this.waitingCandles = []
        store.setState({ trades: message.trades.toReversed(), stats: message.stats })
        if (!this.book.isSynced()) this.loadBook()
        return this.loadHistory(message.interval)

      case 'chart':
        if (message.interval !== store.getState().interval) return
        this.chartUpdateTimes.push(Date.now())
        this.updateRate()
        this.addTrades(message.trades)
        this.addCandles(message.candles)
        store.setState({ stats: message.stats })
        return

      case 'tier':
        addLog(`Tier is now ${message.tier}${message.isForced ? ' (forced)' : ''}`)
        this.chartUpdateTimes = []
        this.rateStartedAt = Date.now()
        store.setState({
          tier: message.tier,
          automaticTier: message.automaticTier,
          targetRate: message.updatesPerSecond,
          effectiveRate: null,
        })
        return

      case 'quotes':
        return store.setState({ quotes: message.quotes })

      case 'pong':
        return this.handlePong(message.id)

      case 'error':
        return addLog(`Server: ${message.error}`)
    }
  }

  private handlePong(id: number) {
    const sentAt = this.pings.get(id)
    if (sentAt === undefined) return
    this.pings.delete(id)
    const report = this.meter.add(performance.now() - sentAt)
    store.setState(report)
    this.send({ type: 'report', ...report })
  }

  private updateRate() {
    const now = Date.now()
    this.chartUpdateTimes = this.chartUpdateTimes.filter((time) => now - time < RATE_WINDOW_MS)
    const measuredFor = Math.min(now - this.rateStartedAt, RATE_WINDOW_MS)
    store.setState({
      updateAges: this.chartUpdateTimes.map((time) => now - time),
      effectiveRate: measuredFor < 2000 ? null : (this.chartUpdateTimes.length * 1000) / measuredFor,
    })
  }

  // ---- Order book ----

  private handleBookUpdate(update: BookUpdate) {
    if (!this.book.addUpdate(update)) {
      addLog(`Order book missed an update before #${update.seq}, reloading`)
      store.setState({ isBookLive: false })
      this.loadBook()
    } else if (this.book.isSynced()) {
      this.showBook()
    }
  }

  private async loadBook() {
    this.bookRequest.abort()
    const request = new AbortController()
    this.bookRequest = request

    try {
      const snapshot = await fetchBook(store.getState().symbol, request.signal)
      if (request.signal.aborted) return
      if (!this.book.loadSnapshot(snapshot)) throw new Error('snapshot is too old')
      addLog(`Order book synced at #${snapshot.seq}`)
      this.showBook()
    } catch (error) {
      if (request.signal.aborted) return
      addLog(`Order book not loaded: ${(error as Error).message}`)
      setTimeout(() => !request.signal.aborted && this.loadBook(), RETRY_MS)
    }
  }

  private showBook() {
    store.setState({ ...this.book.getTop(BOOK_ROWS), isBookLive: true })
    this.clearStaleWhenReady()
  }

  // ---- Candles and trades ----

  private async loadHistory(interval: Interval) {
    this.historyRequest.abort()
    const request = new AbortController()
    this.historyRequest = request

    try {
      const history = await fetchCandles(store.getState().symbol, interval, request.signal)
      if (request.signal.aborted) return // the interval or market changed while we were waiting
      const candles = mergeCandles(history, this.waitingCandles ?? [])
      this.waitingCandles = null
      store.setState({ candles, isChartLive: true, chartError: null })
      this.clearStaleWhenReady()
    } catch (error) {
      if (request.signal.aborted) return
      store.setState({ chartError: (error as Error).message })
      setTimeout(() => !request.signal.aborted && this.loadHistory(interval), RETRY_MS)
    }
  }

  private addCandles(candles: Candle[]) {
    if (this.waitingCandles) this.waitingCandles = mergeCandles(this.waitingCandles, candles)
    else store.setState((state) => ({ candles: mergeCandles(state.candles, candles) }))
  }

  private addTrades(trades: Trade[]) {
    store.setState((state) => {
      const newestId = state.trades[0]?.id ?? 0
      const added = trades.filter((trade) => trade.id > newestId).reverse()
      return { trades: [...added, ...state.trades].slice(0, MAX_TRADES) }
    })
  }

  private clearStaleWhenReady() {
    const { isBookLive, isChartLive, staleSince } = store.getState()
    if (staleSince && isBookLive && isChartLive) store.setState({ staleSince: null })
  }
}

export const marketClient = new MarketClient()
