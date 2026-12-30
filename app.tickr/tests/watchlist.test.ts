import assert from 'node:assert/strict'
import test from 'node:test'
import { applyOrder, moveSymbol } from '../lib/watchlist.ts'

test('moving a symbol puts it exactly where it was dropped', () => {
  assert.deepEqual(moveSymbol(['A', 'B', 'C'], 'A', 2), ['B', 'C', 'A'])
  assert.deepEqual(moveSymbol(['A', 'B', 'C'], 'C', 0), ['C', 'A', 'B'])
  assert.deepEqual(moveSymbol(['A', 'B', 'C'], 'A', -1), ['A', 'B', 'C'])
  assert.deepEqual(moveSymbol(['A', 'B', 'C'], 'C', 3), ['A', 'B', 'C'])
})

test('a saved order survives added, removed and repeated symbols', () => {
  assert.deepEqual(applyOrder(['A', 'B', 'C'], ['C', 'GONE', 'A', 'C']), ['C', 'A', 'B'])
  assert.deepEqual(applyOrder(['A', 'B'], []), ['A', 'B'])
})
