// The mod profile switcher any game's Play or Mods tab can drop in: Vanilla (always there)
// and the game's profiles, one click to switch, "Turn off all mods" with a way back, new /
// rename / duplicate / delete, share codes both ways, and the way into "Find the broken mod".
// Talks to window.hub.profiles (core/main/mods/hub.ts); the game's own screens edit what's
// in a profile.

import { useCallback, useEffect, useState } from 'react'
import { Layers, Plus, Pencil, Copy, Trash2, Share2, Link2, PowerOff, Power, Stethoscope, Check, RotateCcw } from 'lucide-react'
import { Badge, Button, Card, CardHeader, Dialog, ErrorPanel, toast } from '../ds'
import ConfirmDialog from '../components/ConfirmDialog'
import { profilesApi, diagnoseApi, copyText, modsText, whenText, type ProfilesView, type ProfileRow } from './api'
import DiagnoseWizard from './DiagnoseWizard'
import { gameById } from '../../../games/index'
import { SharePreviewList } from '../share/SharePreviewList'
import type { SharePreview } from '../../../shared/share/preview'
import { BRAND } from '../../../shared/brand'

const FIELD = 'w-full h-10 px-3 rounded-lg bg-hub-base border border-hub-border text-sm text-hub-text placeholder:text-hub-muted focus:outline-none focus:border-hub-accent'

export interface ProfileSwitcherProps {
  gameId: string
  gameName: string
  // after any change (the game's screens reload what they show)
  onChange?: () => void
  // "Edit mods": the game opens its own editor for this profile
  onEdit?: (profileId: string) => void
  // what the switch means in this game, under the title
  subtitle?: string
}

export default function ProfileSwitcher({ gameId, gameName, onChange, onEdit, subtitle }: ProfileSwitcherProps) {
  const [v, setV] = useState<ProfilesView | null>(null)
  const [err, setErr] = useState<string | null>(null)
  const [busy, setBusy] = useState<string | null>(null)
  const [naming, setNaming] = useState<null | { mode: 'new' } | { mode: 'rename'; id: string; name: string }>(null)
  const [sharing, setSharing] = useState<null | { name: string; code: string; mods: number }>(null)
  const [importing, setImporting] = useState(false)
  const [deleting, setDeleting] = useState<ProfileRow | null>(null)
  const [wizard, setWizard] = useState(false)

  const load = useCallback(async () => {
    const r = await profilesApi.list(gameId)
    if (r.success) { setV(r); setErr(null) } else setErr(r.message || "The profiles didn't load.")
  }, [gameId])
  useEffect(() => { void load() }, [load])
  useEffect(() => profilesApi.onChanged(g => { if (g === gameId) void load() }), [gameId, load])

  const run = async (key: string, fn: () => Promise<{ success: boolean; message?: string }>, done?: string) => {
    setBusy(key)
    const r = await fn()
    setBusy(null)
    if (!r.success) toast({ tone: 'danger', title: "That didn't work", body: r.message })
    else if (done) toast({ tone: 'success', title: done })
    await load()
    onChange?.()
    return r
  }

  if (err && !v) return <Card tone="danger"><ErrorPanel compact title="Mod profiles didn't load" body={err} onRetry={load} /></Card>
  if (!v) return <Card><p className="text-sm text-hub-subtext">Loading mod profiles...</p></Card>

  const active = v.profiles.find(p => p.id === v.active) || v.profiles[0]
  const previous = v.previous ? v.profiles.find(p => p.id === v.previous) : null

  return (
    <Card data-testid="profile-switcher">
      <CardHeader level={2} icon={<Layers size={20} />} title="Mod profile"
        subtitle={subtitle || `What Play starts ${gameName} with. Switching never deletes anything.`}
        actions={<div className="flex gap-2">
          <Button size="sm" variant="ghost" icon={<Link2 size={14} />} disabled={v.diagnosing} onClick={() => setImporting(true)}>Use a code</Button>
          <Button size="sm" icon={<Plus size={14} />} disabled={v.diagnosing} onClick={() => setNaming({ mode: 'new' })}>New profile</Button>
        </div>} />

      {v.diagnosing && (
        <div className="mb-3 rounded-lg border border-hub-warn/40 bg-hub-warn/10 p-3 flex items-center gap-3 flex-wrap" role="status">
          <Stethoscope size={18} className="text-hub-warn flex-shrink-0" aria-hidden />
          <p className="text-sm text-hub-text flex-1 min-w-[200px]">Finding the broken mod. Play uses a temporary copy until you're done; your profile is untouched.</p>
          <Button size="sm" variant="primary" onClick={() => setWizard(true)}>Continue</Button>
          <Button size="sm" icon={<RotateCcw size={14} />} loading={busy === 'restore'} onClick={() => run('restore', () => diagnoseApi.restore(gameId), 'Your mods are back as they were')}>Restore my mods</Button>
        </div>
      )}

      <div role="radiogroup" aria-label={`${gameName} mod profiles`} className="grid gap-2 sm:grid-cols-2">
        {v.profiles.map(p => {
          const on = !v.diagnosing && p.id === v.active
          return (
            <button key={p.id} role="radio" aria-checked={on} disabled={v.diagnosing || busy !== null}
              onClick={() => { if (!on) void run(`s:${p.id}`, () => profilesApi.switchTo(gameId, p.id), p.vanilla ? `${gameName} starts without mods` : `Play now uses "${p.name}"`) }}
              className={`text-left rounded-lg border px-4 py-3 min-h-[56px] transition-colors disabled:opacity-60 ${on ? 'border-hub-accent bg-hub-accent/10' : 'border-hub-border hover:border-hub-accent/60'}`}>
              <span className="flex items-center gap-2">
                <span className={`w-4 h-4 rounded-full border-2 flex items-center justify-center flex-shrink-0 ${on ? 'border-hub-accent' : 'border-hub-muted'}`} aria-hidden>
                  {on && <span className="w-2 h-2 rounded-full bg-hub-accent" />}
                </span>
                <span className="text-sm font-medium text-hub-text truncate">{p.name}</span>
                {on && <Badge tone="success">On</Badge>}
              </span>
              <span className="block text-xs text-hub-subtext mt-1 ml-6">
                {p.vanilla ? 'No mods: the game as it comes' : `${modsText(p.enabledMods)} on${p.mods > p.enabledMods ? `, ${p.mods - p.enabledMods} off` : ''}`}
                {!p.vanilla && !!p.missingMods && <> · <span title="This profile came from another app or PC. Switching to it adds the ones the app can get (the WorldBox Suite); the rest you add from where they came from.">{p.missingMods === p.enabledMods ? 'not on this PC yet' : `${p.missingMods} not on this PC yet`}</span></>}
                {p.lastGood && <> · <span title={p.lastGood.reason}>worked {whenText(p.lastGood.at)}</span></>}
              </span>
            </button>
          )
        })}
      </div>

      {!v.diagnosing && (
        <div className="flex gap-2 flex-wrap mt-4">
          {!active.vanilla && <Button icon={<PowerOff size={16} />} loading={busy === 'off'} onClick={() => run('off', () => profilesApi.turnOff(gameId), `All mods off. "${active.name}" is kept as it is.`)}>Turn off all mods</Button>}
          {active.vanilla && previous && <Button icon={<Power size={16} />} loading={busy === 'on'} onClick={() => run('on', () => profilesApi.turnOn(gameId), `"${previous.name}" is on again`)}>Turn mods back on ({previous.name})</Button>}
          {!active.vanilla && onEdit && <Button variant="ghost" icon={<Pencil size={16} />} onClick={() => onEdit(active.id)}>Edit mods</Button>}
          {!active.vanilla && <Button variant="ghost" icon={<Pencil size={16} />} onClick={() => setNaming({ mode: 'rename', id: active.id, name: active.name })}>Rename</Button>}
          {!active.vanilla && <Button variant="ghost" icon={<Copy size={16} />} loading={busy === 'dup'} onClick={() => run('dup', () => profilesApi.duplicate(gameId, active.id), 'Copy made')}>Duplicate</Button>}
          {!active.vanilla && <Button variant="ghost" icon={<Share2 size={16} />} loading={busy === 'share'} onClick={async () => {
            setBusy('share')
            const r = await profilesApi.exportCode(gameId, active.id)
            setBusy(null)
            if (r.success) setSharing({ name: active.name, code: r.code, mods: r.mods }); else toast({ tone: 'danger', title: "The code wasn't made", body: r.message })
          }}>Share as code</Button>}
          {!active.vanilla && <Button variant="ghost" icon={<Trash2 size={16} />} onClick={() => setDeleting(active)}>Delete</Button>}
          <span className="flex-1" />
          {!active.vanilla && active.enabledMods > 0 && <Button variant="ghost" icon={<Stethoscope size={16} />} onClick={() => setWizard(true)}>Something broken? Find the broken mod</Button>}
        </div>
      )}

      <NameDialog open={!!naming} title={naming?.mode === 'rename' ? 'Rename profile' : 'New mod profile'} initial={naming?.mode === 'rename' ? naming.name : 'My mods'}
        confirm={naming?.mode === 'rename' ? 'Rename' : 'Make profile'} onClose={() => setNaming(null)}
        onSubmit={async name => {
          const n = naming
          setNaming(null)
          if (n?.mode === 'rename') await run('rename', () => profilesApi.rename(gameId, n.id, name), 'Renamed')
          else {
            const r = await run('new', () => profilesApi.create(gameId, name), `"${name}" made`)
            if (r.success && 'id' in r && typeof r.id === 'string') { await profilesApi.switchTo(gameId, r.id); await load(); onChange?.(); onEdit?.(r.id) }
          }
        }} />
      <ShareCodeDialog share={sharing} onClose={() => setSharing(null)} />
      <ImportCodeDialog gameId={gameId} open={importing} onClose={() => setImporting(false)} onDone={async () => { setImporting(false); await load(); onChange?.() }} />
      <ConfirmDialog isOpen={!!deleting} danger title={`Delete "${deleting?.name}"?`}
        message={`Its mod list goes${gameById(gameId)?.mods?.loader?.id === 'bepinex' ? ', with its mods and their settings' : ''}. ${gameName} itself, Vanilla and your other profiles stay as they are.`}
        confirmLabel="Delete profile" onCancel={() => setDeleting(null)}
        onConfirm={() => { const d = deleting!; setDeleting(null); void run('del', () => profilesApi.remove(gameId, d.id), `"${d.name}" deleted`) }} />
      {wizard && <DiagnoseWizard gameId={gameId} gameName={gameName} onClose={() => { setWizard(false); void load(); onChange?.() }} />}
    </Card>
  )
}

function NameDialog({ open, title, initial, confirm, onClose, onSubmit }: { open: boolean; title: string; initial: string; confirm: string; onClose: () => void; onSubmit: (name: string) => void }) {
  const [name, setName] = useState(initial)
  useEffect(() => { if (open) setName(initial) }, [open, initial])
  return (
    <Dialog open={open} onClose={onClose} title={title} icon={<Layers size={18} />} size="sm"
      footer={<><Button variant="ghost" onClick={onClose}>Cancel</Button><Button variant="primary" disabled={!name.trim()} onClick={() => onSubmit(name)}>{confirm}</Button></>}>
      <form onSubmit={e => { e.preventDefault(); if (name.trim()) onSubmit(name) }}>
        <label className="block text-sm font-medium text-hub-text mb-1" htmlFor="profile-name">Name</label>
        <input id="profile-name" className={FIELD} value={name} maxLength={80} onChange={e => setName(e.target.value)} />
        <p className="text-xs text-hub-subtext mt-1">For example "Friends' server", "Solo" or "Building".</p>
      </form>
    </Dialog>
  )
}

function ShareCodeDialog({ share, onClose }: { share: { name: string; code: string; mods: number } | null; onClose: () => void }) {
  const [copied, setCopied] = useState(false)
  useEffect(() => setCopied(false), [share?.code])
  return (
    <Dialog open={!!share} onClose={onClose} title={`Share "${share?.name}"`} icon={<Share2 size={18} />} size="md"
      description={`A code with this profile's ${modsText(share?.mods || 0)} (and their versions where the game has them). A friend pastes it into "Use a code".`}
      footer={<><Button variant="ghost" onClick={onClose}>Close</Button><Button variant="primary" icon={copied ? <Check size={16} /> : <Copy size={16} />} onClick={async () => setCopied(await copyText(share!.code))}>{copied ? 'Copied' : 'Copy code'}</Button></>}>
      <textarea readOnly aria-label="Share code" className="w-full h-28 p-3 rounded-lg bg-hub-base border border-hub-border text-xs font-mono text-hub-text break-all resize-none" value={share?.code || ''} onFocus={e => e.currentTarget.select()} />
      <p className="text-xs text-hub-subtext mt-2">Nothing is uploaded: the code itself carries the list. It holds no passwords or paths.</p>
    </Dialog>
  )
}

function ImportCodeDialog({ gameId, open, onClose, onDone }: { gameId: string; open: boolean; onClose: () => void; onDone: () => void }) {
  const [code, setCode] = useState('')
  const [preview, setPreview] = useState<{ name: string; mods: Array<{ name: string; version?: string; enabled: boolean }>; preview?: SharePreview } | null>(null)
  const [err, setErr] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  useEffect(() => { if (open) { setCode(''); setPreview(null); setErr(null) } }, [open])
  const check = async () => {
    setErr(null); setPreview(null)
    const r = await profilesApi.previewCode(gameId, code.trim())
    if (r.success) setPreview(r); else setErr(r.message || "That code didn't read.")
  }
  const use = async () => {
    setBusy(true)
    const r = await profilesApi.importCode(gameId, code.trim())
    setBusy(false)
    if (!r.success) { setErr(r.message || "The profile wasn't added."); return }
    toast({ tone: 'success', title: `"${preview?.name}" added`, body: r.notes?.join(' ') || 'Pick it in the list to play with it.' })
    onDone()
  }
  return (
    <Dialog open={open} onClose={onClose} title="Use a profile code" icon={<Link2 size={18} />} size="md"
      footer={<><Button variant="ghost" onClick={onClose}>Cancel</Button>{preview
        ? <Button variant="primary" loading={busy} onClick={use}>Add this profile</Button>
        : <Button variant="primary" disabled={!code.trim()} onClick={check}>Check the code</Button>}</>}>
      <label className="block text-sm font-medium text-hub-text mb-1" htmlFor="profile-code">Code</label>
      <textarea id="profile-code" className="w-full h-24 p-3 rounded-lg bg-hub-base border border-hub-border text-xs font-mono text-hub-text resize-none focus:outline-none focus:border-hub-accent"
        value={code} onChange={e => { setCode(e.target.value); setPreview(null) }} placeholder={`${BRAND.shareCodePrefix}....`} />
      {preview && (
        <div className="mt-3 rounded-lg border border-hub-border p-3">
          <p className="text-sm text-hub-text font-medium">{preview.name}: {modsText(preview.mods.length)}</p>
          {preview.preview
            ? <div className="mt-2"><SharePreviewList preview={preview.preview} /></div>
            : <ul className="mt-1 max-h-40 overflow-y-auto text-xs text-hub-subtext space-y-0.5">
                {preview.mods.map((m, i) => <li key={i}>{m.name}{m.version ? ` ${m.version}` : ''}{m.enabled ? '' : ' (off)'}</li>)}
              </ul>}
          <p className="text-xs text-hub-muted mt-2">Only use codes from people you know. Mods come from their official pages, never from the code itself.</p>
          <p className="text-xs text-hub-subtext mt-2">It becomes a new profile. Nothing you have changes.</p>
        </div>
      )}
      {err && <div className="mt-3"><ErrorPanel compact title="That code didn't work" body={err} /></div>}
    </Dialog>
  )
}
