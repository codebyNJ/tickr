import type { BookUpdate, Candle, DayStats, PriceLevel, Quote, ServerMessage, Trade } from './types'

const TIERS = ['full', 'degraded', 'minimal']
const INTERVALS = ['10s', '1m', '5m']

const isInteger = Number.isSafeInteger

const isTrade = (t: Trade) =>
  [t?.id, t?.time, t?.price, t?.qty].every(isInteger) && (t.side === 'buy' || t.side === 'sell')

export const isCandle = (c: Candle) =>
  [c?.time, c?.open, c?.high, c?.low, c?.close, c?.volume, c?.lastTradeId].every(isInteger)

export const isPriceLevel = (level: PriceLevel) => isInteger(level?.[0]) && isInteger(level?.[1])

const isBookChange = ([side, price, qty]: BookUpdate['changes'][number]) =>
  (side === 'bid' || side === 'ask') && isInteger(price) && isInteger(qty)

const isStats = (s: DayStats | null) => s === null || [s?.open, s?.high, s?.low, s?.volume].every(isInteger)

const isPriceOrNull = (price: number | null) => price === null || isInteger(price)

const isQuote = (q: Quote) => typeof q?.symbol === 'string' && isPriceOrNull(q.price) && isPriceOrNull(q.open)

const isListOf = <T>(list: T[], check: (item: T) => boolean) => Array.isArray(list) && list.every(check)

function isValid(message: ServerMessage) {
  switch (message?.type) {
    case 'book':
      return isInteger(message.seq) && isListOf(message.changes, isBookChange)
    case 'chart':
      return (
        INTERVALS.includes(message.interval) &&
        isListOf(message.candles, isCandle) &&
        isListOf(message.trades, isTrade) &&
        isStats(message.stats)
      )
    case 'subscribed':
      return INTERVALS.includes(message.interval) && isListOf(message.trades, isTrade) && isStats(message.stats)
    case 'tier':
      return (
        TIERS.includes(message.tier) &&
        TIERS.includes(message.automaticTier) &&
        Number.isFinite(message.updatesPerSecond)
      )
    case 'quotes':
      return isListOf(message.quotes, isQuote)
    case 'pong':
      return isInteger(message.id)
    case 'error':
      return typeof message.error === 'string'
    default:
      return false
  }
}

// Returns null for anything we cannot trust, so one bad message never breaks the app.
export function parseMessage(raw: string): ServerMessage | null {
  try {
    const message = JSON.parse(raw)
    return isValid(message) ? message : null
  } catch {
    return null
  }
}
