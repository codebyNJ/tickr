import assert from 'node:assert/strict'
import test from 'node:test'
import { mergeCandles } from '../lib/candles.ts'
import { LatencyMeter } from '../lib/latencyMeter.ts'
import { parseMessage } from '../lib/messages.ts'
import { OrderBook } from '../lib/orderBook.ts'
import type { BookUpdate } from '../lib/types.ts'

const update = (seq: number, qty: number): BookUpdate => ({ type: 'book', symbol: 'BTC-USD', seq, changes: [['bid', 100, qty]] })
const snapshot = (seq: number, qty: number) => ({ seq, bids: [[100, qty] as [number, number]], asks: [] })
const bestBidSize = (book: OrderBook) => book.getTop(1).bids[0][1]

test('updates that arrive before the snapshot are replayed after it', () => {
  const book = new OrderBook()
  book.addUpdate(update(5, 50))
  book.addUpdate(update(6, 60))
  book.addUpdate(update(7, 70))
  assert.equal(book.loadSnapshot(snapshot(5, 50)), true)
  assert.equal(bestBidSize(book), 70)
})

test('a missing update stops the book until a new snapshot arrives', () => {
  const book = new OrderBook()
  book.loadSnapshot(snapshot(5, 50))
  assert.equal(book.addUpdate(update(7, 70)), false)
  assert.equal(book.isSynced(), false)
  assert.equal(book.loadSnapshot(snapshot(5, 50)), false) // too old, update 6 is still missing
  assert.equal(book.loadSnapshot(snapshot(6, 60)), true)
  assert.equal(bestBidSize(book), 70)
})

test('old and repeated updates are ignored, and a size of 0 removes the price', () => {
  const book = new OrderBook()
  book.loadSnapshot(snapshot(5, 50))
  assert.equal(book.addUpdate(update(5, 999)), true)
  assert.equal(bestBidSize(book), 50)
  book.addUpdate(update(6, 0))
  assert.deepEqual(book.getTop(1).bids, [])
})

test('duplicate candles become one, and the newer version wins', () => {
  const candle = (time: number, lastTradeId: number) => ({ time, open: 1, high: 1, low: 1, close: 1, volume: 1, lastTradeId })
  const merged = mergeCandles([candle(10, 1), candle(20, 9)], [candle(30, 12), candle(20, 5), candle(10, 4)])
  assert.deepEqual(merged.map((c) => [c.time, c.lastTradeId]), [[10, 4], [20, 9], [30, 12]])
})

test('one slow reply does not change latency or jitter much', () => {
  const meter = new LatencyMeter()
  let result = { latency: 0, jitter: 0 }
  for (const roundTrip of [40, 42, 41, 43, 1000, 42, 41, 40, 42, 41]) result = meter.add(roundTrip)
  assert.ok(result.latency < 50 && result.jitter < 10, JSON.stringify(result))
})

test('messages with wrong values are refused', () => {
  const bad = [
    'not json',
    'null',
    '{"type":"book","seq":1,"changes":[["banana",100,5]]}',
    '{"type":"tier","tier":"turbo","automaticTier":"full","updatesPerSecond":10}',
    '{"type":"chart","interval":"1m","candles":[],"trades":[],"stats":{"open":"x"}}',
  ]
  for (const raw of bad) assert.equal(parseMessage(raw), null, raw)
  assert.ok(parseMessage('{"type":"book","seq":1,"changes":[["bid",100,5]]}'))
})
