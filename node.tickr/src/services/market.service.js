const config = require('../config')
const { createCandles } = require('./candle.service')
const { createFeed } = require('./feed.service')

const symbols = Object.keys(config.symbols)
const markets = {} // symbol -> its feed and candles
symbols.forEach((symbol, i) => {
  markets[symbol] = { feed: createFeed(symbol, config.seed + i), candles: createCandles() }
})

// Moves every market once. Returns symbol -> book update.
function runStep(time) {
  const bookUpdates = {}
  for (const symbol of symbols) {
    const { feed, candles } = markets[symbol]
    const { trades, bookUpdate } = feed.step(time)
    trades.forEach(candles.addTrade)
    bookUpdates[symbol] = bookUpdate
  }
  return bookUpdates
}

// History comes from the same generator and the same candle code as live data.
function buildHistory() {
  const now = Date.now()
  const steps = (config.historyHours * 3_600_000) / config.stepMs
  for (let i = steps; i > 0; i--) runStep(now - i * config.stepMs)
}

function startMarket(onStep) {
  setInterval(() => onStep(runStep(Date.now())), config.stepMs)
}

// Latest price and 24 hour change of every market, for the watchlist.
function getQuotes() {
  return symbols.map((symbol) => {
    const { candles } = markets[symbol]
    const price = candles.getTradesAfter(0).at(-1)?.price ?? null
    return { symbol, price, open: candles.getDayStats()?.open ?? null }
  })
}

module.exports = { markets, runStep, buildHistory, startMarket, getQuotes }
