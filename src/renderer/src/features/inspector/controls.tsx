import { useState, type ReactNode } from 'react'
import { cn } from '../../lib/utils'

export function Section({
  title,
  children,
  action,
}: {
  title: string
  children: ReactNode
  action?: ReactNode
}) {
  return (
    <section className="border-b border-line py-3 last:border-0">
      <div className="mb-2 flex items-center">
        <h3 className="text-[11px] font-semibold uppercase tracking-wide text-muted">{title}</h3>
        {action && <div className="ml-auto">{action}</div>}
      </div>
      <div className="space-y-2">{children}</div>
    </section>
  )
}

export function Row({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="grid grid-cols-[84px_1fr] items-center gap-2 text-sm">
      <span className="text-xs text-muted">{label}</span>
      <div className="flex min-w-0 items-center gap-2">{children}</div>
    </div>
  )
}

/**
 * A slider that previews while dragging and commits once on release, so a drag is one undo step.
 * `format` shows the value; keyboard changes commit on key up.
 */
export function Slider({
  label,
  value,
  min,
  max,
  step,
  format = (v) => v.toFixed(2),
  onCommit,
}: {
  label: string
  value: number
  min: number
  max: number
  step: number
  format?: (v: number) => string
  onCommit: (v: number) => void
}) {
  const [draft, setDraft] = useState<number | null>(null)
  const shown = draft ?? value
  const commit = () => {
    if (draft !== null && draft !== value) onCommit(draft)
    setDraft(null)
  }
  return (
    <Row label={label}>
      <input
        type="range"
        aria-label={label}
        className="min-w-0 flex-1 accent-[var(--color-accent)]"
        min={min}
        max={max}
        step={step}
        value={shown}
        onChange={(e) => setDraft(Number(e.target.value))}
        onPointerUp={commit}
        onKeyUp={commit}
        onBlur={commit}
      />
      <span className="w-12 text-right text-xs tabular-nums text-muted">{format(shown)}</span>
    </Row>
  )
}

export function Select<T extends string>({
  label,
  value,
  options,
  onChange,
}: {
  label: string
  value: T
  options: readonly { value: T; label: string }[]
  onChange: (v: T) => void
}) {
  return (
    <Row label={label}>
      <select
        aria-label={label}
        className="h-7 min-w-0 flex-1 rounded border border-line bg-panel-2 px-1 text-sm outline-none focus:border-accent"
        value={value}
        onChange={(e) => onChange(e.target.value as T)}
      >
        {options.map((o) => (
          <option key={o.value} value={o.value}>
            {o.label}
          </option>
        ))}
      </select>
    </Row>
  )
}

export function ColorField({
  label,
  value,
  onChange,
}: {
  label: string
  value: string
  onChange: (hex: string) => void
}) {
  // <input type=color> only takes #rrggbb; keep any alpha the style already has.
  const rgb = value.slice(0, 7)
  const alpha = value.length === 9 ? value.slice(7) : ''
  return (
    <Row label={label}>
      <input
        type="color"
        aria-label={label}
        className="h-7 w-10 cursor-pointer rounded border border-line bg-transparent"
        value={rgb}
        onChange={(e) => onChange(`${e.target.value}${alpha}`)}
      />
      <span className="text-xs uppercase tabular-nums text-muted">{rgb}</span>
    </Row>
  )
}

export function Toggle({
  label,
  checked,
  onChange,
}: {
  label: string
  checked: boolean
  onChange: (v: boolean) => void
}) {
  return (
    <Row label={label}>
      <button
        type="button"
        role="switch"
        aria-checked={checked}
        aria-label={label}
        onClick={() => onChange(!checked)}
        className={cn(
          'relative h-5 w-9 rounded-full transition-colors',
          checked ? 'bg-accent' : 'bg-panel-2 ring-1 ring-line',
        )}
      >
        <span
          className={cn(
            'absolute top-0.5 h-4 w-4 rounded-full bg-white transition-transform',
            checked ? 'translate-x-4' : 'translate-x-0.5',
          )}
        />
      </button>
    </Row>
  )
}

export function Segmented<T extends string>({
  label,
  value,
  options,
  onChange,
}: {
  label: string
  value: T | null
  options: readonly { value: T; label: string }[]
  onChange: (v: T) => void
}) {
  return (
    <Row label={label}>
      <div role="radiogroup" aria-label={label} className="flex flex-1 flex-wrap gap-1">
        {options.map((o) => (
          <button
            key={o.value}
            type="button"
            role="radio"
            aria-checked={value === o.value}
            onClick={() => onChange(o.value)}
            className={cn(
              'rounded border px-2 py-0.5 text-xs',
              value === o.value
                ? 'border-accent bg-accent/20 text-fg'
                : 'border-line text-muted hover:text-fg',
            )}
          >
            {o.label}
          </button>
        ))}
      </div>
    </Row>
  )
}

/** Text that commits on blur or Enter (Shift+Enter for a new line in multi-line fields). */
export function TextField({
  label,
  value,
  multiline,
  placeholder,
  onCommit,
}: {
  label: string
  value: string
  multiline?: boolean
  placeholder?: string
  onCommit: (v: string) => void
}) {
  const [draft, setDraft] = useState<string | null>(null)
  const shown = draft ?? value
  const commit = () => {
    if (draft !== null && draft !== value) onCommit(draft)
    setDraft(null)
  }
  const cls =
    'w-full rounded border border-line bg-panel-2 px-2 py-1 text-sm outline-none focus:border-accent'
  return multiline ? (
    <textarea
      aria-label={label}
      placeholder={placeholder}
      className={cn(cls, 'h-16 resize-none')}
      value={shown}
      onChange={(e) => setDraft(e.target.value)}
      onBlur={commit}
      onKeyDown={(e) => {
        if (e.key === 'Enter' && !e.shiftKey) {
          e.preventDefault()
          commit()
        }
      }}
    />
  ) : (
    <input
      aria-label={label}
      placeholder={placeholder}
      className={cls}
      value={shown}
      onChange={(e) => setDraft(e.target.value)}
      onBlur={commit}
      onKeyDown={(e) => e.key === 'Enter' && commit()}
    />
  )
}
