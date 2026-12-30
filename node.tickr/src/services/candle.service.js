const config = require('../config')

// Keeps the candles and recent trades of one market.
function createCandles() {
  const candles = {} // interval -> list of candles, oldest first
  for (const interval of Object.keys(config.intervals)) candles[interval] = []

  const recentTrades = [] // newest last

  // Every trade goes through here, whatever tier the clients are on.
  function addTrade(trade) {
    recentTrades.push(trade)
    if (recentTrades.length > config.maxTrades) recentTrades.shift()

    for (const [interval, length] of Object.entries(config.intervals)) {
      const list = candles[interval]
      const last = list.at(-1)
      // If the server clock steps back, the trade joins the newest candle instead of reopening an old one.
      const time = Math.max(Math.floor(trade.time / length) * length, last?.time ?? 0)

      if (last?.time === time) {
        last.high = Math.max(last.high, trade.price)
        last.low = Math.min(last.low, trade.price)
        last.close = trade.price
        last.volume += trade.qty
        last.lastTradeId = trade.id
      } else {
        list.push({
          time,
          open: trade.price,
          high: trade.price,
          low: trade.price,
          close: trade.price,
          volume: trade.qty,
          lastTradeId: trade.id,
        })
        if (list.length > config.maxCandles) list.shift()
      }
    }
  }

  const getCandles = (interval) => candles[interval]
  const getCandlesFrom = (interval, time) => candles[interval].filter((c) => c.time >= time)
  const getTradesAfter = (id) => recentTrades.filter((t) => t.id > id)

  // Open, high, low and volume of the last 24 hours, built from the 5m candles.
  function getDayStats() {
    const day = candles['5m'].slice(-288)
    if (day.length === 0) return null
    return {
      open: day[0].open,
      high: Math.max(...day.map((c) => c.high)),
      low: Math.min(...day.map((c) => c.low)),
      volume: day.reduce((sum, c) => sum + c.volume, 0),
    }
  }

  const getState = () => ({ candles, trades: recentTrades })

  function loadState(state) {
    for (const interval of Object.keys(candles)) candles[interval] = state.candles[interval]
    recentTrades.splice(0, recentTrades.length, ...state.trades)
  }

  return { addTrade, getCandles, getCandlesFrom, getTradesAfter, getDayStats, getState, loadState }
}

module.exports = { createCandles }
