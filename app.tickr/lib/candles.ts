import type { Candle } from './types'

// Joins two lists into one candle per time slot, sorted by time.
// If both have the same slot, the one that has seen more trades is newer and wins.
export function mergeCandles(current: Candle[], incoming: Candle[]): Candle[] {
  const byTime = new Map(current.map((candle) => [candle.time, candle]))
  for (const candle of incoming) {
    const existing = byTime.get(candle.time)
    if (!existing || candle.lastTradeId >= existing.lastTradeId) byTime.set(candle.time, candle)
  }
  return [...byTime.values()].sort((a, b) => a.time - b.time)
}
