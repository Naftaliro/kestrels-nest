// WorldBox's Saves tab: the worlds in the game's save slots with what's in them (name, size,
// age, population, kingdoms, cities), snapshots you can go back to, the game's autosaves, and
// Check & repair (things a world uses that no installed mod has anymore). Every restore and
// repair snapshots the slot first. While WorldBox runs, the world it has open is left alone and
// anything else asks first. Slots are never made or emptied here (Steam Cloud keeps its own list).

import { useEffect, useMemo, useState } from 'react'
import { Camera, Globe2, History, RotateCcw, Trash2, ShieldCheck, Wrench, FolderOpen, AlertTriangle, Clock } from 'lucide-react'
import type { GameTabProps } from '../../../shared/games/ui'
import { Badge, Button, Card, CardHeader, Dialog, EmptyState, humanBytes, toast } from '../../../core/ui/ds'
import { call, HELP, FIELD, LABEL } from './api'
import { useWb, resultToast } from './store'
import type { SlotCard, SnapshotEntry, AutosaveInfo } from './types'

interface Check {
  slot: number; name: string; modifiedMs: number; error?: string
  check: null | { ok: boolean; missing: Array<{ kind: string; id: string; mod: string | null; units: number; items: number; buildings: number }>; modsOff: Array<{ mod: string; units: number }>; totals: { units: number; subspecies: number; items: number; buildings: number; families: number } }
}

type Pending =
  | { kind: 'snapshot'; snap: SnapshotEntry; slot: number }
  | { kind: 'autosave'; auto: AutosaveInfo; slot: number }
  | { kind: 'repair'; check: Check }

const date = (ms?: number) => (ms ? new Date(ms).toLocaleString() : '')

export default function SavesTab({ nav }: GameTabProps) {
  const view = useWb(s => s.slots)
  const keep = useWb(s => s.keep)
  const [selected, setSelected] = useState<number | null>(null)
  const [pending, setPending] = useState<Pending | null>(null)
  const [runningAsk, setRunningAsk] = useState<string | null>(null)
  const [busy, setBusy] = useState<string | null>(null)
  const [checks, setChecks] = useState<Check[] | null>(null)
  useEffect(() => { void useWb.getState().refreshSlots() }, [])
  useEffect(() => { if (view && selected === null && view.slots[0]) setSelected(view.slots[0].slot) }, [view, selected])

  const slot = view?.slots.find(s => s.slot === selected) || null
  const snaps = useMemo(() => (view?.snapshots || []).filter(s => s.slot === selected).sort((a, b) => b.created.localeCompare(a.created)), [view, selected])

  if (!view) return <div className="p-6 text-hub-subtext">Loading...</div>
  if (!view.found || !view.slots.length) {
    return (
      <div className="p-6 max-w-5xl mx-auto">
        <EmptyState icon={<Globe2 size={28} />} title={view.found ? 'No worlds saved yet' : "WorldBox's saves weren't found"}
          body={view.found ? 'Save a world in WorldBox (it has 30 slots), and it shows up here with its snapshots.' : 'Start WorldBox once so it makes its save folder, then come back.'}
          action={{ label: 'Go to Play', onClick: () => nav.openTab('launch') }} />
      </div>
    )
  }

  const go = async (p: Pending, confirmRunning = false) => {
    setBusy('go')
    const r = p.kind === 'snapshot' ? await call('saves:restore', p.snap.id, p.slot, confirmRunning)
      : p.kind === 'autosave' ? await call('saves:restoreAutosave', p.auto.id, p.slot, confirmRunning)
        : await call('saves:repair', p.check.slot, p.check.modifiedMs, confirmRunning)
    setBusy(null)
    if (!r.success && r.code === 'game-running') { setRunningAsk(r.message || ''); return }
    setPending(null)
    setRunningAsk(null)
    toast(resultToast(r, p.kind === 'repair' ? `Slot ${p.check.slot} repaired. A snapshot from before is kept.` : `Slot ${p.slot} restored. A snapshot from before is kept, so this can be undone.`, p.kind === 'repair' ? "It wasn't repaired" : "It wasn't restored"))
    if (p.kind === 'repair' && r.success) setChecks(c => c?.filter(x => x.slot !== p.check.slot) ?? null)
    await useWb.getState().refreshSlots()
  }

  const snapshotNow = async (s: SlotCard) => {
    setBusy(`snap-${s.slot}`)
    const r = await call('saves:snapshot', s.slot)
    setBusy(null)
    toast(resultToast(r, `Snapshot of slot ${s.slot} taken`))
    await useWb.getState().refreshSlots()
  }
  const remove = async (snap: SnapshotEntry) => {
    const r = await call('saves:deleteSnapshot', snap.id)
    toast(resultToast(r, 'Snapshot deleted'))
    await useWb.getState().refreshSlots()
  }
  const checkAll = async () => {
    setBusy('check')
    const r = await call<{ results: Check[] }>('saves:check', 'all')
    setBusy(null)
    if (!r.success) { toast({ tone: 'danger', title: "The worlds couldn't be checked", body: r.message }); return }
    setChecks(r.results)
    const bad = r.results.filter(c => c.check && !c.check.ok).length
    toast({ tone: bad ? 'warn' : 'success', title: bad ? `${bad} world${bad === 1 ? '' : 's'} won't load as they are` : 'Every world should load' })
  }

  return (
    <div className="h-full overflow-y-auto">
      <div className="px-6 py-6 max-w-6xl mx-auto space-y-4">
        {view.running && (
          <Card tone="warn">
            <CardHeader icon={<AlertTriangle size={18} />} title="WorldBox is running"
              subtitle={view.likelyOpen ? `Slot ${view.likelyOpen} looks like the world open in the game, so it's left alone until WorldBox closes. Restoring another slot asks first.` : 'Restoring asks first: if that world is open in the game, the game would save over it.'} />
          </Card>
        )}
        <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr),minmax(0,1.1fr)]">
          <Card padding="sm" data-testid="wb-slots">
            <div className="px-1 pb-2"><CardHeader icon={<Globe2 size={18} />} title="Your worlds" subtitle={`${view.slots.length} saved · snapshots use ${humanBytes(view.usage.bytes)} (${keep} kept per world)`} /></div>
            <ul className="space-y-1">
              {view.slots.map(s => <SlotItem key={s.slot} s={s} active={s.slot === selected} open={view.likelyOpen === s.slot} onClick={() => setSelected(s.slot)} />)}
            </ul>
          </Card>
          {slot && (
            <div className="space-y-4">
              <SlotDetails s={slot} />
              <Card data-testid="wb-snapshots">
                <CardHeader icon={<History size={18} />} title="Snapshots" subtitle="Taken before every restore and repair, and when you ask. The oldest go first."
                  actions={<Button size="sm" icon={<Camera size={14} />} loading={busy === `snap-${slot.slot}`} onClick={() => snapshotNow(slot)}>Snapshot now</Button>} />
                {!snaps.length ? <p className="text-sm text-hub-subtext">None yet for this world.</p> : (
                  <ul className="divide-y divide-hub-border">
                    {snaps.map(sn => (
                      <li key={sn.id} className="py-2 flex items-center gap-2 flex-wrap text-sm">
                        <div className="flex-1 min-w-0">
                          <p className="text-hub-text">{new Date(sn.created).toLocaleString()} {sn.name && <span className="text-hub-subtext">· {sn.name}</span>}</p>
                          <p className="text-xs text-hub-muted">{sn.reason || 'snapshot'} · {humanBytes(sn.bytes)}</p>
                        </div>
                        <Button size="sm" icon={<RotateCcw size={14} />} disabled={view.likelyOpen === slot.slot || !!busy} onClick={() => setPending({ kind: 'snapshot', snap: sn, slot: slot.slot })}>Restore</Button>
                        <Button size="sm" variant="ghost" icon={<Trash2 size={14} />} aria-label="Delete snapshot" onClick={() => remove(sn)} />
                      </li>
                    ))}
                  </ul>
                )}
              </Card>
            </div>
          )}
        </div>

        <Card data-testid="wb-autosaves">
          <CardHeader icon={<Clock size={18} />} title="Autosaves" subtitle="WorldBox saves the world you're playing every few minutes. Put one back into a slot that holds a world (that slot is snapshotted first)." />
          {!view.autosaves.length ? <p className="text-sm text-hub-subtext">No autosaves yet.</p> : (
            <ul className="divide-y divide-hub-border">
              {view.autosaves.slice(0, 12).map(a => (
                <li key={a.id} className="py-2 flex items-center gap-2 flex-wrap text-sm">
                  <div className="flex-1 min-w-0">
                    <p className="text-hub-text">{a.name || 'Unnamed world'} <span className="text-hub-subtext">· {new Date(a.timestamp * 1000).toLocaleString()}</span></p>
                    <p className="text-xs text-hub-muted">{[a.size && `${a.size} map`, a.year !== undefined && `year ${a.year}`, a.population !== undefined && `${a.population.toLocaleString()} people`, humanBytes(a.bytes)].filter(Boolean).join(' · ')}</p>
                  </div>
                  <Button size="sm" icon={<RotateCcw size={14} />} disabled={!!busy || !slot} onClick={() => slot && setPending({ kind: 'autosave', auto: a, slot: slot.slot })}>Restore into slot {slot?.slot}</Button>
                </li>
              ))}
            </ul>
          )}
        </Card>

        <Card data-testid="wb-check">
          <CardHeader icon={<ShieldCheck size={18} />} title="Check & repair" subtitle="Finds creatures, items and buildings a world uses that no installed mod has anymore (a world like that may not load). Repair takes them out; the slot is snapshotted first."
            actions={<Button size="sm" icon={<ShieldCheck size={14} />} loading={busy === 'check'} disabled={!!busy} onClick={checkAll}>Check all worlds</Button>} />
          {checks && (checks.length === 0 ? <p className="text-sm text-hub-subtext">No worlds to check.</p> : (
            <ul className="divide-y divide-hub-border">
              {checks.map(c => (
                <li key={c.slot} className="py-2 text-sm">
                  <div className="flex items-center gap-2 flex-wrap">
                    <span className="flex-1 text-hub-text">Slot {c.slot}: {c.name || 'Unnamed world'}</span>
                    {c.error ? <Badge tone="danger">Couldn't read</Badge> : c.check?.ok ? <Badge tone="success">Loads</Badge> : <Badge tone="warn">Needs a repair</Badge>}
                    {c.check && !c.check.ok && <Button size="sm" icon={<Wrench size={14} />} disabled={!!busy || view.likelyOpen === c.slot} onClick={() => setPending({ kind: 'repair', check: c })}>Repair</Button>}
                  </div>
                  {c.error && <p className="text-xs text-hub-danger mt-0.5">{c.error}</p>}
                  {c.check && !c.check.ok && (
                    <p className="text-xs text-hub-subtext mt-0.5">
                      Missing: {c.check.missing.slice(0, 6).map(m => `${m.id}${m.mod ? ` (from ${m.mod}, switched off)` : ''}`).join(', ')}{c.check.missing.length > 6 ? `, and ${c.check.missing.length - 6} more` : ''}.
                      {' '}A repair removes {c.check.totals.units} creature{c.check.totals.units === 1 ? '' : 's'}, {c.check.totals.items} item{c.check.totals.items === 1 ? '' : 's'} and {c.check.totals.buildings} building{c.check.totals.buildings === 1 ? '' : 's'}.
                      {c.check.modsOff.length > 0 && ` Or switch ${c.check.modsOff.map(m => m.mod).join(', ')} back on instead.`}
                    </p>
                  )}
                </li>
              ))}
            </ul>
          ))}
        </Card>
        <div className="flex gap-2">
          <Button size="sm" variant="ghost" icon={<FolderOpen size={14} />} onClick={() => void call('saves:openFolder', 'saves')}>Open the saves folder</Button>
          <Button size="sm" variant="ghost" icon={<FolderOpen size={14} />} onClick={() => void call('saves:openFolder', 'snapshots')}>Open the snapshots folder</Button>
        </div>
      </div>

      <Dialog open={!!pending} onClose={() => !busy && (setPending(null), setRunningAsk(null))} size="sm" icon={pending?.kind === 'repair' ? <Wrench size={20} /> : <RotateCcw size={20} />}
        title={pending?.kind === 'repair' ? `Repair slot ${pending.check.slot}?` : pending ? `Restore into slot ${pending.slot}?` : ''}
        description={runningAsk || (pending?.kind === 'repair' ? 'What the world uses that no installed mod has is taken out. The slot is snapshotted first, so this can be undone.' : 'The world in that slot is replaced. It is snapshotted first, so this can be undone from its snapshots.')}
        footer={<>
          <Button variant="ghost" onClick={() => { setPending(null); setRunningAsk(null) }} disabled={!!busy}>Cancel</Button>
          <Button variant={runningAsk ? 'danger' : 'primary'} loading={busy === 'go'} onClick={() => pending && go(pending, !!runningAsk)}>{runningAsk ? 'Go ahead anyway' : pending?.kind === 'repair' ? 'Repair' : 'Restore'}</Button>
        </>}>
        {pending?.kind === 'snapshot' && <p className="text-sm text-hub-subtext">From {new Date(pending.snap.created).toLocaleString()}{pending.snap.name ? ` (${pending.snap.name})` : ''}.</p>}
        {pending?.kind === 'autosave' && (
          <div>
            <label className={LABEL} htmlFor="wb-into">Into slot</label>
            <select id="wb-into" className={FIELD} value={pending.slot} onChange={e => setPending({ ...pending, slot: Number(e.target.value) })}>
              {view.slots.filter(s => s.slot !== view.likelyOpen).map(s => <option key={s.slot} value={s.slot}>Slot {s.slot}: {s.name || 'Unnamed world'}</option>)}
            </select>
            <p className={HELP}>Only slots that hold a world: Steam Cloud keeps its own list of slots.</p>
          </div>
        )}
      </Dialog>
    </div>
  )
}

function SlotItem({ s, active, open, onClick }: { s: SlotCard; active: boolean; open: boolean; onClick: () => void }) {
  return (
    <li>
      <button type="button" onClick={onClick} aria-pressed={active}
        className={`w-full text-left rounded-lg px-3 py-2 border transition-colors ${active ? 'border-hub-accent bg-hub-accent/10' : 'border-transparent hover:bg-hub-base'}`}>
        <div className="flex items-center gap-2">
          <span className="text-xs text-hub-muted w-12 flex-shrink-0">Slot {s.slot}</span>
          <span className="text-sm text-hub-text flex-1 truncate">{s.name || 'Unnamed world'}</span>
          {open && <Badge tone="warn">Open in game</Badge>}
          {s.modded && <Badge tone="accent">Modded</Badge>}
        </div>
        <p className="text-xs text-hub-subtext mt-0.5 pl-14">{[s.size && `${s.size} map`, s.age, s.year !== undefined && `year ${s.year}`, s.population !== undefined && `${s.population.toLocaleString()} people`].filter(Boolean).join(' · ')}</p>
      </button>
    </li>
  )
}

function SlotDetails({ s }: { s: SlotCard }) {
  const [img, setImg] = useState<string | null>(null)
  useEffect(() => {
    setImg(null)
    if (s.hasPreview) void call<{ url: string | null }>('saves:preview', s.slot).then(r => r.success && setImg(r.url))
  }, [s.slot, s.modifiedMs, s.hasPreview])
  const facts: Array<[string, string]> = [
    ['Map', s.size ? `${s.size} chunks` : 'unknown'],
    ['Age', s.age || 'unknown'],
    ['Year', s.year !== undefined ? String(s.year) : 'unknown'],
    ['Population', s.population !== undefined ? s.population.toLocaleString() : 'unknown'],
    ['Kingdoms', s.kingdoms !== undefined ? String(s.kingdoms) : 'unknown'],
    ['Cities', s.cities !== undefined ? String(s.cities) : 'unknown'],
    ['Creatures', s.units !== undefined ? s.units.toLocaleString() : 'unknown'],
    ['Saved', date(s.modifiedMs) || 'unknown'],
  ]
  return (
    <Card data-testid="wb-slot">
      <div className="flex gap-4 flex-wrap">
        {img ? <img src={img} alt={`Map of ${s.name}`} className="w-40 h-40 object-cover rounded-lg border border-hub-border [image-rendering:pixelated]" />
          : <div className="w-40 h-40 rounded-lg border border-hub-border bg-hub-base flex items-center justify-center text-hub-muted"><Globe2 size={32} /></div>}
        <div className="flex-1 min-w-[14rem]">
          <h3 className="text-base font-semibold text-hub-text">{s.name || 'Unnamed world'}</h3>
          <p className="text-xs text-hub-muted">Slot {s.slot} · {humanBytes(s.bytes)}</p>
          <dl className="grid grid-cols-2 gap-x-4 gap-y-1 text-sm mt-2">
            {facts.map(([k, v]) => <div key={k} className="contents"><dt className="text-hub-subtext">{k}</dt><dd className="text-hub-text">{v}</dd></div>)}
          </dl>
          {s.modsActive && s.modsActive.length > 0 && <p className={HELP}>Saved with {s.modsActive.length} mod{s.modsActive.length === 1 ? '' : 's'} on.</p>}
          {s.metaProblem && <p className="text-xs text-hub-warn mt-1">{s.metaProblem}</p>}
        </div>
      </div>
    </Card>
  )
}
