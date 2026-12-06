// How our compatibility fixes look everywhere: one badge ("Our fix") and one card that says,
// before anything is turned on, what's normally broken, what we change, how tested it is and
// how it's undone. Always opt-in.

import { useState } from 'react'
import { Wrench, ChevronDown } from 'lucide-react'
import type { CompatFix } from '../../../shared/games/types'
import { Badge } from '../ds/Badge'
import { Button } from '../ds/Button'

// the one "Our fix" badge (peach, the `fix` tone). Same props as before
// Without a fix: something the app works around by itself, always on (a known limit's `ourFix`)
export function OurFixBadge({ fix }: { fix?: CompatFix }) {
  return (
    <Badge tone="fix" icon={<Wrench size={12} aria-hidden />}
      title={fix
        ? `${fix.title} (${fix.status}). This is a fix we made, not something the game supports by itself.`
        : 'Something the app works around for you. The game doesn\'t do this by itself.'}>
      Our fix{fix?.status === 'experimental' ? ' · experimental' : ''}
    </Badge>
  )
}

export function FixCard({ gameId, fix, on, onChange }: { gameId: string; fix: CompatFix; on: boolean; onChange: (on: string[]) => void }) {
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null)
  const [open, setOpen] = useState(false)

  const flip = async () => {
    setBusy(true); setMessage(null)
    const r = await window.hub.fixes.set(gameId, fix.id, !on)
    setBusy(false)
    onChange(r.on)
    if (!r.success || r.message) setMessage({ ok: r.success, text: r.message || "That didn't work." })
  }

  return (
    <div className="text-left rounded-xl border border-hub-fix/30 bg-hub-fix/5 p-4 space-y-3">
      <div className="flex items-center gap-2 flex-wrap">
        <OurFixBadge fix={fix} />
        <span className="text-sm font-medium text-hub-text">{fix.title}</span>
      </div>
      <p className="text-sm text-hub-subtext">{fix.explanation}</p>
      <button className="h-8 -ml-1 px-1 rounded-md text-xs text-hub-muted hover:text-hub-text flex items-center gap-1" onClick={() => setOpen(o => !o)} aria-expanded={open}>
        <ChevronDown size={14} className={`transition-transform ${open ? 'rotate-180' : ''}`} /> What it changes
      </button>
      {open && (
        <div className="text-xs text-hub-subtext space-y-1 pl-4">
          <ul className="list-disc pl-4">{fix.changes.map(c => <li key={c} className="select-text">{c}</li>)}</ul>
          <p><span className="text-hub-muted">Undo:</span> {fix.undo}</p>
          <p><span className="text-hub-muted">Tested:</span> {fix.status === 'tested' ? 'yes, on real setups' : 'not much yet. Tell us how it goes.'}</p>
        </div>
      )}
      <div className="flex items-center gap-3">
        <Button variant={on ? 'secondary' : 'primary'} loading={busy} onClick={flip}>
          {on ? 'Turn the fix off' : 'Try our fix'}
        </Button>
        <span role="status" className={`text-xs empty:hidden ${message?.ok ? 'text-hub-green' : 'text-hub-yellow'}`}>{message?.text}</span>
      </div>
    </div>
  )
}
