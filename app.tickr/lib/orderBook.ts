import type { BookSnapshot, BookUpdate, PriceLevel } from './types'

// Local order book: one REST snapshot plus every WebSocket update after it, in order.
export class OrderBook {
  private bids = new Map<number, number>()
  private asks = new Map<number, number>()
  private seq: number | null = null // null means "waiting for a snapshot"
  private waiting: BookUpdate[] = []

  reset() {
    this.seq = null
    this.waiting = []
  }

  // Returns false when an update is missing. The caller must then load a new snapshot.
  addUpdate(update: BookUpdate): boolean {
    if (this.seq === null) {
      this.waiting.push(update)
      return true
    }
    if (update.seq <= this.seq) return true // already included, ignore

    if (update.seq !== this.seq + 1) {
      this.seq = null
      this.waiting = [update]
      return false
    }

    for (const [side, price, qty] of update.changes) {
      const levels = side === 'bid' ? this.bids : this.asks
      if (qty === 0) levels.delete(price)
      else levels.set(price, qty)
    }
    this.seq = update.seq
    return true
  }

  // Loads the snapshot, then replays the updates that arrived while it was on its way.
  // Returns false when the snapshot is too old to connect to those updates.
  loadSnapshot(snapshot: BookSnapshot): boolean {
    this.bids = new Map(snapshot.bids)
    this.asks = new Map(snapshot.asks)
    this.seq = snapshot.seq

    const waiting = this.waiting
    this.waiting = []
    for (const update of waiting) this.addUpdate(update)
    return this.isSynced()
  }

  isSynced() {
    return this.seq !== null
  }

  getTop(count: number): { bids: PriceLevel[]; asks: PriceLevel[] } {
    return {
      bids: [...this.bids].sort((a, b) => b[0] - a[0]).slice(0, count),
      asks: [...this.asks].sort((a, b) => a[0] - b[0]).slice(0, count),
    }
  }
}
