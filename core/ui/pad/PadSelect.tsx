// A drop-down list, for the controller. The browser's own list (what a <select> opens) can't be
// worked with a pad, so A on a drop-down opens its choices here instead: one big button per
// choice, the current one ticked; A picks, B leaves it as it was. Works for every <select> in
// the app without changing it.

import { useMemo } from 'react'
import { Check } from 'lucide-react'
import { Dialog } from '../ds'
import { usePad } from './padStore'
import { chooseOption } from './dom'

// what the list is called: its label, else the words the page put next to it
function titleOf(select: HTMLSelectElement): string {
  const own = select.getAttribute('aria-label') || select.labels?.[0]?.innerText
  if (own?.trim()) return own.trim()
  const by = select.getAttribute('aria-labelledby')
  const named = by ? document.getElementById(by)?.innerText : ''
  return named?.trim() || 'Choose one'
}

export function PadSelect() {
  const select = usePad(s => s.choosing)
  const close = () => usePad.setState({ choosing: null })
  const options = useMemo(() => (select ? [...select.options].map(o => ({ value: o.value, label: o.label || o.text, disabled: o.disabled })) : []), [select])
  if (!select || !document.contains(select)) return null
  const current = select.value
  return (
    <Dialog open onClose={close} title={titleOf(select)} size="sm" initialFocus="[data-current]">
      <div role="listbox" aria-label={titleOf(select)} className="space-y-1 -mx-1">
        {options.map(o => {
          const on = o.value === current
          return (
            <button key={o.value} type="button" role="option" aria-selected={on} disabled={o.disabled} data-current={on || undefined}
              onClick={() => { if (!on) chooseOption(select, o.value); close() }}
              className={`w-full min-h-[44px] px-3 flex items-center gap-3 rounded-lg text-left text-sm transition-colors disabled:opacity-40 ${
                on ? 'bg-hub-accent/15 text-hub-text font-medium' : 'text-hub-text hover:bg-hub-card'}`}>
              <span className="w-4 flex-shrink-0 text-hub-accent">{on && <Check size={16} aria-hidden />}</span>
              <span className="min-w-0 flex-1">{o.label}</span>
            </button>
          )
        })}
      </div>
    </Dialog>
  )
}
