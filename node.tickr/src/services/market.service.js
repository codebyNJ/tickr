const config = require('../config')
const feed = require('./feed.service')
const candleService = require('./candle.service')

function runStep(time) {
  const { trades, bookUpdate } = feed.step(time)
  trades.forEach(candleService.addTrade)
  return bookUpdate
}

// History comes from the same generator and the same candle code as live data.
function buildHistory() {
  const now = Date.now()
  const steps = (config.historyHours * 3_600_000) / config.stepMs
  for (let i = steps; i > 0; i--) runStep(now - i * config.stepMs)
}

function startMarket(onStep) {
  return setInterval(() => onStep(runStep(Date.now())), config.stepMs)
}

module.exports = { buildHistory, startMarket }
