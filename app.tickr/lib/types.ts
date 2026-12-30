// Prices are whole cents. Quantities are whole 0.0001 units (of BTC, ETH, ...). Times are UTC milliseconds.

export type Interval = '10s' | '1m' | '5m'
export type TierName = 'full' | 'degraded' | 'minimal'
export type Side = 'bid' | 'ask'
export type PriceLevel = [price: number, qty: number]

export type Trade = {
  id: number
  time: number
  price: number
  qty: number
  side: 'buy' | 'sell'
}

export type Candle = {
  time: number
  open: number
  high: number
  low: number
  close: number
  volume: number
  lastTradeId: number
}

export type DayStats = { open: number; high: number; low: number; volume: number }

export type Quote = { symbol: string; price: number | null; open: number | null }

export type BookSnapshot = { seq: number; bids: PriceLevel[]; asks: PriceLevel[] }
export type BookUpdate = { type: 'book'; symbol?: string; seq: number; changes: [side: Side, price: number, qty: number][] }

export type ServerMessage =
  | BookUpdate
  | { type: 'subscribed'; symbol?: string; interval: Interval; trades: Trade[]; stats: DayStats | null }
  | { type: 'chart'; symbol?: string; interval: Interval; candles: Candle[]; trades: Trade[]; stats: DayStats | null }
  | { type: 'tier'; tier: TierName; automaticTier: TierName; isForced: boolean; updatesPerSecond: number }
  | { type: 'quotes'; quotes: Quote[] }
  | { type: 'pong'; id: number }
  | { type: 'error'; error: string }
