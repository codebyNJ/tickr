const config = require('../config')

// All prices are whole cents and all quantities are whole 0.0001 BTC units.
// Whole numbers add up exactly, so volume and OHLC never pick up rounding errors.
const BOOK_LEVELS = 20

// Makes one market: its trades and its order book.
function createFeed(symbol, seed) {
  const { startPrice, priceStep } = config.symbols[symbol]

  // Small seeded random generator (mulberry32). Same seed = same market every run.
  function random() {
    seed = (seed + 0x6d2b79f5) | 0
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 2 ** 32
  }

  // Small sizes are common, large ones are rare.
  function randomQty(max) {
    const r = random()
    return 1 + Math.floor(r * r * r * max)
  }

  let fairPrice = startPrice
  let activity = 2 // drifts between quiet (1.2) and busy (4), so volume varies over time
  let tradeId = 0
  let bookSeq = 0
  const book = { bid: new Map(), ask: new Map() } // price -> quantity

  function setLevel(changes, side, price, qty) {
    if (qty > 0) book[side].set(price, qty)
    else book[side].delete(price)
    changes.push([side, price, qty])
  }

  // Moves the book so it surrounds the fair price, and changes one size on each side.
  function moveBook(changes) {
    const bestBid = Math.floor(fairPrice / priceStep) * priceStep
    const ranges = {
      bid: { from: bestBid - (BOOK_LEVELS - 1) * priceStep, to: bestBid },
      ask: { from: bestBid + priceStep, to: bestBid + BOOK_LEVELS * priceStep },
    }

    for (const side of ['bid', 'ask']) {
      const { from, to } = ranges[side]
      for (const price of book[side].keys()) {
        if (price < from || price > to) setLevel(changes, side, price, 0)
      }
      for (let price = from; price <= to; price += priceStep) {
        if (!book[side].has(price)) setLevel(changes, side, price, randomQty(30_000))
      }
      const changed = from + Math.floor(random() * BOOK_LEVELS) * priceStep
      setLevel(changes, side, changed, randomQty(30_000))
    }
  }

  // A buyer takes from the lowest ask, a seller takes from the highest bid.
  function makeTrade(changes, time) {
    const side = random() < 0.5 ? 'buy' : 'sell'
    const bookSide = side === 'buy' ? 'ask' : 'bid'
    const prices = [...book[bookSide].keys()]
    const price = side === 'buy' ? Math.min(...prices) : Math.max(...prices)
    const available = book[bookSide].get(price)
    const qty = Math.min(randomQty(8_000), available)

    setLevel(changes, bookSide, price, available - qty)
    tradeId += 1
    return { id: tradeId, time, price, qty, side }
  }

  // One step of the market: the price drifts, the book follows, some trades happen.
  function step(time) {
    const changes = []
    fairPrice *= 1 + (random() + random() + random() - 1.5) * 0.00004
    moveBook(changes)

    const trades = []
    activity = Math.min(4, Math.max(1.2, activity + (random() - 0.5) * 0.06))
    const tradeCount = Math.floor(random() * activity)
    for (let i = 0; i < tradeCount; i++) trades.push(makeTrade(changes, time))

    bookSeq += 1
    return { trades, bookUpdate: { type: 'book', symbol, seq: bookSeq, changes } }
  }

  function getBookSnapshot() {
    return {
      symbol,
      seq: bookSeq,
      bids: [...book.bid].sort((a, b) => b[0] - a[0]),
      asks: [...book.ask].sort((a, b) => a[0] - b[0]),
    }
  }

  // ---- Used only with Kafka: save the feed, load it, and repeat a step made by the engine ----

  const getGenerator = () => ({ seed: seed >>> 0, fairPrice, activity })

  function setGenerator(generator) {
    seed = generator.seed | 0
    fairPrice = generator.fairPrice
    activity = generator.activity
  }

  const getState = () => ({ generator: getGenerator(), tradeId, snapshot: getBookSnapshot() })

  function loadState(state) {
    setGenerator(state.generator)
    tradeId = state.tradeId
    bookSeq = state.snapshot.seq
    book.bid = new Map(state.snapshot.bids)
    book.ask = new Map(state.snapshot.asks)
  }

  function applyStep({ generator, trades, update }) {
    setGenerator(generator)
    tradeId = trades.at(-1)?.id ?? tradeId
    bookSeq = update.seq
    for (const [side, price, qty] of update.changes) setLevel([], side, price, qty)
  }

  return { step, getBookSnapshot, getGenerator, getState, loadState, applyStep }
}

module.exports = { createFeed }
