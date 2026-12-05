// The old WorldBox Suite install (from before WorldBox Studio) and its background updater: while
// its scheduled task is there it copies the suite mods into the game every 4 hours, and
// everything else leaves the mods alone. This card offers to remove it. Nothing happens until
// the user confirms; a full copy is kept first (main/legacyLink.ts). Windows only: on Linux the
// main side answers null and the card isn't drawn.

import { useCallback, useEffect, useState } from 'react'
import { Check, FolderOpen, History, Trash2 } from 'lucide-react'
import { BRAND } from '../../../shared/brand'
import { Button, Card, CardHeader, Details, Dialog, Switch, toast } from '../../../core/ui/ds'
import { call } from './api'
import { useWb } from './store'
import type { LegacyView } from './types'

interface CleanupResult { removed: string[]; failed: string[]; kept: string[]; backupDir: string }

// the steps in plain words (the exact files are in the dialog and behind Details)
function summary(steps: string[]): string[] {
  const n = (re: RegExp) => steps.filter(s => re.test(s)).length
  const out: string[] = []
  if (n(/background updater/)) out.push('The background updater (a scheduled task)')
  const sc = n(/old shortcut/)
  if (sc) out.push(sc === 1 ? 'Its shortcut' : `Its ${sc} shortcuts`)
  if (n(/old program files/)) out.push('Its program files')
  if (n(/old folder/)) out.push('Its folder')
  return out
}

export default function LegacyCard({ where }: { where: 'overview' | 'mods' }) {
  const [view, setView] = useState<LegacyView | null>(null)
  const [removeCode, setRemoveCode] = useState(true)
  const [asking, setAsking] = useState(false)
  const [busy, setBusy] = useState(false)
  const [result, setResult] = useState<CleanupResult | null>(null)
  const load = useCallback(() => call<{ view: LegacyView | null }>('legacy:view', removeCode).then(r => setView(r.success ? r.view : null)).catch(() => setView(null)), [removeCode])
  useEffect(() => { void load() }, [load])

  const openCopy = async () => {
    const r = await call('legacy:openBackup')
    if (!r.success) toast({ tone: 'danger', title: "The copy couldn't be opened", body: r.message })
  }
  const cleanup = async () => {
    setBusy(true)
    const r = await call<CleanupResult>('legacy:cleanup', removeCode)
    setBusy(false)
    setAsking(false)
    if (!r.success && !r.removed?.length) { toast({ tone: 'danger', title: 'The old updater is still there', body: r.message }); void load(); return }
    // who's in charge changes with it: refresh that first, so the cards agree
    const s = useWb.getState()
    await Promise.all([s.refreshOverview(), s.refreshMods()])
    setResult({ removed: r.removed || [], failed: r.failed || [], kept: r.kept || [], backupDir: r.backupDir })
    void load()
  }

  if (result) {
    return (
      <Card tone={result.failed.length ? 'warn' : 'success'} className="lg:col-span-2" data-testid="wb-legacy-done">
        <CardHeader icon={<Check size={18} />} title={result.failed.length ? 'Most of the old WorldBox Suite is gone' : 'The old WorldBox Suite updater is gone'}
          subtitle={`A copy of everything that was removed is kept in ${BRAND.name}'s data folder.`} />
        <ul className="space-y-1 text-sm text-hub-text">{summary(result.removed).map(d => <li key={d} className="flex gap-2"><Check size={14} className="text-hub-success mt-0.5 flex-shrink-0" aria-hidden />{d}</li>)}</ul>
        {result.kept.length > 0 && <p className="text-sm text-hub-subtext mt-2">Worlds you made with the old tools stay where they are.</p>}
        <Details label="Exactly what was removed">
          <ul className="space-y-1 text-xs text-hub-subtext break-all">{[...result.removed, ...result.kept].map(d => <li key={d}>{d}</li>)}</ul>
        </Details>
        {result.failed.length > 0 && <ul className="text-sm text-hub-danger space-y-1 mt-2">{result.failed.map(d => <li key={d}>{d}</li>)}</ul>}
        <div className="flex gap-2 mt-3">
          <Button onClick={() => setResult(null)}>Done</Button>
          <Button variant="ghost" icon={<FolderOpen size={16} />} onClick={openCopy}>Open the copy</Button>
        </div>
      </Card>
    )
  }
  if (!view) return null
  if (view.steps.length === 0) {
    // already cleaned up: one quiet line on the Mods tab, nothing on the Overview
    if (where !== 'mods' || !view.last) return null
    return (
      <div className="flex items-center gap-2 text-sm text-hub-subtext" data-testid="wb-legacy-line">
        <History size={14} aria-hidden />
        <span>The old WorldBox Suite updater was removed on {new Date(view.last.at).toLocaleDateString()}.</span>
        <Button size="sm" variant="link" onClick={openCopy}>Open the copy</Button>
      </div>
    )
  }

  const shortSteps = summary(view.steps.filter(s => !s.startsWith('Delete the old program files')))
  return (
    <Card tone="warn" className="lg:col-span-2" data-testid="wb-legacy">
      <CardHeader icon={<History size={18} />} title="The old WorldBox Suite updater is still on this PC"
        subtitle={view.task
          ? 'Every 4 hours it copies the newest suite mods into the game, so nothing else may update them while it is there. Remove it to hand the job over.'
          : 'Its background updater is already off, but its shortcuts or files are still here.'} />
      <p className="text-sm text-hub-text">Removing it takes away:</p>
      <ul className="space-y-1 text-sm text-hub-text list-disc pl-5 mt-1">{shortSteps.map(s => <li key={s}>{s}</li>)}</ul>
      {view.hasCode && (
        <div className="mt-2">
          <Switch checked={removeCode} onChange={setRemoveCode} label="Also delete the old program files"
            description={view.keptLocal ? 'Worlds you made with the old tools stay where they are.' : undefined} />
        </div>
      )}
      <p className="text-sm text-hub-subtext mt-2">A full copy is kept first, so it can be put back.</p>
      <div className="flex gap-2 mt-3 flex-wrap">
        <Button variant={where === 'overview' ? 'secondary' : 'primary'} icon={<Trash2 size={16} />} onClick={() => setAsking(true)}>Remove the old updater</Button>
      </div>
      <Dialog open={asking} onClose={() => !busy && setAsking(false)} size="sm" icon={<Trash2 size={20} />}
        title="Remove the old WorldBox Suite updater?"
        description={`${BRAND.name} copies all of it into its data folder first, then removes:`}
        footer={<>
          <Button variant="ghost" onClick={() => setAsking(false)} disabled={busy}>Keep it</Button>
          <Button variant="danger" loading={busy} onClick={cleanup}>Remove it</Button>
        </>}>
        <ul className="space-y-1 text-sm text-hub-text list-disc pl-5">{view.steps.map(s => <li key={s} className="break-words">{s}</li>)}</ul>
        {view.keptLocal && <p className="text-sm text-hub-subtext mt-2">Worlds you made with the old tools stay where they are.</p>}
        {view.folder && <Details label="Where it is"><p className="text-xs text-hub-subtext break-all">{view.folder}</p></Details>}
      </Dialog>
    </Card>
  )
}
