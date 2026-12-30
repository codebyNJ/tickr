type ButtonGroupProps<T> = {
  label: string
  options: { value: T; label: string }[]
  selected: T
  onSelect: (value: T) => void
}

export default function ButtonGroup<T>({ label, options, selected, onSelect }: ButtonGroupProps<T>) {
  return (
    <div role="group" aria-label={label} className="flex border border-line">
      {options.map((option) => (
        <button
          key={option.label}
          type="button"
          aria-pressed={option.value === selected}
          onClick={() => onSelect(option.value)}
          className="flex-1 px-3 py-1 text-xs whitespace-nowrap text-muted hover:text-ink aria-pressed:bg-accent aria-pressed:text-white"
        >
          {option.label}
        </button>
      ))}
    </div>
  )
}
