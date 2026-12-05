// "Details" disclosure: technical words (tool names, paths, raw errors) live behind this, so the
// primary text stays plain.

import { useId, useState, type ReactNode } from 'react'
import { ChevronDown } from 'lucide-react'

export function Details({ children, label = 'Details', defaultOpen = false, onToggle }: { children: ReactNode; label?: ReactNode; defaultOpen?: boolean; onToggle?: (open: boolean) => void }) {
  const [open, setOpen] = useState(defaultOpen)
  const id = useId()
  return (
    <div>
      <button className="inline-flex items-center gap-1 h-8 -ml-1 px-1 rounded-md text-xs text-hub-muted hover:text-hub-text" onClick={() => { setOpen(!open); onToggle?.(!open) }}
        aria-expanded={open} aria-controls={id}>
        <ChevronDown size={14} className={`transition-transform ${open ? 'rotate-180' : ''}`} aria-hidden /> {label}
      </button>
      {open && <div id={id} className="mt-1 text-xs text-hub-subtext space-y-1 fade-in">{children}</div>}
    </div>
  )
}
