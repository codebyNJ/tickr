import { formatPrice, formatTime, formatVolume } from '@/lib/format'
import { useMarketStore } from '@/lib/marketStore'

const STATUS = {
  connecting: { label: 'Connecting', dot: 'bg-warn' },
  syncing: { label: 'Syncing', dot: 'bg-warn' },
  live: { label: 'Live', dot: 'bg-up' },
  reconnecting: { label: 'Reconnecting', dot: 'bg-down' },
}

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <div>
      <dt className="text-xs text-muted">{label}</dt>
      <dd className="font-mono text-sm">{value}</dd>
    </div>
  )
}

export default function MarketHeader() {
  const symbol = useMarketStore((state) => state.symbol)
  const trades = useMarketStore((state) => state.trades)
  const stats = useMarketStore((state) => state.stats)
  // An open socket is not enough to say "Live": the order book must be in sync too.
  const status = useMarketStore((state) => (state.status === 'live' && !state.isBookLive ? 'syncing' : state.status))
  const tier = useMarketStore((state) => state.tier)
  const staleSince = useMarketStore((state) => state.staleSince)

  const price = trades[0]?.price
  const isStale = staleSince !== null && price !== undefined

  const previousPrice = trades.find((trade) => trade.price !== price)?.price ?? price
  const isUp = price >= previousPrice
  const change = stats && price ? price - stats.open : null
  const sign = change !== null && change >= 0 ? '+' : '-'

  return (
    <header className="flex flex-wrap items-center gap-x-8 gap-y-3 border-b border-line px-4 py-3">
      <h1 className="text-lg font-semibold">{symbol}</h1>

      <div className={`flex items-baseline gap-3 transition-opacity ${isStale ? 'opacity-40' : ''}`}>
        <span data-testid="price" className={`font-mono text-3xl ${isUp ? 'text-up' : 'text-down'}`}>
          {price ? formatPrice(price) : '-'}
          <span className="ml-1 text-base" aria-label={isUp ? 'up' : 'down'}>{price ? (isUp ? '▲' : '▼') : ''}</span>
        </span>
        {stats && change !== null && (
          <span className={`font-mono text-sm ${change >= 0 ? 'text-up' : 'text-down'}`}>
            {sign}{formatPrice(Math.abs(change))} ({sign}{Math.abs((change / stats.open) * 100).toFixed(2)}%)
          </span>
        )}
      </div>

      {stats && (
        <dl className={`flex gap-6 transition-opacity ${isStale ? 'opacity-40' : ''}`}>
          <Stat label="24h high" value={formatPrice(stats.high)} />
          <Stat label="24h low" value={formatPrice(stats.low)} />
          <Stat label={`24h volume (${symbol.split('-')[0]})`} value={formatVolume(stats.volume)} />
        </dl>
      )}

      <div role="status" data-testid="status" className="ml-auto flex items-center gap-2 text-sm">
        <span className={`size-2 ${STATUS[status].dot}`} />
        {STATUS[status].label}
        {tier && <span className="text-muted">on {tier} updates</span>}
        {isStale && <span className="text-warn">Showing data from {formatTime(staleSince)} UTC</span>}
      </div>
    </header>
  )
}
