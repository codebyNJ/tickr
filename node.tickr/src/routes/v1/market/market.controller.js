const config = require('../../../config')
const { markets } = require('../../../services/market.service')

// Finds the market in ?symbol=, or the default one. Answers with an error if it does not exist.
function findMarket(req, res) {
  const symbol = req.query.symbol ?? config.defaultSymbol
  if (Object.hasOwn(markets, symbol)) return { symbol, ...markets[symbol] }
  res.status(400).json({ error: `symbol must be one of: ${Object.keys(markets).join(', ')}` })
}

function getBook(req, res) {
  const market = findMarket(req, res)
  if (market) res.json(market.feed.getBookSnapshot())
}

function getCandles(req, res) {
  const { interval } = req.query
  if (!Object.hasOwn(config.intervals, interval)) {
    const allowed = Object.keys(config.intervals).join(', ')
    return res.status(400).json({ error: `interval must be one of: ${allowed}` })
  }
  const market = findMarket(req, res)
  if (market) res.json({ symbol: market.symbol, interval, candles: market.candles.getCandles(interval) })
}

module.exports = { getBook, getCandles }
