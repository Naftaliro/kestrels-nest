// Who keeps the WorldBox Suite mods up to date: Kestrel's Nest, WorldBox Studio, or the old
// updater's scheduled task. Says it plainly, and hands over cleanly: Kestrel's Nest never
// changes WorldBox Studio's files, so taking over means the player turns off Studio's own
// switch, and Kestrel's Nest checks that before it starts updating.

import { useState } from 'react'
import { RefreshCw, ShieldCheck, ArrowRightLeft, Undo2 } from 'lucide-react'
import { Button, Card, CardHeader, Dialog, toast } from '../../../core/ui/ds'
import { STUDIO } from '../shared/constants'
import { call } from './api'
import { useWb } from './store'
import type { ManagerView } from './types'

export default function ManagerCard({ view, compact }: { view: ManagerView; compact?: boolean }) {
  const [asking, setAsking] = useState(false)
  const [busy, setBusy] = useState(false)
  const set = async (who: 'kestrels-nest' | 'studio') => {
    setBusy(true)
    const r = await call<{ view: ManagerView }>('manager:set', who)
    setBusy(false)
    setAsking(false)
    if (!r.success) { toast({ tone: 'danger', title: "That didn't change", body: r.message }); return }
    toast({ tone: r.view.manager === who ? 'success' : 'info', title: r.view.headline })
    void useWb.getState().refreshOverview()
    void useWb.getState().refreshMods()
  }
  const again = async () => {
    setBusy(true)
    await Promise.all([useWb.getState().refreshOverview(), useWb.getState().refreshMods()])
    setBusy(false)
  }
  const tone = view.manager === 'kestrels-nest' ? 'success' : view.handoffPending ? 'warn' : view.manager === 'legacy' ? 'warn' : 'info'
  return (
    <Card tone={tone} data-testid="wb-manager">
      <CardHeader icon={view.manager === 'kestrels-nest' ? <ShieldCheck size={18} /> : <ArrowRightLeft size={18} />} title={view.headline} />
      {!compact && <div className="space-y-1">{view.lines.map((l, i) => <p key={i} className="text-sm text-hub-subtext">{l}</p>)}</div>}
      {compact && <p className="text-sm text-hub-subtext">{view.lines[0]}</p>}
      <div className="flex gap-2 flex-wrap mt-3">
        {view.canTakeOver && <Button variant={compact ? 'secondary' : 'primary'} icon={<ShieldCheck size={16} />} onClick={() => (view.weMayUpdate ? void set('kestrels-nest') : setAsking(true))}>Let Kestrel's Nest manage the suite mods</Button>}
        {(view.handoffPending || view.manager === 'legacy') && <Button icon={<RefreshCw size={16} />} loading={busy} onClick={again}>Check again</Button>}
        {view.canGiveBack && <Button variant="ghost" icon={<Undo2 size={16} />} loading={busy && !asking} onClick={() => set('studio')}>Give it back to {STUDIO.name}</Button>}
      </div>
      <Dialog open={asking} onClose={() => !busy && setAsking(false)} size="sm" icon={<ShieldCheck size={20} />}
        title="Let Kestrel's Nest manage the suite mods?"
        description="Two apps updating the same mods would keep swapping each other's files, so only one does it."
        footer={<>
          <Button variant="ghost" onClick={() => setAsking(false)} disabled={busy}>Not now</Button>
          <Button variant="primary" loading={busy} onClick={() => set('kestrels-nest')}>Yes, Kestrel's Nest</Button>
        </>}>
        <ol className="list-decimal pl-5 space-y-1 text-sm text-hub-text">
          <li>Open {STUDIO.name}, go to Settings and turn off "{STUDIO.autoUpdateLabel}". Kestrel's Nest doesn't change {STUDIO.name}'s files, so this one is yours.</li>
          <li>Come back and press Check again. Once the switch is off, Kestrel's Nest updates the suite when it starts and after WorldBox closes, and turns off SuiteHub's in-game updater.</li>
        </ol>
        <p className="text-sm text-hub-subtext mt-2">You can still use {STUDIO.name} for everything else, and give the job back to it here at any time.</p>
      </Dialog>
    </Card>
  )
}
