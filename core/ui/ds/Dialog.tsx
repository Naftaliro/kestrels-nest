// Dialogs: modal, with a title, Escape to close, focus kept inside while open and put back on
// whatever had it before. The footer holds the actions, primary last (on the right).

import { useEffect, useId, useRef, type ReactNode } from 'react'
import { X } from 'lucide-react'
import { IconButton } from './Button'
import { FOCUSABLE, trapIndex } from './logic'

export interface DialogProps {
  open: boolean
  onClose: () => void
  title: ReactNode
  description?: ReactNode
  icon?: ReactNode
  children?: ReactNode
  footer?: ReactNode
  size?: 'sm' | 'md' | 'lg'
  // false: Escape and the backdrop don't close it (a running import)
  dismissable?: boolean
  // CSS selector of what to focus first (default: the first field, else the primary button)
  initialFocus?: string
}

const WIDTH = { sm: 'max-w-md', md: 'max-w-xl', lg: 'max-w-3xl' }

// the dialog on top when several are open (a confirm over a form, the controller's list over a
// dialog): the one holding focus, else the last one opened. Only it answers Escape
export function isTopModal(el: HTMLElement | null): boolean {
  if (!el) return false
  const modals = [...document.querySelectorAll<HTMLElement>('[aria-modal="true"]')]
  const holding = modals.filter(m => m.contains(document.activeElement)).pop()
  return (holding || modals[modals.length - 1]) === el
}

// keeps Tab inside `root` while it's mounted
export function useFocusTrap(root: React.RefObject<HTMLElement>, active: boolean, initialFocus?: string) {
  useEffect(() => {
    if (!active) return
    const before = document.activeElement as HTMLElement | null
    const el = root.current
    const list = () => (el ? [...el.querySelectorAll<HTMLElement>(FOCUSABLE)].filter(x => x.offsetParent !== null || x === document.activeElement) : [])
    // first focus: what was asked for, else the first field, else the first primary button,
    // else the first thing that isn't the close button
    requestAnimationFrame(() => {
      if (!el || el.contains(document.activeElement)) return
      const wanted = initialFocus ? el.querySelector<HTMLElement>(initialFocus) : null
      const items = list()
      const field = items.find(x => /^(INPUT|TEXTAREA|SELECT)$/.test(x.tagName))
      const primary = items.find(x => x.dataset.variant === 'primary')
      ;(wanted || field || primary || items.find(x => x.getAttribute('aria-label') !== 'Close') || el).focus()
    })
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Tab' || !el) return
      // only the topmost modal keeps focus (a dialog opened over the setup guide)
      const top = [...document.querySelectorAll('[aria-modal="true"]')].pop()
      if (top && top !== el && !el.contains(top)) return
      const items = list()
      const next = trapIndex(items.indexOf(document.activeElement as HTMLElement), items.length, e.shiftKey)
      if (next < 0) return
      e.preventDefault()
      items[next].focus()
    }
    document.addEventListener('keydown', onKey, true)
    return () => {
      document.removeEventListener('keydown', onKey, true)
      if (before && document.contains(before)) before.focus()
    }
  }, [active])
}

export function Dialog({ open, onClose, title, description, icon, children, footer, size = 'md', dismissable = true, initialFocus }: DialogProps) {
  const ref = useRef<HTMLDivElement>(null)
  const titleId = useId()
  const descId = useId()
  useFocusTrap(ref, open, initialFocus)

  useEffect(() => {
    if (!open || !dismissable) return
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape' && isTopModal(ref.current)) { e.stopPropagation(); onClose() } }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [open, dismissable, onClose])

  if (!open) return null
  return (
    <div className="pad-room fixed inset-0 z-50 flex items-center justify-center p-4 sm:p-6 bg-hub-crust/80 backdrop-blur-sm fade-in"
      onMouseDown={e => { if (dismissable && e.target === e.currentTarget) onClose() }}>
      <div ref={ref} role="dialog" aria-modal="true" aria-labelledby={titleId} aria-describedby={description ? descId : undefined}
        className={`w-full ${WIDTH[size]} max-h-[calc(100vh-2rem)] flex flex-col bg-hub-base border border-hub-border rounded-2xl shadow-2xl`}>
        <div className="flex items-start gap-3 px-6 pt-5 pb-3">
          {icon && <div className="mt-0.5 flex-shrink-0" aria-hidden>{icon}</div>}
          <div className="min-w-0 flex-1">
            <h2 id={titleId} className="text-lg font-semibold text-hub-text leading-snug">{title}</h2>
            {description && <p id={descId} className="text-sm text-hub-subtext mt-1">{description}</p>}
          </div>
          {dismissable && <IconButton label="Close" icon={<X size={18} />} size="sm" onClick={onClose} className="-mr-2 -mt-1" />}
        </div>
        {children && <div className="px-6 pb-4 overflow-y-auto min-h-0 text-sm text-hub-text">{children}</div>}
        {footer && <div className="flex items-center justify-end gap-3 px-6 py-4 border-t border-hub-border bg-hub-mantle/50 rounded-b-2xl flex-wrap">{footer}</div>}
      </div>
    </div>
  )
}
