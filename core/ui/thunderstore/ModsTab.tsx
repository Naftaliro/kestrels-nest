// The Mods tab of a Thunderstore client game (Lethal Company, R.E.P.O.): mod profiles (the
// core's switcher on top), each profile's mods with what they need, updates, the mod loader,
// a search over the community's Thunderstore mods, and r2modman codes both ways.
// Plain words up front, the technical names under Details.

import { useEffect, useState, useCallback } from 'react'
import { Package, Plus, Search, Download, Trash2, RefreshCw, Wrench, Upload, Link2, FolderOpen, ArrowUpCircle, Gamepad2, AlertTriangle, Share2 } from 'lucide-react'
import type { GameTabProps } from '../../../shared/games/ui'
import { THUNDERSTORE_ICON_SOURCE } from '../../../shared/thunderstore/images'
import { Badge, Button, Card, CardHeader, Details, Dialog, EmptyState, ErrorPanel, toast } from '../ds'
import ConfirmDialog from '../components/ConfirmDialog'
import ProfileSwitcher from '../mods/ProfileSwitcher'
import { call, copyText, useModProgress, FIELD, HELP, LABEL, type PackageSummary, type ProfileView, type SetFile } from './api'
import { lobbySide, modName, issueText } from './logic'

interface SetsInfo { profiles: ProfileView[]; active: string | null }
interface SetDetail { set: SetFile; loader: { inSet: boolean; inGame: boolean | null; version?: string }; dir: string; issues: Array<{ kind: string; mod?: string; dependency?: string }>; gameDir: string | null }

export default function ThunderstoreModsTab({ game, nav }: GameTabProps) {
  const gid = game.id
  const [sets, setSets] = useState<SetsInfo | null>(null)
  const [sel, setSel] = useState<string | null>(null)
  const [naming, setNaming] = useState(false)
  const [importing, setImporting] = useState(false)
  // the switcher keeps its own list: a change made below (mods added, turned off) reloads it
  const [switcherRev, setSwitcherRev] = useState(0)
  const load = useCallback(async () => {
    const r = await call<SetsInfo>(gid, 'mods:sets')
    if (!r.success) return
    setSets(r)
    setSel(cur => (cur && r.profiles.some(p => p.id === cur) ? cur : r.active || r.profiles[0]?.id || null))
  }, [gid])
  useEffect(() => { void load() }, [load])

  if (!sets) return <div className="p-6 text-hub-subtext">Loading...</div>
  return (
    <div className="h-full overflow-y-auto">
      <div className="px-6 py-6 max-w-5xl mx-auto space-y-4">
        {!sets.profiles.length ? (
          <EmptyState icon={<Package size={28} />} title="No mods yet"
            body={`A mod profile is a set of mods you play with. Make one and add mods from Thunderstore; everything they need comes along, and your normal ${game.name} stays untouched. Everyone in a lobby needs the same mods: a friend's code gives you theirs.`}
            action={{ label: 'Make a mod profile', onClick: () => setNaming(true), icon: <Plus size={16} />, spotlight: 'new-profile' }}
            secondary={{ label: "Use a friend's code", onClick: () => nav.openJoin?.(), icon: <Link2 size={16} /> }} />
        ) : (<>
          <ProfileSwitcher key={switcherRev} gameId={gid} gameName={game.name} onChange={load} onEdit={id => setSel(id)}
            subtitle="Which profile Play uses. Below, pick a profile to change its mods." />
          <div className="flex items-center gap-2 flex-wrap" role="tablist" aria-label="Mod profiles">
            {sets.profiles.map(p => (
              <button key={p.id} role="tab" aria-selected={sel === p.id} onClick={() => setSel(p.id)}
                className={`h-10 px-4 rounded-lg border text-sm flex items-center gap-2 ${sel === p.id ? 'border-hub-accent bg-hub-accent/10 text-hub-text' : 'border-hub-border text-hub-subtext hover:text-hub-text'}`}>
                <Gamepad2 size={14} />{p.name}{sets.active === p.id && <Badge tone="success">Plays</Badge>}
              </button>
            ))}
            <Button variant="ghost" icon={<Plus size={16} />} onClick={() => setNaming(true)} spotlight="new-profile">New profile</Button>
            <Button variant="ghost" icon={<Download size={16} />} onClick={() => setImporting(true)}>Import from r2modman</Button>
          </div>
        </>)}
        {sel && sets.profiles.some(p => p.id === sel) && <ProfilePage key={sel} gid={gid} gameName={game.name} id={sel} sets={sets} reload={() => { void load(); setSwitcherRev(n => n + 1) }} />}
      </div>
      <NewProfileDialog gid={gid} open={naming} onClose={() => setNaming(false)} onMade={async id => { setNaming(false); await load(); setSel(id) }} />
      <R2ImportDialog gid={gid} open={importing} onClose={() => setImporting(false)} onMade={async id => { setImporting(false); await load(); setSel(id) }} />
    </div>
  )
}

function ProfilePage({ gid, gameName, id, sets, reload }: { gid: string; gameName: string; id: string; sets: SetsInfo; reload: () => void }) {
  const ref = { kind: 'client', id }
  const [d, setD] = useState<SetDetail | null>(null)
  const [busy, setBusy] = useState<string | null>(null)
  const [err, setErr] = useState<string | null>(null)
  const [updates, setUpdates] = useState<Array<{ fullName: string; from: string; to: string }>>([])
  const [confirmExport, setConfirmExport] = useState(false)
  const [removing, setRemoving] = useState(false)
  const progress = useModProgress(s => s.byGame[gid] ?? null)
  const load = useCallback(async () => {
    const r = await call<SetDetail>(gid, 'mods:set', ref)
    if (r.success) setD(r)
    const u = await call<{ updates: typeof updates }>(gid, 'mods:updates', ref)
    if (u.success) setUpdates(u.updates)
  }, [gid, id])
  useEffect(() => { void load() }, [load])

  const run = async (label: string, fn: () => Promise<{ success: boolean; message?: string }>, done?: string) => {
    setBusy(label); setErr(null)
    const r = await fn()
    setBusy(null)
    useModProgress.getState().set(gid, null)
    if (!r.success) setErr(r.message || 'Something went wrong.')
    else if (done) toast({ tone: 'success', title: done })
    await load(); reload()
  }

  const profile = sets.profiles.find(p => p.id === id)
  if (!d || !profile) return null
  const loaderOk = d.loader.inSet && d.loader.inGame !== false
  const plays = sets.active === id

  return (
    <div className="space-y-4">
      <Card>
        <CardHeader level={2} icon={<Gamepad2 size={20} />} title={profile.name}
          subtitle={`${d.set.mods.length} mod${d.set.mods.length === 1 ? '' : 's'}. ${plays ? `Play starts ${gameName} with this profile.` : 'Play uses another profile now.'}`} />
        <div className="flex gap-2 flex-wrap">
          {plays
            ? <Button onClick={() => run('active', () => call(gid, 'mods:setActive', null), 'Play now starts the normal game')}>Play without mods</Button>
            : <Button variant="primary" onClick={() => run('active', () => call(gid, 'mods:setActive', id), `Play now uses "${profile.name}"`)}>Play with this profile</Button>}
          {updates.length > 0 && <Button icon={<ArrowUpCircle size={16} />} loading={busy === 'update'} onClick={() => run('update', () => call(gid, 'mods:update', ref), 'Mods updated')}>Update {updates.length} mod{updates.length === 1 ? '' : 's'}</Button>}
          <Button variant="ghost" icon={<FolderOpen size={16} />} onClick={() => call(gid, 'mods:openFolder', ref)}>Open folder</Button>
          <Button variant="ghost" icon={<Trash2 size={16} />} onClick={() => setRemoving(true)}>Delete profile</Button>
        </div>
        {updates.length > 0 && <p className={HELP}>Updating changes your mods' versions: friends in your lobby need the same ones. Send them a new code after updating.</p>}
        {busy && progress && <p className="text-sm text-hub-subtext mt-3" aria-live="polite">{progress}</p>}
        {err && <div className="mt-3"><ErrorPanel compact title="That didn't work" body={err} /></div>}
      </Card>

      <Card tone={loaderOk ? 'neutral' : 'warn'}>
        <CardHeader icon={<Wrench size={18} />} title="Mod loader" subtitle={loaderOk ? `Set up${d.loader.version ? ` (version ${d.loader.version})` : ''}.` : d.loader.inSet ? "Its starter files are missing from the game's folder." : 'Not set up yet. Adding a mod sets it up, or do it now.'} />
        {d.gameDir === null && <p className="text-sm text-hub-warn mb-2">{gameName} wasn't found on this PC, so mods can be collected here but not played yet. Pick the game's folder on the Play tab.</p>}
        <Button icon={<Wrench size={16} />} loading={busy === 'loader'} disabled={d.gameDir === null} onClick={() => run('loader', () => call(gid, 'mods:loader', ref), 'Mod loader ready')}>{d.loader.inSet ? 'Repair mod loader' : 'Install mod loader'}</Button>
        <Details label="Details">
          <p className="text-sm text-hub-subtext">The mod loader is BepInEx (BepInExPack from Thunderstore). It lives in this profile's folder; the game's folder only gets its two small starter files (winhttp.dll and doorstop_config.ini), which do nothing unless this app starts the game with mods.</p>
          <p className="text-xs text-hub-subtext break-all mt-2">{d.dir}</p>
        </Details>
      </Card>

      <Card>
        <CardHeader icon={<Package size={18} />} title="Mods" subtitle={d.set.mods.length ? "Turned-off mods stay installed but don't load." : 'None yet: find some below.'} />
        {d.issues.length > 0 && (
          <div className="mb-3 rounded-lg border border-hub-warn/40 p-3 text-sm text-hub-text space-y-1">
            {d.issues.map((i, n) => <p key={n} className="flex gap-2"><AlertTriangle size={16} className="text-hub-warn flex-shrink-0" aria-hidden />{issueText(i)}</p>)}
          </div>
        )}
        <ul className="divide-y divide-hub-border">
          {d.set.mods.map(m => {
            const up = updates.find(u => u.fullName === m.fullName)
            const side = lobbySide(m.side)
            return (
              <li key={m.fullName} className="py-2 flex items-center gap-3 flex-wrap">
                <label className="flex items-center gap-2 flex-1 min-w-[200px] cursor-pointer">
                  <input type="checkbox" className="w-4 h-4 accent-[#cba6f7]" checked={m.enabled} aria-label={`${m.enabled ? 'Turn off' : 'Turn on'} ${modName(m.fullName)}`}
                    onChange={e => run(`t:${m.fullName}`, () => call(gid, 'mods:toggle', ref, m.fullName, e.target.checked))} />
                  <span className={`text-sm ${m.enabled ? 'text-hub-text' : 'text-hub-muted line-through'}`}>{modName(m.fullName)}</span>
                  <span className="text-xs text-hub-subtext">{m.version}{!m.root ? ' · needed by another mod' : ''}</span>
                </label>
                <span title={side.help}><Badge tone={side.tone}>{side.label}</Badge></span>
                {up && <Badge tone="warn">{up.to} available</Badge>}
                <Button size="sm" variant="ghost" icon={<Trash2 size={14} />} loading={busy === `r:${m.fullName}`} aria-label={`Remove ${modName(m.fullName)}`}
                  onClick={() => run(`r:${m.fullName}`, () => call(gid, 'mods:remove', ref, m.fullName), `${modName(m.fullName)} removed`)}>Remove</Button>
              </li>
            )
          })}
        </ul>
      </Card>

      <Browse gid={gid} have={new Set(d.set.mods.map(m => m.fullName))} onInstall={(n, v) => run(`i:${n}`, () => call(gid, 'mods:install', ref, n, v), `${modName(n)} added`)} busy={busy?.startsWith('i:') ? busy.slice(2) : null} />

      <Card>
        <CardHeader icon={<Upload size={18} />} title="Friends who use r2modman" subtitle="Friends on r2modman or Thunderstore Mod Manager can import a profile code." />
        <Button icon={<Upload size={16} />} loading={busy === 'export'} onClick={() => setConfirmExport(true)}>Upload to Thunderstore and get a code</Button>
        <p className={HELP}>This uploads the mod list and its settings files to Thunderstore (they keep it for a while). Friends using this app should get a share code instead (<Share2 size={12} className="inline" aria-hidden /> Share, at the top).</p>
      </Card>
      <ConfirmDialog isOpen={confirmExport} title="Upload this profile to Thunderstore?"
        message="The mod list and the mods' settings files are uploaded to thunderstore.io, and anyone with the code can download them. Nothing else from your computer is sent."
        confirmLabel="Upload" onCancel={() => setConfirmExport(false)}
        onConfirm={async () => {
          setConfirmExport(false); setBusy('export')
          const r = await call<{ code: string }>(gid, 'mods:r2Export', ref, true)
          setBusy(null)
          if (r.success) { await copyText(r.code); toast({ tone: 'success', title: `Profile code ${r.code} copied`, body: 'Friends paste it in r2modman: Profiles > Import > From code.' }) } else setErr(r.message || 'The upload failed.')
        }} />
      <ConfirmDialog isOpen={removing} title={`Delete "${profile.name}"?`} message="Its mods and their settings go. Your game and other profiles stay as they are." confirmLabel="Delete profile" danger
        onCancel={() => setRemoving(false)} onConfirm={async () => { setRemoving(false); await call(gid, 'mods:deleteProfile', id); reload() }} />
    </div>
  )
}

function Browse({ gid, have, onInstall, busy }: { gid: string; have: Set<string>; onInstall: (fullName: string, version?: string) => void; busy: string | null }) {
  const [text, setText] = useState('')
  const [results, setResults] = useState<{ total: number; items: PackageSummary[] } | null>(null)
  const [page, setPage] = useState(0)
  const [loading, setLoading] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  const search = async (p = 0) => {
    setLoading(true); setErr(null)
    const r = await call<{ total: number; items: PackageSummary[] }>(gid, 'mods:search', { text, page: p })
    setLoading(false)
    if (r.success) { setResults(r); setPage(p) } else setErr(r.message || "Thunderstore didn't answer.")
  }
  return (
    <Card>
      <CardHeader icon={<Search size={18} />} title="Find mods" subtitle="From Thunderstore. The first search loads the mod list (a few seconds; it's kept for next time)." />
      <form className="flex gap-2" onSubmit={e => { e.preventDefault(); void search(0) }}>
        <input className={FIELD} placeholder="Search mods (or leave empty for the most popular)" value={text} onChange={e => setText(e.target.value)} aria-label="Search mods" data-spotlight="mod-search" />
        <Button type="submit" variant="primary" icon={<Search size={16} />} loading={loading}>Search</Button>
      </form>
      {err && <div className="mt-3"><ErrorPanel compact title="The mod list didn't load" body={err} onRetry={() => search(page)} /></div>}
      {results && (
        <>
          <p className="text-sm text-hub-subtext mt-3">{results.total.toLocaleString()} mod{results.total === 1 ? '' : 's'}</p>
          <ul className="divide-y divide-hub-border mt-1">
            {results.items.map(p => {
              const side = lobbySide(p.side.side)
              return (
                <li key={p.fullName} className="py-3 flex items-start gap-3">
                  <img src={`${THUNDERSTORE_ICON_SOURCE}${p.fullName}-${p.latest}.png`} alt="" loading="lazy" className="w-10 h-10 rounded-md bg-hub-base flex-shrink-0"
                    onError={e => { e.currentTarget.style.visibility = 'hidden' }} />
                  <div className="flex-1 min-w-0">
                    <p className="text-sm text-hub-text font-medium">{p.name.replace(/_/g, ' ')} <span className="text-hub-subtext font-normal">by {p.owner}</span></p>
                    <p className="text-sm text-hub-subtext line-clamp-2">{p.description}</p>
                    <p className="text-xs text-hub-subtext mt-1">{p.latest} · {p.downloads.toLocaleString()} downloads · <span title={`${side.help} ${p.side.reason}`}>Needed by: {side.label}</span>{p.deprecated ? ' · No longer maintained' : ''}</p>
                  </div>
                  {have.has(p.fullName)
                    ? <Badge tone="success">Added</Badge>
                    : <Button size="sm" icon={<Plus size={14} />} loading={busy === p.fullName} onClick={() => onInstall(p.fullName)}>Add</Button>}
                </li>
              )
            })}
          </ul>
          <div className="flex gap-2 mt-2">
            <Button size="sm" variant="ghost" disabled={page === 0 || loading} onClick={() => search(page - 1)}>Previous</Button>
            <Button size="sm" variant="ghost" disabled={(page + 1) * 30 >= results.total || loading} onClick={() => search(page + 1)}>Next</Button>
          </div>
        </>
      )}
    </Card>
  )
}

function NewProfileDialog({ gid, open, onClose, onMade }: { gid: string; open: boolean; onClose: () => void; onMade: (id: string) => void }) {
  const [name, setName] = useState('My mods')
  const make = async () => {
    const r = await call<{ id: string }>(gid, 'mods:createProfile', name)
    if (r.success) onMade(r.id); else toast({ tone: 'danger', title: "The profile wasn't made", body: r.message })
  }
  return (
    <Dialog open={open} onClose={onClose} title="New mod profile" icon={<Package size={18} />} size="sm"
      footer={<><Button variant="ghost" onClick={onClose}>Cancel</Button><Button variant="primary" onClick={make}>Make profile</Button></>}>
      <form onSubmit={e => { e.preventDefault(); void make() }}>
        <label className={LABEL} htmlFor="ts-pname">Name</label>
        <input id="ts-pname" className={FIELD} value={name} onChange={e => setName(e.target.value)} maxLength={80} />
        <p className={HELP}>For example who you play with ("Friday crew"), or what's in it ("More players").</p>
      </form>
    </Dialog>
  )
}

function R2ImportDialog({ gid, open, onClose, onMade }: { gid: string; open: boolean; onClose: () => void; onMade: (id: string) => void }) {
  const [code, setCode] = useState('')
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  const progress = useModProgress(s => s.byGame[gid] ?? null)
  const go = async () => {
    setBusy(true); setErr(null)
    const r = await call<{ id: string }>(gid, 'mods:r2Import', code)
    setBusy(false)
    if (r.success) { toast({ tone: 'success', title: 'Profile imported' }); onMade(r.id) } else setErr(r.message || 'The import failed.')
  }
  return (
    <Dialog open={open} onClose={onClose} title="Import an r2modman profile" icon={<RefreshCw size={18} />} size="md"
      footer={<><Button variant="ghost" onClick={onClose}>Cancel</Button><Button variant="primary" loading={busy} onClick={go}>Import</Button></>}>
      <label className={LABEL} htmlFor="ts-r2">Profile code</label>
      <input id="ts-r2" className={FIELD} value={code} onChange={e => setCode(e.target.value)} placeholder="0192f3a4-..." />
      <p className={HELP}>The code a friend got from r2modman (Settings &gt; Export profile as code). Its mods install at the same versions in a new profile, with its settings.</p>
      {busy && progress && <p className="text-sm text-hub-subtext mt-2" aria-live="polite">{progress}</p>}
      {err && <div className="mt-3"><ErrorPanel compact title="That didn't import" body={err} /></div>}
    </Dialog>
  )
}
