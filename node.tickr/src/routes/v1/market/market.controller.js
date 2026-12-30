const config = require('../../../config')
const feed = require('../../../services/feed.service')
const candleService = require('../../../services/candle.service')

const getBook = (req, res) => res.json(feed.getBookSnapshot())

function getCandles(req, res) {
  const { interval } = req.query
  if (!Object.hasOwn(config.intervals, interval)) {
    const allowed = Object.keys(config.intervals).join(', ')
    return res.status(400).json({ error: `interval must be one of: ${allowed}` })
  }
  res.json({ symbol: config.symbol, interval, candles: candleService.getCandles(interval) })
}

module.exports = { getBook, getCandles }
