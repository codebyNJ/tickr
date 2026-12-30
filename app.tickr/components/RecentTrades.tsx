import { formatPrice, formatQty, formatTime } from '@/lib/format'
import { useMarketStore } from '@/lib/marketStore'
import Panel from './Panel'

export default function RecentTrades() {
  const symbol = useMarketStore((state) => state.symbol)
  const trades = useMarketStore((state) => state.trades)
  const isChartLive = useMarketStore((state) => state.isChartLive)
  const status = useMarketStore((state) => state.status)

  return (
    <Panel title="Recent trades" isStale={status !== 'live' && !isChartLive && trades.length > 0}>
      {trades.length === 0 ? (
        <p className="p-4 text-sm text-muted">Waiting for the first trade</p>
      ) : (
        <div className="flex h-96 flex-col py-2 font-mono text-xs md:h-[480px] lg:h-full">
          <div className="grid grid-cols-3 px-4 pb-1 text-right font-sans text-muted">
            <span className="text-left">Price</span>
            <span>Size ({symbol.split('-')[0]})</span>
            <span>Time (UTC)</span>
          </div>
          <ul className="min-h-0 flex-1 overflow-y-auto">
            {trades.map((trade) => (
              <li key={trade.id} data-testid="trade" className="grid grid-cols-3 px-4 py-0.5 text-right">
                <span className={`text-left ${trade.side === 'buy' ? 'text-up' : 'text-down'}`}>
                  {formatPrice(trade.price)}
                </span>
                <span>{formatQty(trade.qty)}</span>
                <span className="text-muted">{formatTime(trade.time)}</span>
              </li>
            ))}
          </ul>
        </div>
      )}
    </Panel>
  )
}
