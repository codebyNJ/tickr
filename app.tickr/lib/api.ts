import { isCandle, isPriceLevel } from './messages'
import type { BookSnapshot, Candle, Interval } from './types'

const API_URL = (process.env.NEXT_PUBLIC_API_URL ?? 'http://localhost:4100').replace(/\/$/, '')

export const SOCKET_URL = `${API_URL.replace(/^http/, 'ws')}/ws`

async function getJson(path: string, signal: AbortSignal) {
  const response = await fetch(`${API_URL}/api/v1/market${path}`, { signal })
  if (!response.ok) throw new Error(`Request failed with status ${response.status}`)
  return response.json()
}

export async function fetchBook(signal: AbortSignal): Promise<BookSnapshot> {
  const book = await getJson('/book', signal)
  const isValid = Number.isSafeInteger(book?.seq) && book.bids?.every(isPriceLevel) && book.asks?.every(isPriceLevel)
  if (!isValid) throw new Error('Order book snapshot is not valid')
  return book
}

export async function fetchCandles(interval: Interval, signal: AbortSignal): Promise<Candle[]> {
  const body = await getJson(`/candles?interval=${interval}`, signal)
  if (!Array.isArray(body?.candles)) throw new Error('Candle history is not valid')
  return body.candles.filter(isCandle)
}
