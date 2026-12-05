// "We found Knox Launcher. Bring your servers, backups and settings over?" Shown in the setup
// guide and at the top of Project Zomboid's Overview (GameUi.ImportOffer). Four faces: the
// offer with what comes over, the progress, the report (what came over, what was already
// here, what stays with Knox, what didn't come over) with Undo, and the undo's own report.
// After an import the Overview keeps one small line with the date and Undo.

import { useEffect, useRef, useState } from 'react'
import { ArrowRightLeft, Check, CheckCircle2, Circle, Loader2, MinusCircle, Undo2, XCircle, Archive } from 'lucide-react'
import { Button, Card, CardHeader, Details, Dialog, toast } from '../../../../core/ui/ds'
import type { PlanItem, ItemStatus } from '../../shared/knoxImport'
import { offerSummary } from '../../shared/knoxImport'
import { useAppStore } from '../store/useAppStore'
import { pzApi } from '../api'
import { BRAND } from '../../../../shared/brand'

interface Scan {
  success: boolean
  found: boolean
  items: PlanItem[]
  offer: boolean
  dismissed: boolean
  imported?: { at: string; lastAt: string; servers: number }
  message?: string
}
interface Report { success: boolean; message?: string; items: PlanItem[] }
interface UndoReport { success: boolean; message?: string; removed: string[]; kept: string[] }

const STEPS = [
  { id: 'servers', label: 'Servers, worlds and backups' },
  { id: 'settings', label: 'Settings and tools' },
  { id: 'discord', label: 'Discord alerts' },
  { id: 'friends', label: "Friends' servers" },
  { id: 'builds', label: 'Game versions' },
]
// each step shows for at least this long, so the list can be read as it ticks off
const STEP_MS = 350

const knox = () => pzApi.knox

async function refreshStore() {
  const [profiles, settings] = await Promise.all([pzApi.profiles.list().catch(() => null), pzApi.settings.get().catch(() => null)])
  const st = useAppStore.getState()
  if (Array.isArray(profiles)) st.setProfiles(profiles)
  if (settings) useAppStore.setState({ settings })
}

const GROUPS: Array<{ status: ItemStatus; title: string; icon: JSX.Element }> = [
  { status: 'add', title: 'Came over', icon: <CheckCircle2 size={16} className="text-hub-success flex-shrink-0 mt-0.5" aria-hidden /> },
  { status: 'already', title: `Already in ${BRAND.name}`, icon: <Check size={16} className="text-hub-subtext flex-shrink-0 mt-0.5" aria-hidden /> },
  { status: 'stays', title: 'Stays with Knox, on purpose', icon: <MinusCircle size={16} className="text-hub-info flex-shrink-0 mt-0.5" aria-hidden /> },
  { status: 'skip', title: "Didn't come over", icon: <XCircle size={16} className="text-hub-warn flex-shrink-0 mt-0.5" aria-hidden /> },
]

function ItemList({ items, icon }: { items: PlanItem[]; icon?: JSX.Element }) {
  return (
    <ul className="space-y-2">
      {items.map(i => (
        <li key={i.key} className="flex items-start gap-2">
          {icon}
          <div className="min-w-0">
            <p className="text-sm text-hub-text">{i.title}</p>
            {i.detail && <p className="text-sm text-hub-subtext">{i.detail}</p>}
          </div>
        </li>
      ))}
    </ul>
  )
}

export default function KnoxImport({ where, onDone, onChanged }: { where: 'guide' | 'overview'; onDone?: () => void; onChanged?: () => void }) {
  const [scan, setScan] = useState<Scan | null>(null)
  const [phase, setPhase] = useState<'offer' | 'running' | 'report' | 'undone'>('offer')
  const [done, setDone] = useState<string[]>([])
  const [shown, setShown] = useState(0)
  const [report, setReport] = useState<Report | null>(null)
  const [undoReport, setUndoReport] = useState<UndoReport | null>(null)
  const [confirmUndo, setConfirmUndo] = useState(false)
  const [busy, setBusy] = useState(false)
  const [hidden, setHidden] = useState(false)
  const alive = useRef(true)

  const load = () => knox()?.scan().then((r: Scan) => { if (alive.current) setScan(r) }).catch(() => undefined)
  useEffect(() => { alive.current = true; void load(); return () => { alive.current = false } }, [])
  useEffect(() => knox()?.onProgress((step: string, state: string) => { if (state === 'done') setDone(d => (d.includes(step) ? d : [...d, step])) }), [])

  // tick the list off one step at a time
  useEffect(() => {
    if (phase !== 'running' || shown >= done.length) return
    const t = setTimeout(() => setShown(s => s + 1), STEP_MS)
    return () => clearTimeout(t)
  }, [phase, shown, done.length])
  useEffect(() => { if (phase === 'running' && report && shown >= STEPS.length) setPhase('report') }, [phase, report, shown])

  const bring = async () => {
    setDone([]); setShown(0); setReport(null); setPhase('running')
    const r: Report = await knox().import().catch((e: unknown) => ({ success: false, message: String(e), items: [] }))
    await refreshStore()
    if (!r.success) {
      setPhase('offer')
      toast({ tone: 'danger', title: "That didn't come over", body: r.message })
      return
    }
    setReport(r)
    setDone(STEPS.map(s => s.id))
    onChanged?.()
  }

  const undo = async () => {
    setBusy(true)
    const r: UndoReport = await knox().undo().catch((e: unknown) => ({ success: false, message: String(e), removed: [], kept: [] }))
    setBusy(false)
    setConfirmUndo(false)
    if (!r.success) { toast({ tone: 'danger', title: "That wasn't undone", body: r.message }); return }
    await refreshStore()
    setUndoReport(r)
    setPhase('undone')
    onChanged?.()
    void load()
  }

  const notNow = async () => {
    setHidden(true)
    await knox().dismiss().catch(() => undefined)
    onDone?.()
  }

  if (!scan?.success || hidden) return null

  const undoDialog = (
    <Dialog open={confirmUndo} onClose={() => !busy && setConfirmUndo(false)} dismissable={!busy} size="sm" icon={<Undo2 size={20} />}
      title="Undo the import from Knox?"
      description={`The servers, alerts, friends' servers and settings that came over are taken back out of ${BRAND.name}. Changes you made to those servers in ${BRAND.name} since go with them.`}
      footer={<>
        <Button variant="ghost" onClick={() => setConfirmUndo(false)} disabled={busy}>Keep them</Button>
        <Button variant="danger" loading={busy} onClick={undo}>Undo the import</Button>
      </>}>
      <p className="text-sm text-hub-subtext">Knox Launcher's own files, the servers' worlds and their backups aren't touched: they stay on disk, and Knox still has every server.</p>
    </Dialog>
  )

  if (phase === 'running') {
    return (
      <Card tone="accent" className="lg:col-span-2" data-testid="knox-progress" aria-live="polite">
        <CardHeader icon={<ArrowRightLeft size={18} />} title="Bringing things over from Knox Launcher" subtitle="Nothing in Knox's folder is changed while this runs." />
        <ol className="space-y-2">
          {STEPS.map((s, i) => {
            const state = i < shown ? 'done' : i === shown ? 'running' : 'waiting'
            return (
              <li key={s.id} className="flex items-center gap-2 text-sm">
                {state === 'done' ? <CheckCircle2 size={16} className="text-hub-success" aria-hidden />
                  : state === 'running' ? <Loader2 size={16} className="text-hub-accent animate-spin" aria-hidden />
                  : <Circle size={16} className="text-hub-faint" aria-hidden />}
                <span className={state === 'waiting' ? 'text-hub-subtext' : 'text-hub-text'}>{s.label}</span>
                <span className="sr-only">{state === 'done' ? 'done' : state === 'running' ? 'in progress' : 'waiting'}</span>
              </li>
            )
          })}
        </ol>
      </Card>
    )
  }

  if (phase === 'report' && report) {
    return (
      <Card tone="success" className="lg:col-span-2" data-testid="knox-report">
        <CardHeader icon={<CheckCircle2 size={18} />} title={`Your Knox Launcher setup is in ${BRAND.name}`}
          subtitle="Knox keeps working as before. Run each server from one app at a time." />
        <div className="space-y-4">
          {GROUPS.map(g => {
            const items = report.items.filter(i => i.status === g.status)
            if (!items.length) return null
            const list = <ItemList items={items} icon={g.icon} />
            return g.status === 'add' || g.status === 'skip'
              ? <section key={g.status}><h4 className="text-sm font-semibold text-hub-text mb-2">{g.title}</h4>{list}</section>
              : <Details key={g.status} label={`${g.title} (${items.length})`}>{list}</Details>
          })}
          <div className="flex gap-2 flex-wrap pt-1">
            <Button variant="primary" onClick={() => { setPhase('offer'); void load(); onDone?.() }}>Done</Button>
            <Button variant="ghost" icon={<Undo2 size={16} />} onClick={() => setConfirmUndo(true)}>Undo the import</Button>
          </div>
        </div>
        {undoDialog}
      </Card>
    )
  }

  if (phase === 'undone' && undoReport) {
    return (
      <Card className="lg:col-span-2" data-testid="knox-undone">
        <CardHeader icon={<Undo2 size={18} />} title="The import is undone" subtitle="Knox Launcher, the worlds and the backups are just as they were." />
        <ul className="space-y-2 mb-3">
          {undoReport.removed.map(l => <li key={l} className="flex items-start gap-2 text-sm text-hub-text"><Check size={16} className="text-hub-success flex-shrink-0 mt-0.5" aria-hidden />{l}</li>)}
          {undoReport.kept.map(l => <li key={l} className="flex items-start gap-2 text-sm text-hub-subtext"><MinusCircle size={16} className="text-hub-info flex-shrink-0 mt-0.5" aria-hidden />{l}</li>)}
        </ul>
        <Button variant="primary" onClick={() => { setPhase('offer'); setUndoReport(null); onDone?.() }}>Done</Button>
      </Card>
    )
  }

  // the offer
  if (scan.found && scan.offer && !scan.dismissed) {
    const add = scan.items.filter(i => i.status === 'add')
    const stays = scan.items.filter(i => i.status === 'stays' || i.status === 'already')
    const skip = scan.items.filter(i => i.status === 'skip')
    const summary = offerSummary(scan.items)
    return (
      <Card tone="accent" className={where === 'overview' ? 'lg:col-span-2' : ''} data-testid="knox-offer">
        <CardHeader icon={<ArrowRightLeft size={18} />} level={where === 'guide' ? 2 : 3}
          title={scan.imported ? 'Knox Launcher has more to bring over' : 'We found Knox Launcher'}
          subtitle={scan.imported ? `Since the last time: ${summary}.` : `Bring your servers, backups and settings over? ${summary ? `That's ${summary}.` : ''}`} />
        <div className="space-y-3">
          <ItemList items={add} icon={<CheckCircle2 size={16} className="text-hub-accent flex-shrink-0 mt-0.5" aria-hidden />} />
          {(stays.length > 0 || skip.length > 0) && (
            <Details label="What stays with Knox">
              <div className="space-y-3">
                {skip.length > 0 && <ItemList items={skip} icon={<XCircle size={16} className="text-hub-warn flex-shrink-0 mt-0.5" aria-hidden />} />}
                <ItemList items={stays} icon={<MinusCircle size={16} className="text-hub-info flex-shrink-0 mt-0.5" aria-hidden />} />
              </div>
            </Details>
          )}
          <p className="text-sm text-hub-subtext">Worlds and backups stay where they are (nothing is copied), and Knox keeps working. You can undo this.</p>
          <div className="flex gap-2 flex-wrap">
            <Button variant={where === 'overview' ? 'secondary' : 'primary'} icon={<ArrowRightLeft size={16} />} onClick={bring}>Bring them over</Button>
            <Button variant="ghost" onClick={notNow}>Not now</Button>
          </div>
        </div>
      </Card>
    )
  }

  // after an import: one line on the Overview, with Undo
  if (where === 'overview' && scan.imported) {
    return (
      <Card padding="sm" className="lg:col-span-2" data-testid="knox-imported">
        <div className="flex items-center gap-3 flex-wrap">
          <Archive size={16} className="text-hub-subtext" aria-hidden />
          <p className="text-sm text-hub-subtext flex-1 min-w-0">
            Brought over from Knox Launcher on {new Date(scan.imported.lastAt).toLocaleDateString()} ({scan.imported.servers} server{scan.imported.servers === 1 ? '' : 's'}). Knox still works as before.
          </p>
          <Button size="sm" variant="ghost" icon={<Undo2 size={14} />} onClick={() => setConfirmUndo(true)}>Undo the import</Button>
        </div>
        {undoDialog}
      </Card>
    )
  }
  return null
}
