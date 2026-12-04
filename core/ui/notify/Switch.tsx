// An on/off switch (role="switch"): Space or Enter flips it, the label says what it is.
// Alert settings live on the host: a view-only browser sees them greyed out.

import { useViewOnly, VIEW_ONLY_TIP } from '../remote/viewOnly'

export function Switch({ checked, onChange, label, disabled }: { checked: boolean; onChange: (on: boolean) => void; label: string; disabled?: boolean }) {
  const viewOnly = useViewOnly()
  return (
    <button type="button" role="switch" aria-checked={checked} aria-label={label} title={viewOnly ? VIEW_ONLY_TIP : label} disabled={disabled || viewOnly}
      onClick={() => onChange(!checked)}
      className={`relative inline-flex h-6 w-11 flex-shrink-0 items-center rounded-full transition-colors motion-reduce:transition-none disabled:opacity-40 disabled:cursor-not-allowed ${checked ? 'bg-hub-accent' : 'bg-hub-border'}`}>
      <span aria-hidden className={`inline-block h-5 w-5 rounded-full bg-hub-base shadow transition-transform motion-reduce:transition-none ${checked ? 'translate-x-[22px]' : 'translate-x-0.5'}`} />
    </button>
  )
}

// A switch with its words next to it (the whole row is the target)
export function SwitchRow({ checked, onChange, label, hint, disabled: off }: { checked: boolean; onChange: (on: boolean) => void; label: string; hint?: string; disabled?: boolean }) {
  const viewOnly = useViewOnly()
  const disabled = off || viewOnly
  return (
    <div className={`flex items-center gap-3 min-h-[44px] ${disabled ? 'opacity-60' : ''}`}>
      <div className="flex-1 min-w-0 cursor-pointer" onClick={() => !disabled && onChange(!checked)}>
        <p className="text-sm text-hub-text">{label}</p>
        {hint && <p className="text-xs text-hub-muted">{hint}</p>}
      </div>
      <Switch checked={checked} onChange={onChange} label={label} disabled={disabled} />
    </div>
  )
}
