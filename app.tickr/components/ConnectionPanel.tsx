import { marketClient } from '@/lib/marketClient'
import { useMarketStore } from '@/lib/marketStore'
import type { TierName } from '@/lib/types'
import ButtonGroup from './ButtonGroup'
import Panel from './Panel'

const TIER_OPTIONS: { value: TierName | null; label: string }[] = [
  { value: null, label: 'Auto' },
  { value: 'full', label: 'Full' },
  { value: 'degraded', label: 'Degraded' },
  { value: 'minimal', label: 'Minimal' },
]

function Reading({ label, value, unit, testId }: { label: string; value: string; unit?: string; testId: string }) {
  return (
    <div>
      <dt className="text-xs text-muted">{label}</dt>
      <dd data-testid={testId} className="font-mono text-lg">
        {value} {unit && <span className="text-xs text-muted">{unit}</span>}
      </dd>
    </div>
  )
}

export default function ConnectionPanel() {
  const tier = useMarketStore((state) => state.tier)
  const automaticTier = useMarketStore((state) => state.automaticTier)
  const forcedTier = useMarketStore((state) => state.forcedTier)
  const latency = useMarketStore((state) => state.latency)
  const jitter = useMarketStore((state) => state.jitter)
  const targetRate = useMarketStore((state) => state.targetRate)
  const effectiveRate = useMarketStore((state) => state.effectiveRate)
  const updateAges = useMarketStore((state) => state.updateAges)

  return (
    <Panel
      title="Chart delivery"
      className="md:col-span-2 lg:col-span-1"
      actions={
        <ButtonGroup
          label="Force a delivery tier"
          options={TIER_OPTIONS}
          selected={forcedTier}
          onSelect={(value) => marketClient.forceTier(value)}
        />
      }
    >
      <div className="space-y-4 p-4">
        <dl className="grid grid-cols-2 gap-4 sm:grid-cols-5">
          <Reading testId="tier" label={forcedTier ? `Tier (automatic: ${automaticTier ?? '-'})` : 'Tier'} value={tier ?? '-'} />
          <Reading testId="target-rate" label="Target rate (max)" value={targetRate?.toString() ?? '-'} unit="updates/s" />
          <Reading testId="effective-rate" label="Effective rate" value={effectiveRate?.toFixed(1) ?? '-'} unit="updates/s" />
          <Reading testId="latency" label="Latency" value={latency?.toFixed(1) ?? '-'} unit="ms" />
          <Reading testId="jitter" label="Jitter" value={jitter?.toFixed(1) ?? '-'} unit="ms" />
        </dl>
        <div>
          <svg viewBox="0 0 1000 20" preserveAspectRatio="none" className="h-5 w-full bg-raised" role="img" aria-label="Chart updates received in the last 10 seconds">
            {updateAges.map((age, i) => <rect key={i} x={1000 - age / 10} width="4" height="20" className="fill-accent" />)}
          </svg>
          <p className="mt-1 text-xs text-muted">Each bar is one chart update received in the last 10 seconds</p>
        </div>
      </div>
    </Panel>
  )
}
