import { useEffect, useState } from 'react'
import { formatPrice } from '@/lib/format'
import { marketClient } from '@/lib/marketClient'
import { useMarketStore } from '@/lib/marketStore'
import { applyOrder, loadOrder, moveSymbol, saveOrder } from '@/lib/watchlist'

export default function Watchlist() {
  const quotes = useMarketStore((state) => state.quotes)
  const selected = useMarketStore((state) => state.symbol)
  const isStale = useMarketStore((state) => state.staleSince !== null)
  const [order, setOrder] = useState<string[]>([])
  const [dragged, setDragged] = useState<string | null>(null)

  useEffect(() => setOrder(loadOrder()), [])

  if (quotes.length === 0) return null
  const symbols = applyOrder(quotes.map((quote) => quote.symbol), order)

  function move(symbol: string, to: number) {
    const newOrder = moveSymbol(symbols, symbol, to)
    setOrder(newOrder)
    saveOrder(newOrder)
  }

  return (
    <nav aria-label="Watchlist" className="flex shrink-0 items-stretch overflow-x-auto border-b border-line">
      <ul className="flex">
        {symbols.map((symbol, index) => {
          const { price, open } = quotes.find((quote) => quote.symbol === symbol)!
          const change = price !== null && open ? ((price - open) / open) * 100 : null
          return (
            <li
              key={symbol}
              draggable
              onDragStart={(event) => {
                event.dataTransfer.effectAllowed = 'move'
                setDragged(symbol)
              }}
              onDragOver={(event) => {
                event.preventDefault()
                event.dataTransfer.dropEffect = 'move'
              }}
              onDrop={(event) => {
                event.preventDefault()
                if (dragged) move(dragged, index)
              }}
              onDragEnd={() => setDragged(null)}
              className={`border-r border-line ${dragged === symbol ? 'opacity-40' : ''}`}
            >
              <button
                type="button"
                aria-pressed={symbol === selected}
                onClick={() => marketClient.changeSymbol(symbol)}
                onKeyDown={(event) => {
                  if (!event.shiftKey) return
                  if (event.key === 'ArrowLeft') move(symbol, index - 1)
                  if (event.key === 'ArrowRight') move(symbol, index + 1)
                }}
                className="flex h-full cursor-grab items-baseline gap-3 px-4 py-2 text-sm whitespace-nowrap hover:bg-line aria-pressed:shadow-[inset_0_-2px_0_var(--color-accent)]"
              >
                <span className="font-medium">{symbol}</span>
                <span className={`font-mono ${isStale ? 'opacity-40' : ''}`}>{price === null ? '-' : formatPrice(price)}</span>
                {change !== null && (
                  <span className={`font-mono text-xs ${change >= 0 ? 'text-up' : 'text-down'} ${isStale ? 'opacity-40' : ''}`}>
                    {change >= 0 ? '+' : ''}{change.toFixed(2)}%
                  </span>
                )}
              </button>
            </li>
          )
        })}
      </ul>
      <p className="self-center px-4 text-xs whitespace-nowrap text-muted">Drag to reorder, or Shift + arrow keys</p>
    </nav>
  )
}
