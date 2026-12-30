import { formatPrice, formatQty } from '@/lib/format'
import { useMarketStore } from '@/lib/marketStore'
import type { PriceLevel, Side } from '@/lib/types'
import Panel from './Panel'

type Row = { price: number; qty: number; total: number }

// Adds a running total to each level, starting from the best price.
function addTotals(levels: PriceLevel[]): Row[] {
  let total = 0
  return levels.map(([price, qty]) => {
    total += qty
    return { price, qty, total }
  })
}

function BookRow({ row, side, largest }: { row: Row; side: Side; largest: number }) {
  const isBid = side === 'bid'
  return (
    <li data-testid={side} className="relative grid flex-1 grid-cols-3 items-center px-4 py-0.5 text-right">
      <span
        className={`absolute inset-y-px right-0 w-full origin-right opacity-20 ${isBid ? 'bg-up' : 'bg-down'}`}
        style={{ transform: `scaleX(${row.total / largest})` }}
      />
      <span className={`relative text-left ${isBid ? 'text-up' : 'text-down'}`}>{formatPrice(row.price)}</span>
      <span className="relative">{formatQty(row.qty)}</span>
      <span className="relative text-muted">{formatQty(row.total)}</span>
    </li>
  )
}

export default function OrderBook() {
  const symbol = useMarketStore((state) => state.symbol)
  const bids = useMarketStore((state) => state.bids)
  const asks = useMarketStore((state) => state.asks)
  const isBookLive = useMarketStore((state) => state.isBookLive)

  const bidRows = addTotals(bids)
  const askRows = addTotals(asks)
  const largest = Math.max(bidRows.at(-1)?.total ?? 0, askRows.at(-1)?.total ?? 0)

  return (
    <Panel title="Order book" isStale={!isBookLive && bids.length > 0}>
      {bids.length === 0 ? (
        <p className="p-4 text-sm text-muted">Loading order book</p>
      ) : (
        <div className="flex h-full flex-col py-2 font-mono text-xs">
          <div className="grid grid-cols-3 px-4 pb-1 text-right font-sans text-muted">
            <span className="text-left">Price</span>
            <span>Size ({symbol.split('-')[0]})</span>
            <span>Total</span>
          </div>
          <ul className="flex flex-1 flex-col">
            {askRows.toReversed().map((row) => <BookRow key={row.price} row={row} side="ask" largest={largest} />)}
          </ul>
          <p className="my-1 border-y border-line px-4 py-1.5 text-muted">
            Spread <span className="text-ink">{formatPrice(asks[0][0] - bids[0][0])}</span>
          </p>
          <ul className="flex flex-1 flex-col">
            {bidRows.map((row) => <BookRow key={row.price} row={row} side="bid" largest={largest} />)}
          </ul>
        </div>
      )}
    </Panel>
  )
}
