import type { Candle, PriceLevel, ServerMessage, Trade } from './types'

const isInteger = Number.isSafeInteger

const isTrade = (t: Trade) => isInteger(t?.id) && isInteger(t.time) && isInteger(t.price) && isInteger(t.qty)

export const isCandle = (c: Candle) =>
  [c?.time, c?.open, c?.high, c?.low, c?.close, c?.volume, c?.lastTradeId].every(isInteger)

export const isPriceLevel = (level: PriceLevel) => isInteger(level?.[0]) && isInteger(level?.[1])

const isListOf = <T>(list: T[], check: (item: T) => boolean) => Array.isArray(list) && list.every(check)

function isValid(message: ServerMessage) {
  switch (message?.type) {
    case 'book':
      return isInteger(message.seq) && isListOf(message.changes, ([, price, qty]) => isPriceLevel([price, qty]))
    case 'chart':
      return isListOf(message.candles, isCandle) && isListOf(message.trades, isTrade)
    case 'subscribed':
      return isListOf(message.trades, isTrade)
    case 'pong':
      return isInteger(message.id)
    case 'tier':
    case 'error':
      return true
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
