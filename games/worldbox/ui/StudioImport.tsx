// "We found WorldBox Studio. Bring your snapshots, mod profiles and settings over?" Shown in the
// setup guide and at the top of WorldBox's Overview (GameUi.ImportOffer). Copies only: WorldBox
// Studio's own files are read, never changed. After an import, one line with the date and Undo.

import { useEffect, useRef, useState } from 'react'
import { ArrowRightLeft, CheckCircle2, Check, Undo2 } from 'lucide-react'
import { Button, Card, CardHeader, Dialog, toast } from '../../../core/ui/ds'
import { BRAND } from '../../../shared/brand'
import { call } from './api'
import { useWb } from './store'
import type { ImportItem, StudioScan } from './types'

export default function StudioImport({ where, onDone, onChanged }: { where: 'guide' | 'overview'; onDone?: () => void; onChanged?: () => void }) {
  const [scan, setScan] = useState<StudioScan | null>(null)
  const [busy, setBusy] = useState(false)
  const [report, setReport] = useState<ImportItem[] | null>(null)
  const [confirmUndo, setConfirmUndo] = useState(false)
  const [hidden, setHidden] = useState(false)
  const alive = useRef(true)
  const load = () => call<StudioScan>('studio:scan').then(r => { if (alive.current && r.success) setScan(r) }).catch(() => undefined)
  useEffect(() => { alive.current = true; void load(); return () => { alive.current = false } }, [])

  const refreshAll = async () => {
    const s = useWb.getState()
    await Promise.all([s.refreshOverview(), s.refreshMods(), s.refreshSlots()])
  }
  const bring = async () => {
    setBusy(true)
    const r = await call<{ items: ImportItem[] }>('studio:import')
    setBusy(false)
    if (!r.success) { toast({ tone: 'danger', title: "That didn't come over", body: r.message }); return }
    setReport(r.items)
    await refreshAll()
    onChanged?.()
    void load()
  }
  const undo = async () => {
    setBusy(true)
    const r = await call<{ removed: string[]; kept: string[] }>('studio:undo')
    setBusy(false)
    setConfirmUndo(false)
    if (!r.success) { toast({ tone: 'danger', title: "That wasn't undone", body: r.message }); return }
    toast({ tone: 'success', title: 'The import from WorldBox Studio is undone', body: [r.removed.length ? `Taken out: ${r.removed.join(', ')}.` : '', ...r.kept].filter(Boolean).join(' ') })
    setReport(null)
    await refreshAll()
    onChanged?.()
    void load()
  }
  const notNow = async () => { setHidden(true); await call('studio:dismiss').catch(() => undefined); onDone?.() }

  if (!scan?.found || hidden) return null
  const undoDialog = (
    <Dialog open={confirmUndo} onClose={() => !busy && setConfirmUndo(false)} size="sm" icon={<Undo2 size={20} />}
      title="Undo the import from WorldBox Studio?"
      description={`The backups, mod profiles and settings that came over are taken back out of ${BRAND.name}.`}
      footer={<>
        <Button variant="ghost" onClick={() => setConfirmUndo(false)} disabled={busy}>Keep them</Button>
        <Button variant="danger" loading={busy} onClick={undo}>Undo the import</Button>
      </>}>
      <p className="text-sm text-hub-subtext">WorldBox Studio's own files, your worlds and the mods in the game aren't touched.</p>
    </Dialog>
  )
  if (report) {
    return (
      <Card tone="success" className="lg:col-span-2" data-testid="wb-import-report">
        <CardHeader icon={<CheckCircle2 size={18} />} title="Brought over from WorldBox Studio" subtitle="Copies: WorldBox Studio still has everything." />
        {report.length ? (
          <ul className="space-y-1">{report.map(i => <li key={i.key} className="flex items-center gap-2 text-sm text-hub-text"><Check size={14} className="text-hub-success" aria-hidden />{i.title}</li>)}</ul>
        ) : <p className="text-sm text-hub-subtext">Nothing new: it was all here already.</p>}
        <div className="flex gap-2 mt-3">
          <Button onClick={() => { setReport(null); onDone?.() }}>Done</Button>
          <Button variant="ghost" icon={<Undo2 size={16} />} onClick={() => setConfirmUndo(true)}>Undo</Button>
        </div>
        {undoDialog}
      </Card>
    )
  }
  if (!scan.offer) {
    if (where !== 'overview' || !scan.imported) return null
    return (
      <div className="lg:col-span-2 flex items-center gap-2 text-sm text-hub-subtext" data-testid="wb-import-line">
        <ArrowRightLeft size={14} aria-hidden />
        <span>Brought over from WorldBox Studio on {new Date(scan.imported.at).toLocaleDateString()}.</span>
        <Button size="sm" variant="link" onClick={() => setConfirmUndo(true)}>Undo</Button>
        {undoDialog}
      </div>
    )
  }
  const adds = scan.items.filter(i => i.status === 'add')
  return (
    <Card tone="accent" className="lg:col-span-2" data-testid="wb-import-offer">
      <CardHeader icon={<ArrowRightLeft size={18} />} title="We found WorldBox Studio. Bring your things over?"
        subtitle={`Copies them into ${BRAND.name}; WorldBox Studio keeps its own and keeps working. You can undo this.`} />
      <ul className="space-y-1.5">
        {adds.map(i => (
          <li key={i.key} className="text-sm">
            <span className="text-hub-text">{i.title}</span>
            {i.detail && <span className="text-hub-subtext"> · {i.detail}</span>}
          </li>
        ))}
      </ul>
      <div className="flex gap-2 mt-3 flex-wrap">
        <Button variant={where === 'overview' ? 'secondary' : 'primary'} loading={busy} onClick={bring}>Bring them over</Button>
        <Button variant="ghost" onClick={notNow} disabled={busy}>Not now</Button>
      </div>
    </Card>
  )
}
