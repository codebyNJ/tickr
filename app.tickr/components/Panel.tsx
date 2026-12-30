type PanelProps = {
  title: string
  isStale?: boolean
  actions?: React.ReactNode
  className?: string
  children: React.ReactNode
}

export default function Panel({ title, isStale = false, actions, className = '', children }: PanelProps) {
  return (
    <section className={`flex min-h-0 min-w-0 flex-col bg-ground ${className}`}>
      <div className="flex h-11 shrink-0 items-center justify-between gap-3 border-b border-line px-4">
        <h2 className="text-sm font-medium">
          {title}
          {isStale && <span className="ml-2 bg-warn px-1.5 py-0.5 text-xs text-black">Stale</span>}
        </h2>
        {actions}
      </div>
      <div className={`min-h-0 flex-1 transition-opacity ${isStale ? 'opacity-40' : ''}`}>{children}</div>
    </section>
  )
}
