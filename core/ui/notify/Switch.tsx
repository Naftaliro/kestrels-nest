// On/off switches for the alert settings. They look and sit like the design system's Switch
// (toggle on the left of its words). Alert settings live on the host: a view-only browser sees
// them greyed out (the ds Switch does that by itself).

import { Switch as DsSwitch } from '../ds'
import { useViewOnly, VIEW_ONLY_TIP } from '../remote/viewOnly'

// A bare switch with no words next to it (a Discord channel's on/off, beside its name): the
// label is for screen readers and the tooltip. Same track and knob as the ds Switch.
export function Switch({ checked, onChange, label, disabled }: { checked: boolean; onChange: (on: boolean) => void; label: string; disabled?: boolean }) {
  const viewOnly = useViewOnly()
  return (
    <button type="button" role="switch" aria-checked={checked} aria-label={label} title={viewOnly ? VIEW_ONLY_TIP : label} disabled={disabled || viewOnly}
      onClick={() => onChange(!checked)}
      className="min-h-[40px] flex items-center flex-shrink-0 rounded-lg disabled:opacity-50 disabled:cursor-not-allowed">
      <span aria-hidden className={`relative w-10 h-6 rounded-full transition-colors motion-reduce:transition-none ${checked ? 'bg-hub-accent' : 'bg-hub-border'}`}>
        <span className={`absolute top-1 left-1 w-4 h-4 rounded-full transition-transform motion-reduce:transition-none ${checked ? 'translate-x-4 bg-hub-crust' : 'bg-hub-text'}`} />
      </span>
    </button>
  )
}

// A switch with its words next to it (the whole row is the target): the ds Switch, in a plain
// row so a list's dividers stay straight lines (the switch itself has round corners)
export function SwitchRow({ checked, onChange, label, hint, disabled }: { checked: boolean; onChange: (on: boolean) => void; label: string; hint?: string; disabled?: boolean }) {
  return <div><DsSwitch checked={checked} onChange={onChange} label={label} description={hint} disabled={disabled} className="min-h-[44px]" /></div>
}
