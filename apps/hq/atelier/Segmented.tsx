import type { CSSProperties } from "react"

export function Segmented<T extends string>({ label, value, options, onChange }: {
  label?: string
  value: T
  options: readonly { value: T; label: string }[]
  onChange: (value: T) => void
}) {
  const index = options.findIndex(option => option.value === value)
  return <div className="seg" role={label ? "group" : undefined} aria-label={label}
    style={{ "--seg-count": options.length, "--seg-offset": `${index * 100}%` } as CSSProperties}>
    {index >= 0 && <span className="seg-thumb" aria-hidden="true" />}
    {options.map(option => <button key={option.value} type="button" className="seg-btn"
      aria-pressed={value === option.value} onClick={() => onChange(option.value)}>{option.label}</button>)}
  </div>
}
