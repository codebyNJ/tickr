import { formatTime } from '@/lib/format'
import { marketClient } from '@/lib/marketClient'
import { useMarketStore } from '@/lib/marketStore'
import ButtonGroup from './ButtonGroup'
import Panel from './Panel'

const DELAYS = [
  { value: 0, label: 'None' },
  { value: 250, label: '250 ms' },
  { value: 600, label: '600 ms' },
]

export default function DebugPanel() {
  const pongDelay = useMarketStore((state) => state.pongDelay)
  const log = useMarketStore((state) => state.log)
  const isLive = useMarketStore((state) => state.status === 'live')

  const buttonStyle = 'border border-line px-3 py-1 text-xs text-muted hover:text-ink'

  return (
    <Panel
      title="Debug"
      className="md:col-span-2"
      actions={
        <div className="flex items-center gap-2 text-xs text-muted">
          Added latency
          <ButtonGroup label="Added latency" options={DELAYS} selected={pongDelay} onSelect={(ms) => marketClient.delayPongs(ms)} />
        </div>
      }
    >
      <div className="flex h-36 flex-col gap-3 p-4">
        <div className="flex flex-wrap gap-2">
          <button type="button" disabled={!isLive} className={buttonStyle} onClick={() => marketClient.debug('skipBookUpdate')}>
            Skip a book update
          </button>
          <button type="button" disabled={!isLive} className={buttonStyle} onClick={() => marketClient.debug('sendMalformed')}>
            Send bad message
          </button>
          <button type="button" disabled={!isLive} className={buttonStyle} onClick={() => marketClient.debug('disconnect')}>
            Drop connection
          </button>
        </div>
        <ul data-testid="log" className="min-h-0 flex-1 overflow-y-auto font-mono text-xs">
          {log.map((entry) => (
            <li key={entry.id}>
              <span className="text-muted">{formatTime(entry.time)}</span> {entry.text}
            </li>
          ))}
        </ul>
      </div>
    </Panel>
  )
}
