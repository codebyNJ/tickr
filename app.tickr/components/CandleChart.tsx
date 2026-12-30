import { useEffect, useRef, useState } from 'react'
import {
  CandlestickSeries,
  createChart,
  HistogramSeries,
  type IChartApi,
  type ISeriesApi,
  type UTCTimestamp,
} from 'lightweight-charts'
import { formatDateTime, formatPrice, formatQty, toPrice, toQty } from '@/lib/format'
import { marketClient } from '@/lib/marketClient'
import { useMarketStore } from '@/lib/marketStore'
import type { Candle, Interval } from '@/lib/types'
import ButtonGroup from './ButtonGroup'
import Panel from './Panel'

const UP = '#1a9e96'
const DOWN = '#e8552f'
const INTERVALS: { value: Interval; label: string }[] = [
  { value: '10s', label: '10s' },
  { value: '1m', label: '1m' },
  { value: '5m', label: '5m' },
]

const toChartTime = (candle: Candle) => (candle.time / 1000) as UTCTimestamp

const toBar = (candle: Candle) => ({
  time: toChartTime(candle),
  open: toPrice(candle.open),
  high: toPrice(candle.high),
  low: toPrice(candle.low),
  close: toPrice(candle.close),
})

const toVolumeBar = (candle: Candle) => ({
  time: toChartTime(candle),
  value: toQty(candle.volume),
  color: candle.close >= candle.open ? `${UP}55` : `${DOWN}55`,
})

function CandleDetails({ candle }: { candle: Candle }) {
  const values = [
    ['O', formatPrice(candle.open)],
    ['H', formatPrice(candle.high)],
    ['L', formatPrice(candle.low)],
    ['C', formatPrice(candle.close)],
    ['Vol', formatQty(candle.volume)],
  ]
  return (
    <div data-testid="candle-details" className="pointer-events-none absolute top-2 left-4 z-10 flex flex-wrap gap-x-4 font-mono text-xs">
      <span className="text-muted">{formatDateTime(candle.time)} UTC</span>
      {values.map(([label, value]) => (
        <span key={label}>
          <span className="text-muted">{label}</span> {value}
        </span>
      ))}
    </div>
  )
}

export default function CandleChart() {
  const interval = useMarketStore((state) => state.interval)
  const candles = useMarketStore((state) => state.candles)
  const isChartLive = useMarketStore((state) => state.isChartLive)
  const chartError = useMarketStore((state) => state.chartError)

  const container = useRef<HTMLDivElement>(null)
  const chart = useRef<IChartApi>(null)
  const priceSeries = useRef<ISeriesApi<'Candlestick'>>(null)
  const volumeSeries = useRef<ISeriesApi<'Histogram'>>(null)
  const drawn = useRef<{ first?: number; last?: number }>({})
  const [hoveredTime, setHoveredTime] = useState<number | null>(null)

  // Create the chart once and remove it when the page closes.
  useEffect(() => {
    const newChart = createChart(container.current!, {
      autoSize: true,
      layout: { background: { color: '#000000' }, textColor: '#9a9a9a', fontFamily: 'var(--font-geist-mono), monospace' },
      grid: { vertLines: { color: '#141414' }, horzLines: { color: '#141414' } },
      rightPriceScale: { borderColor: '#232323', scaleMargins: { top: 0.12, bottom: 0.22 } },
      timeScale: { borderColor: '#232323', timeVisible: true, rightOffset: 4 },
    })
    priceSeries.current = newChart.addSeries(CandlestickSeries, {
      upColor: UP, wickUpColor: UP, downColor: DOWN, wickDownColor: DOWN, borderVisible: false,
    })
    volumeSeries.current = newChart.addSeries(HistogramSeries, {
      priceScaleId: 'volume', priceLineVisible: false, lastValueVisible: false,
    })
    newChart.priceScale('volume').applyOptions({ scaleMargins: { top: 0.85, bottom: 0 } })
    newChart.subscribeCrosshairMove((event) => setHoveredTime(event.time ? Number(event.time) * 1000 : null))
    chart.current = newChart

    return () => {
      newChart.remove()
      drawn.current = {}
    }
  }, [])

  useEffect(() => {
    chart.current?.timeScale().applyOptions({ secondsVisible: interval === '10s' })
  }, [interval])

  // New history redraws everything. Live updates only touch the newest candles,
  // so the user's scroll and zoom position stays where it is.
  useEffect(() => {
    const first = candles[0]?.time
    const last = candles.at(-1)?.time

    if (first !== drawn.current.first || last === undefined) {
      priceSeries.current?.setData(candles.map(toBar))
      volumeSeries.current?.setData(candles.map(toVolumeBar))
      priceSeries.current?.priceScale().setAutoScale(true) // another market has other prices
      chart.current?.timeScale().setVisibleLogicalRange({ from: candles.length - 90, to: candles.length + 4 })
    } else {
      for (const candle of candles.filter((c) => c.time >= drawn.current.last!)) {
        priceSeries.current?.update(toBar(candle))
        volumeSeries.current?.update(toVolumeBar(candle))
      }
    }
    drawn.current = { first, last }
  }, [candles])

  const shownCandle = candles.find((candle) => candle.time === hoveredTime) ?? candles.at(-1)

  let notice = null
  if (chartError) notice = `Could not load history: ${chartError}. Trying again.`
  else if (candles.length === 0) notice = isChartLive ? 'No candles yet. The first trade will start one.' : 'Loading candles'

  return (
    <Panel
      title="Chart"
      isStale={!isChartLive && candles.length > 0}
      className="h-[60vh] md:col-span-2 lg:col-span-1 lg:h-auto"
      actions={
        <div className="flex gap-2">
          <button
            type="button"
            onClick={() => chart.current?.timeScale().scrollToRealTime()}
            className="border border-line px-3 py-1 text-xs text-muted hover:text-ink"
          >
            Go to latest
          </button>
          <ButtonGroup
            label="Candle interval"
            options={INTERVALS}
            selected={interval}
            onSelect={(value) => marketClient.changeInterval(value)}
          />
        </div>
      }
    >
      <div className="relative h-full">
        {shownCandle && <CandleDetails candle={shownCandle} />}
        {notice && <p className="absolute inset-0 z-10 grid place-items-center text-sm text-muted">{notice}</p>}
        <div ref={container} data-testid="chart" className="h-full" />
      </div>
    </Panel>
  )
}
