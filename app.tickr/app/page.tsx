'use client'

import CandleChart from '@/components/CandleChart'
import ConnectionPanel from '@/components/ConnectionPanel'
import DebugPanel from '@/components/DebugPanel'
import MarketHeader from '@/components/MarketHeader'
import OrderBook from '@/components/OrderBook'
import RecentTrades from '@/components/RecentTrades'
import Watchlist from '@/components/Watchlist'
import { useMarketConnection } from '@/hooks/useMarketConnection'

export default function TradingPage() {
  useMarketConnection()

  return (
    <main className="flex min-h-dvh flex-col lg:h-dvh">
      <MarketHeader />
      <Watchlist />
      <div className="grid min-h-0 flex-1 gap-px bg-line md:grid-cols-2 lg:grid-cols-[minmax(0,1fr)_270px_270px] lg:grid-rows-[minmax(0,1fr)_auto]">
        <CandleChart />
        <OrderBook />
        <RecentTrades />
        <ConnectionPanel />
        <DebugPanel />
      </div>
    </main>
  )
}
