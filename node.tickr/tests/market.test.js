const test = require('node:test')
const assert = require('node:assert/strict')
const { createCandles } = require('../src/services/candle.service')
const { createFeed } = require('../src/services/feed.service')
const market = require('../src/services/market.service')
const tiers = require('../src/services/tier.service')

const START = 1_800_000_000_000
const GOOD = { latency: 20, jitter: 5 }
const BAD = { latency: 300, jitter: 5 }

const sendReports = (state, report, count) => {
  for (let i = 0; i < count; i++) tiers.addReport(state, report, START)
}
const tierName = (state) => tiers.getActiveTier(state).name

test('tier steps down only after 3 bad reports in a row', () => {
  const state = tiers.createTierState(START)
  sendReports(state, BAD, 2)
  sendReports(state, GOOD, 1)
  sendReports(state, BAD, 2)
  assert.equal(tierName(state), 'full')
  sendReports(state, BAD, 1)
  assert.equal(tierName(state), 'degraded')
})

test('tier steps up only after 5 clearly good reports', () => {
  const state = tiers.createTierState(START)
  sendReports(state, BAD, 3)
  sendReports(state, { latency: 140, jitter: 5 }, 20) // under the 150 ms limit, but not by enough
  assert.equal(tierName(state), 'degraded')
  sendReports(state, GOOD, 4)
  assert.equal(tierName(state), 'degraded')
  sendReports(state, GOOD, 1)
  assert.equal(tierName(state), 'full')
})

test('missing reports step the tier down every 5 seconds', () => {
  const state = tiers.createTierState(START)
  tiers.checkMissingReports(state, START + 4999)
  assert.equal(tierName(state), 'full')
  tiers.checkMissingReports(state, START + 5000)
  assert.equal(tierName(state), 'degraded')
  tiers.checkMissingReports(state, START + 10_000)
  assert.equal(tierName(state), 'minimal')
})

test('a forced tier hides the automatic one, and unknown names are refused', () => {
  const state = tiers.createTierState(START)
  assert.equal(tiers.forceTier(state, 'minimal'), true)
  assert.equal(tierName(state), 'minimal')
  assert.equal(tiers.forceTier(state, 'turbo'), false)
  assert.equal(tierName(state), 'minimal')
  tiers.forceTier(state, null)
  assert.equal(tierName(state), 'full')
})

test('candles add up, even when the clock steps back', () => {
  const trades = [
    { id: 1, time: START + 60_100, price: 100, qty: 1 },
    { id: 2, time: START + 60_200, price: 130, qty: 2 },
    { id: 3, time: START + 59_900, price: 90, qty: 3 }, // clock stepped back over the minute
    { id: 4, time: START + 60_300, price: 110, qty: 4 },
  ]
  const candles = createCandles()
  trades.forEach(candles.addTrade)
  assert.deepEqual(candles.getCandles('1m'), [
    { time: START + 60_000, open: 100, high: 130, low: 90, close: 110, volume: 10, lastTradeId: 4 },
  ])
})

test('seed 42 always makes the same market, in every language', () => {
  const feed = createFeed('BTC-USD', 42)
  let last
  for (let i = 0; i < 10_000; i++) last = feed.step(START).trades.at(-1) ?? last
  assert.deepEqual(last, { id: 5897, time: START, price: 6411100, qty: 1388, side: 'buy' })
})

test('a server rebuilds the same market from the log', () => {
  const send = (message) => JSON.parse(JSON.stringify(message))
  const btc = market.markets['BTC-USD']
  const state = send(market.getStateMessage())
  const steps = Array.from({ length: 700 }, (_, i) => send(market.getStepMessage(market.runStep(btc, START + i * 100))))
  const expected = send(market.getStateMessage())

  assert.equal(market.applyMessage(steps[0]), null) // no state yet
  market.applyMessage(state)
  steps.forEach(market.applyMessage)
  assert.equal(market.applyMessage(steps.at(-1)), null) // delivered twice
  assert.deepEqual(send(market.getStateMessage()), expected)
})

test('every market in the watchlist moves by itself and keeps a sensible book', () => {
  for (const [symbol, { feed, candles }] of Object.entries(market.markets)) {
    for (let i = 0; i < 2000; i++) feed.step(START + i * 100).trades.forEach(candles.addTrade)
    const { bids, asks, symbol: name } = feed.getBookSnapshot()
    assert.equal(name, symbol)
    assert.ok(bids.length >= 10 && asks.length >= 10 && bids[0][0] < asks[0][0], symbol)
  }
  const prices = market.getQuotes().map((quote) => quote.price)
  assert.equal(new Set(prices).size, 4)
})
