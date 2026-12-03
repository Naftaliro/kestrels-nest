// A tab bar inside a page (a server's Overview / Settings / Console, an editor's sections):
// the same underline look as the game page's tabs, one Tab stop, arrow keys and Home/End move.
// Controller LB/RB only switch the game page's own tabs (the first selected tab in the page),
// so an inner bar is moved with the d-pad.

import { useId, type ReactNode } from 'react'
import { listIndex } from './logic'

export interface TabItem<T extends string> {
  id: T
  label: ReactNode
  icon?: ReactNode
  // a count or a word after the label (problems, warnings)
  badge?: ReactNode
}

export function Tabs<T extends string>({ tabs, value, onChange, label, wrap = false, className = '' }: {
  tabs: Array<TabItem<T>>
  value: T
  onChange: (id: T) => void
  // what the tabs are of, for screen readers ("Server sections")
  label: string
  // many tabs in a narrow window: go onto a second row instead of scrolling sideways
  wrap?: boolean
  className?: string
}) {
  const base = useId()
  return (
    <div role="tablist" aria-label={label} className={`flex gap-x-1 ${wrap ? 'flex-wrap' : 'overflow-x-auto overflow-y-hidden'} ${className}`}
      onKeyDown={e => {
        const next = listIndex(tabs.findIndex(t => t.id === value), tabs.length, e.key, 'horizontal')
        if (next === null) return
        e.preventDefault()
        e.stopPropagation()
        onChange(tabs[next].id)
        requestAnimationFrame(() => document.getElementById(`${base}-${tabs[next].id}`)?.focus())
      }}>
      {tabs.map(t => {
        const on = t.id === value
        return (
          <button key={t.id} id={`${base}-${t.id}`} type="button" role="tab" aria-selected={on} tabIndex={on ? 0 : -1} onClick={() => onChange(t.id)}
            className={`h-11 px-4 inline-flex items-center gap-2 text-sm border-b-2 -mb-px whitespace-nowrap transition-colors ${
              on ? 'border-hub-accent text-hub-text font-medium' : 'border-transparent text-hub-subtext hover:text-hub-text'}`}>
            {t.icon && <span aria-hidden className={on ? 'text-hub-accent' : 'text-hub-muted'}>{t.icon}</span>}
            {t.label}
            {t.badge}
          </button>
        )
      })}
    </div>
  )
}
