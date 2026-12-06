// Form pieces: a labelled field (label above, hint and problem under it), the input look,
// an on/off switch and a small choice of two or three (segmented). Labels are sentence case,
// never uppercase-tracked; problems are in danger colour and announced.

import { useId, type ReactNode } from 'react'
import { useViewOnly, VIEW_ONLY_TIP } from '../remote/viewOnly'

// the one look for text inputs, selects and textareas (same as the global `.input` class)
export const INPUT = 'w-full h-10 px-3 rounded-lg bg-hub-mantle border border-hub-border text-sm text-hub-text placeholder:text-hub-muted '
  + 'focus:outline-none focus:border-hub-accent focus:ring-1 focus:ring-hub-accent transition-colors disabled:opacity-50 disabled:cursor-not-allowed'

export function inputClass(extra = ''): string {
  return `${INPUT} ${extra}`.trim()
}

export interface FieldProps {
  label: ReactNode
  hint?: ReactNode
  error?: string
  // the id of the control inside, so the label points at it (made up when not given)
  htmlFor?: string
  icon?: ReactNode
  className?: string
  children: ReactNode | ((id: string) => ReactNode)
}

export function Field({ label, hint, error, htmlFor, icon, className = '', children }: FieldProps) {
  const auto = useId()
  const id = htmlFor || auto
  // the label points at the control when it knows its id (children as a function, or htmlFor)
  const linked = !!htmlFor || typeof children === 'function'
  return (
    <div className={className}>
      <label htmlFor={linked ? id : undefined} className="flex items-center gap-1.5 text-sm font-medium text-hub-subtext mb-1.5">
        {icon && <span aria-hidden className="text-hub-muted">{icon}</span>}{label}
      </label>
      {typeof children === 'function' ? children(id) : children}
      {hint && <p className="text-xs text-hub-muted mt-1.5">{hint}</p>}
      {error && <p className="text-xs text-hub-danger mt-1.5" role="alert">{error}</p>}
    </div>
  )
}

export interface SwitchProps {
  checked: boolean
  onChange: (on: boolean) => void
  label: ReactNode
  description?: ReactNode
  disabled?: boolean
  className?: string
  // only changes something in this window (a filter): stays usable on a view-only device.
  // Unset: it's a setting, greyed out there
  local?: boolean
}

// An on/off setting: the whole row is the control (role="switch"), so it's one big target
export function Switch({ checked, onChange, label, description, disabled, className = '', local }: SwitchProps) {
  const viewOnly = useViewOnly() && !local
  return (
    <button type="button" role="switch" aria-checked={checked} disabled={disabled || viewOnly} onClick={() => onChange(!checked)} title={viewOnly ? VIEW_ONLY_TIP : undefined}
      className={`w-full min-h-[40px] flex items-center gap-3 text-left rounded-lg disabled:opacity-50 disabled:cursor-not-allowed ${className}`}>
      <span aria-hidden className={`relative w-10 h-6 rounded-full flex-shrink-0 transition-colors ${checked ? 'bg-hub-accent' : 'bg-hub-border'}`}>
        <span className={`absolute top-1 left-1 w-4 h-4 rounded-full transition-transform ${checked ? 'translate-x-4 bg-hub-crust' : 'bg-hub-text'}`} />
      </span>
      <span className="min-w-0">
        <span className="block text-sm text-hub-text">{label}</span>
        {description && <span className="block text-xs text-hub-muted mt-0.5">{description}</span>}
      </span>
    </button>
  )
}

export interface SegmentedOption<T extends string> {
  id: T
  label: ReactNode
  description?: ReactNode
  icon?: ReactNode
}

// Pick one of a few (two or three) side by side. Arrow keys move the choice, like radio buttons
export function Segmented<T extends string>({ options, value, onChange, label, size = 'md', className = '' }: {
  options: Array<SegmentedOption<T>>
  value: T
  onChange: (id: T) => void
  // what's being chosen, for screen readers
  label: string
  size?: 'sm' | 'md'
  className?: string
}) {
  const tall = options.some(o => o.description)
  return (
    <div role="radiogroup" aria-label={label} className={`flex gap-2 ${className}`}
      onKeyDown={e => {
        const i = options.findIndex(o => o.id === value)
        const step = e.key === 'ArrowRight' || e.key === 'ArrowDown' ? 1 : e.key === 'ArrowLeft' || e.key === 'ArrowUp' ? -1 : 0
        if (!step) return
        e.preventDefault()
        const root = e.currentTarget
        const next = options[(i + step + options.length) % options.length]
        onChange(next.id)
        requestAnimationFrame(() => root.querySelector<HTMLElement>(`[data-id="${next.id}"]`)?.focus())
      }}>
      {options.map(o => {
        const on = o.id === value
        return (
          <button key={o.id} type="button" role="radio" aria-checked={on} tabIndex={on ? 0 : -1} data-id={o.id} onClick={() => onChange(o.id)}
            className={`flex-1 rounded-lg border text-left transition-colors ${tall ? 'p-3' : size === 'sm' ? 'h-8 px-3 text-xs' : 'h-10 px-3 text-sm'} ${
              on ? 'border-hub-accent bg-hub-accent/10 text-hub-text' : 'border-hub-border text-hub-subtext hover:border-hub-surface2 hover:text-hub-text'}`}>
            <span className={`flex items-center gap-2 ${tall ? 'font-medium text-sm' : 'justify-center font-medium whitespace-nowrap'}`}>{o.icon}{o.label}</span>
            {o.description && <span className="block text-xs text-hub-subtext mt-1">{o.description}</span>}
          </button>
        )
      })}
    </div>
  )
}
