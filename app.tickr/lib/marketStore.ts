import { create } from 'zustand'
import type { Candle, DayStats, Interval, PriceLevel, Quote, TierName, Trade } from './types'

export const DEFAULT_SYMBOL = 'BTC-USD'

type MarketState = {
  status: 'connecting' | 'live' | 'reconnecting'
  staleSince: number | null

  symbol: string
  quotes: Quote[] // every market in the watchlist, empty if the backend has only one

  interval: Interval
  candles: Candle[]
  isChartLive: boolean
  chartError: string | null

  bids: PriceLevel[]
  asks: PriceLevel[]
  isBookLive: boolean

  trades: Trade[] // newest first
  stats: DayStats | null

  latency: number | null
  jitter: number | null
  tier: TierName | null
  automaticTier: TierName | null
  forcedTier: TierName | null
  targetRate: number | null
  effectiveRate: number | null
  updateAges: number[] // how long ago each recent chart update arrived, in ms

  pongDelay: number
  log: { id: number; time: number; text: string }[]
}

export const useMarketStore = create<MarketState>(() => ({
  status: 'connecting',
  staleSince: null,
  symbol: DEFAULT_SYMBOL,
  quotes: [],
  interval: '1m',
  candles: [],
  isChartLive: false,
  chartError: null,
  bids: [],
  asks: [],
  isBookLive: false,
  trades: [],
  stats: null,
  latency: null,
  jitter: null,
  tier: null,
  automaticTier: null,
  forcedTier: null,
  targetRate: null,
  effectiveRate: null,
  updateAges: [],
  pongDelay: 0,
  log: [],
}))

let nextLogId = 1

export function addLog(text: string) {
  const entry = { id: nextLogId++, time: Date.now(), text }
  useMarketStore.setState((state) => ({ log: [entry, ...state.log].slice(0, 30) }))
}
