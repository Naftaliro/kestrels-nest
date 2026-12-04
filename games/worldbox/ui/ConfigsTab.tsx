// WorldBox's Configs tab: Performance mode (CoreScale's Turbo Mode as one switch), the
// difficulty and pace presets (a group of suite settings at once, with exactly what changes
// and an undo), and each installed suite mod's settings in the core's form editor (history and
// undo included). Everything takes effect the next time WorldBox starts.

import { useCallback, useEffect, useMemo, useState } from 'react'
import { Settings2, Zap, Gauge, Undo2, Sparkles, Leaf, Swords, Hourglass, Flame, Package } from 'lucide-react'
import type { GameTabProps } from '../../../shared/games/ui'
import type { ConfigFileDescriptor } from '../../../shared/games/types'
import { Button, Card, CardHeader, EmptyState, Switch, toast } from '../../../core/ui/ds'
import { ConfigEditor } from '../../../core/ui/configs/ConfigsPanel'
import { call, hub, FIELD, LABEL, HELP } from './api'
import { useWb, resultToast } from './store'

const STATIC_ID = 'suite-settings'

interface PresetInfo { id: string; name: string; tagline: string; description: string }
interface PresetChange { folder: string; fileName: string; key: string; label: string; from: unknown; to: unknown }
interface PresetPreview { preset: PresetInfo; changes: PresetChange[]; unchanged: number; skipped: string[] }
interface PresetBackup { id: string; presetId: string; presetName: string; created: string }

const ICONS: Record<string, JSX.Element> = {
  classic: <Sparkles size={16} />, 'peaceful-sandbox': <Leaf size={16} />, 'endless-wars': <Swords size={16} />, 'long-chronicle': <Hourglass size={16} />, chaos: <Flame size={16} />,
}

function show(v: unknown): string {
  if (v === undefined) return 'default'
  if (typeof v === 'boolean') return v ? 'on' : 'off'
  if (typeof v === 'number') return Number.isInteger(v) ? String(v) : String(Math.round(v * 1000) / 1000)
  return String(v)
}

export default function ConfigsTab({ nav }: GameTabProps) {
  const [files, setFiles] = useState<ConfigFileDescriptor[] | null>(null)
  const [fileId, setFileId] = useState('')
  const [nonce, setNonce] = useState(0)
  const running = useWb(s => s.overview?.running ?? false)
  const load = useCallback(() => hub().configs.files('worldbox', null).then((r: { files?: ConfigFileDescriptor[] }) => {
    const all = r.files || []
    const own = all.filter(f => f.id !== STATIC_ID)
    const list = own.length ? own : all
    setFiles(list)
    setFileId(id => (list.some(f => f.id === id) ? id : list[0]?.id || ''))
  }), [])
  useEffect(() => { void load() }, [load])
  useEffect(() => {
    const off = (window.hub as any).games.worldbox.on('changed', (what: string) => { if (what === 'configs' || what === 'mods' || what === 'all') { void load(); setNonce(n => n + 1) } })
    return off
  }, [load])

  if (!files) return <div className="p-6 text-hub-subtext">Loading...</div>
  const own = files.filter(f => f.id !== STATIC_ID)
  if (!own.length) {
    return (
      <div className="p-6 max-w-5xl mx-auto">
        <EmptyState icon={<Settings2 size={28} />} title="No suite mod settings yet" body="Each WorldBox Suite mod you install has its settings here, in plain words. Install the suite on the Mods tab."
          action={{ label: 'Go to Mods', onClick: () => nav.openTab('mods'), icon: <Package size={16} /> }} />
      </div>
    )
  }
  const file = files.find(f => f.id === fileId)
  const turbo = own.find(f => f.id.startsWith('CoreScale.') && f.schema?.fields.some(x => x.key === 'TurboMode'))
  return (
    <div className="h-full overflow-y-auto">
      <div className="px-6 py-6 max-w-5xl mx-auto space-y-4">
        {turbo && <PerformanceCard fileId={turbo.id} running={running} nonce={nonce} onChanged={() => setNonce(n => n + 1)} />}
        <PresetsCard running={running} onChanged={() => setNonce(n => n + 1)} />
        <Card padding="none">
          <div className="px-5 pt-5 pb-3 flex gap-4 flex-wrap items-end border-b border-hub-border">
            <div className="w-80">
              <label className={LABEL} htmlFor="wb-file">Mod settings</label>
              <select id="wb-file" className={FIELD} value={fileId} onChange={e => setFileId(e.target.value)}>
                {own.map(f => <option key={f.id} value={f.id}>{f.label}</option>)}
              </select>
            </div>
            <p className={`${HELP} flex-1 min-w-[16rem]`}>The mods read these when WorldBox starts.{running ? ' WorldBox is running: close it to save.' : ''}</p>
          </div>
          <div className="min-h-[24rem]">
            {file && <ConfigEditor key={`${file.id}-${nonce}`} gameId="worldbox" file={file} scopeId={null} />}
          </div>
        </Card>
      </div>
    </div>
  )
}

function PerformanceCard({ fileId, running, nonce, onChanged }: { fileId: string; running: boolean; nonce: number; onChanged: () => void }) {
  const [on, setOn] = useState<boolean | null>(null)
  const [busy, setBusy] = useState(false)
  useEffect(() => {
    hub().configs.read('worldbox', fileId, null).then((r: { success?: boolean; doc?: { values: Record<string, string> | null } }) => {
      const v = r?.doc?.values?.TurboMode
      setOn(v === undefined ? false : v === 'true')
    }).catch(() => setOn(null))
  }, [fileId, nonce])
  if (on === null) return null
  const flip = async (next: boolean) => {
    setBusy(true)
    const r = await hub().configs.writeValues('worldbox', fileId, null, { TurboMode: next })
    setBusy(false)
    toast(resultToast(r, next ? 'Performance mode on. It takes effect the next time WorldBox starts.' : 'Performance mode off. It takes effect the next time WorldBox starts.', "Performance mode didn't change"))
    if (r.success) { setOn(next); onChanged() }
  }
  return (
    <Card data-testid="wb-performance">
      <CardHeader icon={<Zap size={18} />} title="Performance mode"
        subtitle="CoreScale's Turbo Mode: its most-trimmed detail tier (shadows, sparkles and walk animations off, enemy searches and AI decisions spread out) and one simulation step fewer while frames are slow at 40x and 60x. On a busy 3,500-unit world at 40x that's more than twice vanilla's frame rate, for a little less game speed than the suite's defaults. You can also switch it in the game (F8 or the bottom power bar)." />
      <Switch checked={on} disabled={busy || running} onChange={flip} label={on ? 'On' : 'Off'} description={running ? 'WorldBox is running: close it to change this.' : 'Only this one setting changes; every other CoreScale setting stays as it is.'} />
    </Card>
  )
}

function PresetsCard({ running, onChanged }: { running: boolean; onChanged: () => void }) {
  const [presets, setPresets] = useState<PresetInfo[]>([])
  const [last, setLast] = useState<PresetBackup | null>(null)
  const [preview, setPreview] = useState<PresetPreview | null>(null)
  const [busy, setBusy] = useState<string | null>(null)
  const load = useCallback(async () => {
    const r = await call<{ presets: PresetInfo[]; lastApplied: PresetBackup | null }>('presets:list')
    if (r.success) { setPresets(r.presets); setLast(r.lastApplied) }
  }, [])
  useEffect(() => { void load() }, [load])
  const open = async (id: string) => {
    if (preview?.preset.id === id) { setPreview(null); return }
    setBusy(id)
    const r = await call<{ preview: PresetPreview }>('presets:preview', id)
    setBusy(null)
    if (r.success) setPreview(r.preview)
    else toast({ tone: 'danger', title: "That preset can't be shown", body: r.message })
  }
  const apply = async () => {
    if (!preview) return
    setBusy('apply')
    const r = await call('presets:apply', preview.preset.id)
    setBusy(null)
    toast(resultToast(r, `${preview.preset.name} applied. It takes effect the next time WorldBox starts.`))
    if (r.success) { setPreview(null); onChanged() }
    await load()
  }
  const undo = async () => {
    setBusy('undo')
    const r = await call('presets:undo')
    setBusy(null)
    toast(resultToast(r, `Settings are back to how they were before ${last?.presetName}.`))
    if (r.success) onChanged()
    await load()
  }
  const byMod = useMemo(() => {
    const m = new Map<string, PresetChange[]>()
    for (const c of preview?.changes ?? []) m.set(c.folder, [...(m.get(c.folder) ?? []), c])
    return m
  }, [preview])
  if (!presets.length) return null
  return (
    <Card data-testid="wb-presets">
      <CardHeader icon={<Gauge size={18} />} title="Difficulty and pace" subtitle="Sets a group of suite mod settings at once. Your other settings stay as they are."
        actions={last ? <Button size="sm" variant="ghost" icon={<Undo2 size={14} />} loading={busy === 'undo'} disabled={running || !!busy} onClick={undo}>Undo {last.presetName}</Button> : undefined} />
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-2">
        {presets.map(p => {
          const active = preview?.preset.id === p.id
          return (
            <button key={p.id} type="button" onClick={() => void open(p.id)} disabled={!!busy} aria-pressed={active}
              className={`text-left rounded-lg border px-3 py-2.5 transition-colors ${active ? 'border-hub-accent bg-hub-accent/10' : 'border-hub-border hover:border-hub-muted bg-hub-base'} disabled:opacity-50`}>
              <div className="flex items-center gap-2 text-sm font-medium text-hub-text"><span className="text-hub-accent">{ICONS[p.id] ?? <Gauge size={16} />}</span>{p.name}</div>
              <p className="text-xs text-hub-subtext mt-1">{p.tagline}</p>
            </button>
          )
        })}
      </div>
      {preview && (
        <div className="mt-4 rounded-lg border border-hub-border p-4">
          <p className="text-sm text-hub-text">{preview.preset.description}</p>
          {preview.changes.length === 0
            ? <p className={HELP}>Nothing to change: your settings already match.</p>
            : (
              <div className="mt-3 space-y-3">
                {[...byMod.entries()].map(([folder, list]) => (
                  <div key={folder}>
                    <p className="text-xs font-semibold text-hub-subtext uppercase tracking-wide">{folder}</p>
                    <ul className="mt-1 space-y-0.5">
                      {list.map(c => <li key={`${c.fileName}-${c.key}`} className="text-sm text-hub-text">{c.label}: <span className="text-hub-subtext">{show(c.from)}</span> → <span className="font-medium">{show(c.to)}</span></li>)}
                    </ul>
                  </div>
                ))}
              </div>
            )}
          {preview.skipped.length > 0 && <p className={HELP}>Skipped (not installed): {preview.skipped.join(', ')}.</p>}
          <div className="flex gap-2 mt-3">
            <Button variant="primary" loading={busy === 'apply'} disabled={running || !!busy || !preview.changes.length} onClick={apply}>Apply {preview.preset.name}</Button>
            <Button variant="ghost" onClick={() => setPreview(null)}>Cancel</Button>
          </div>
          {running && <p className={HELP}>WorldBox is running: close it to apply a preset.</p>}
        </div>
      )}
    </Card>
  )
}
