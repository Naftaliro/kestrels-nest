// Valheim's Mods tab: mod profiles for playing (any number), and each server's own mod set.
// Mods come from Thunderstore with what they need, at exact versions; the mod loader (BepInEx)
// is set up for you. Plain words up front, the technical names under Details.

import { useEffect, useState, useCallback } from 'react'
import { Package, Plus, Search, Download, Trash2, RefreshCw, Wrench, Upload, Link2, FolderOpen, ArrowUpCircle, Server, Gamepad2, AlertTriangle, Square, CheckCircle2 } from 'lucide-react'
import type { GameTabProps } from '../../../shared/games/ui'
import { Badge, Button, Card, CardHeader, Details, Dialog, EmptyState, ErrorPanel, Switch, toast } from '../../../core/ui/ds'
import ConfirmDialog from '../../../core/ui/components/ConfirmDialog'
import { call, copyText, FIELD, HELP, LABEL } from './api'
import { useVh, stateOf } from './store'
import ProfileSwitcher from '../../../core/ui/mods/ProfileSwitcher'
import { sideLabel } from './logic'
import type { PackageSummary, ProfileView, SetFile, SetRef } from './types'

interface SetsInfo { profiles: ProfileView[]; active: string | null; servers: Array<{ id: string; name: string; modded: boolean; mods: number }> }
interface SetDetail { set: SetFile; loader: { inSet: boolean; inGame: boolean | null; version?: string }; dir: string; issues: Array<{ kind: string; mod?: string; dependency?: string }>; gameDir: string | null }

export const refKey = (r: SetRef) => `${r.kind}:${r.id}`

export default function ModsTab({ nav }: GameTabProps) {
  const [sets, setSets] = useState<SetsInfo | null>(null)
  const [ref, setRef] = useState<SetRef | null>(null)
  const [naming, setNaming] = useState(false)
  const [importing, setImporting] = useState(false)
  const load = useCallback(async () => {
    const r = await call<SetsInfo>('mods:sets')
    if (!r.success) return
    setSets(r)
    setRef(cur => cur && (cur.kind === 'client' ? r.profiles.some(p => p.id === cur.id) : r.servers.some(s => s.id === cur.id))
      ? cur : r.profiles[0] ? { kind: 'client', id: r.active || r.profiles[0].id } : r.servers[0] ? { kind: 'server', id: r.servers[0].id } : null)
  }, [])
  useEffect(() => { void load() }, [load])

  if (!sets) return <div className="p-6 text-hub-subtext">Loading...</div>
  const empty = !sets.profiles.length && !sets.servers.length
  return (
    <div className="h-full overflow-y-auto">
      <div className="px-6 py-6 max-w-5xl space-y-4">
        {empty ? (
          <EmptyState icon={<Package size={28} />} title="No mods yet"
            body="A mod profile is a set of mods you play with. Make one and add mods from Thunderstore; everything they need comes along, and your normal game stays untouched."
            action={{ label: 'Make a mod profile', onClick: () => setNaming(true), icon: <Plus size={16} />, spotlight: 'new-profile' }}
            secondary={{ label: "Use a friend's code", onClick: () => nav.openJoin?.(), icon: <Link2 size={16} /> }} />
        ) : (<>
          {sets.profiles.length > 0 && <ProfileSwitcher gameId="valheim" gameName="Valheim" onChange={load} onEdit={id => setRef({ kind: 'client', id })}
            subtitle="Which profile Play uses. Below, pick a profile or a server to change its mods." />}
          <div className="flex items-center gap-2 flex-wrap" role="tablist" aria-label="Mod sets">
            {sets.profiles.map(p => (
              <SetButton key={p.id} active={ref?.kind === 'client' && ref.id === p.id} onClick={() => setRef({ kind: 'client', id: p.id })}
                icon={<Gamepad2 size={14} />} label={p.name} badge={sets.active === p.id ? 'Plays' : undefined} />
            ))}
            {sets.servers.map(s => (
              <SetButton key={s.id} active={ref?.kind === 'server' && ref.id === s.id} onClick={() => setRef({ kind: 'server', id: s.id })}
                icon={<Server size={14} />} label={s.name} />
            ))}
            <Button variant="ghost" icon={<Plus size={16} />} onClick={() => setNaming(true)} spotlight="new-profile">New profile</Button>
            <Button variant="ghost" icon={<Download size={16} />} onClick={() => setImporting(true)}>Import from r2modman</Button>
          </div>
        </>)}
        {ref && <SetPage key={refKey(ref)} ref_={ref} sets={sets} reload={load} />}
      </div>
      <NewProfileDialog open={naming} onClose={() => setNaming(false)} onMade={async id => { setNaming(false); await load(); setRef({ kind: 'client', id }) }} />
      <R2ImportDialog open={importing} onClose={() => setImporting(false)} onMade={async id => { setImporting(false); await load(); setRef({ kind: 'client', id }) }} />
    </div>
  )
}

function SetButton({ active, onClick, icon, label, badge }: { active: boolean; onClick: () => void; icon: React.ReactNode; label: string; badge?: string }) {
  return (
    <button role="tab" aria-selected={active} onClick={onClick}
      className={`h-10 px-4 rounded-lg border text-sm flex items-center gap-2 ${active ? 'border-hub-accent bg-hub-accent/10 text-hub-text' : 'border-hub-border text-hub-subtext hover:text-hub-text'}`}>
      {icon}{label}{badge && <Badge tone="success">{badge}</Badge>}
    </button>
  )
}

function SetPage({ ref_: ref, sets, reload }: { ref_: SetRef; sets: SetsInfo; reload: () => void }) {
  const [d, setD] = useState<SetDetail | null>(null)
  const [busy, setBusy] = useState<string | null>(null)
  // where the problem shows: next to what was pressed (Find mods is far down the page)
  const [err, setErr] = useState<{ text: string; at: 'top' | 'browse' } | null>(null)
  const [updates, setUpdates] = useState<Array<{ fullName: string; from: string; to: string }>>([])
  const [confirmExport, setConfirmExport] = useState(false)
  const [removing, setRemoving] = useState(false)
  const { modProgress, refresh: refreshServers, servers: vhServers, states } = useVh()
  const load = useCallback(async () => {
    const r = await call<SetDetail>('mods:set', ref)
    if (r.success) setD(r)
    const u = await call<{ updates: typeof updates }>('mods:updates', ref)
    if (u.success) setUpdates(u.updates)
  }, [ref.kind, ref.id])
  useEffect(() => { void load() }, [load])

  const run = async (label: string, fn: () => Promise<{ success: boolean; message?: string }>, done?: string, at: 'top' | 'browse' = 'top') => {
    setBusy(label); setErr(null)
    const r = await fn()
    setBusy(null)
    useVh.getState().setModProgress(null)
    if (!r.success) setErr({ text: r.message || 'Something went wrong.', at })
    else if (done) toast({ tone: 'success', title: done })
    await load(); reload(); refreshServers()
  }

  const profile = ref.kind === 'client' ? sets.profiles.find(p => p.id === ref.id) : null
  const server = ref.kind === 'server' ? sets.servers.find(s => s.id === ref.id) : null
  // a running server's mods are in use: they change once it's stopped (the main side refuses)
  const live = server ? vhServers.find(x => x.id === server.id) : undefined
  const serverOn = !!live && ['starting', 'running', 'stopping'].includes(stateOf(live, states))
  const locked = serverOn ? `Stop ${server?.name} to change its mods.` : null
  if (!d) return null
  const loaderOk = d.loader.inSet && d.loader.inGame !== false
  const title = profile ? profile.name : `${server?.name}: server mods`

  return (
    <div className="space-y-4">
      <Card>
        <CardHeader level={2} icon={profile ? <Gamepad2 size={20} /> : <Server size={20} />} title={title}
          subtitle={profile ? `${d.set.mods.length} mod${d.set.mods.length === 1 ? '' : 's'}. Play starts Valheim with ${sets.active === ref.id ? 'this profile' : 'the profile you pick there'}.` : 'Mods the server runs. Players need the ones marked Everyone; a share code gives them those.'} />
        {server && (
          <Switch className="mb-2" checked={server.modded} disabled={serverOn} onChange={on => run('modded', () => call('mods:serverModded', ref.id, on))}
            label="Run this server with mods" description={server.modded ? 'On: it loads the mods below when it starts.' : 'Off: it starts as the game comes, without mods.'} />
        )}
        {locked && (
          <div className="mb-3 rounded-lg border border-hub-warn/40 p-3 flex items-center gap-3 flex-wrap">
            <p className="text-sm text-hub-text flex-1 min-w-[220px] flex items-center gap-2"><AlertTriangle size={16} className="text-hub-warn flex-shrink-0" aria-hidden />{server?.name} is running, so its mods are in use. Stop it to add, remove or turn mods on and off.</p>
            <Button variant="danger" icon={<Square size={16} />} loading={busy === 'stop'} onClick={() => run('stop', () => call('servers:stop', ref.id))}>Stop the server</Button>
          </div>
        )}
        <div className="flex gap-2 flex-wrap">
          {profile && (sets.active === ref.id
            ? <Button onClick={() => run('active', () => call('mods:setActive', null), 'Play now starts the normal game')}>Play without mods</Button>
            : <Button variant="primary" onClick={() => run('active', () => call('mods:setActive', ref.id), `Play now uses "${profile.name}"`)}>Play with this profile</Button>)}
          {updates.length > 0 && <Button icon={<ArrowUpCircle size={16} />} loading={busy === 'update'} disabled={!!locked} onClick={() => run('update', () => call('mods:update', ref), 'Mods updated')}>Update {updates.length} mod{updates.length === 1 ? '' : 's'}</Button>}
          <Button variant="ghost" icon={<FolderOpen size={16} />} onClick={() => call('mods:openFolder', ref)}>Open folder</Button>
          {profile && <Button variant="ghost" icon={<Trash2 size={16} />} onClick={() => setRemoving(true)}>Delete profile</Button>}
        </div>
        {busy && modProgress && <p className="text-sm text-hub-subtext mt-3" aria-live="polite">{modProgress}</p>}
        {err?.at === 'top' && <div className="mt-3"><ErrorPanel compact title="That didn't work" body={err.text} /></div>}
      </Card>

      <Card tone={loaderOk ? 'neutral' : 'warn'}>
        <CardHeader icon={<Wrench size={18} />} title="Mod loader" subtitle={loaderOk ? `Set up${d.loader.version ? ` (version ${d.loader.version})` : ''}.` : d.loader.inSet ? "Its starter files are missing from the game's folder." : 'Not set up yet. Adding a mod sets it up, or do it now.'} />
        {d.gameDir === null && ref.kind === 'client' && <p className="text-sm text-hub-warn mb-2">Valheim wasn't found on this PC, so mods can be collected here but not played yet. Pick the game's folder on the Play tab.</p>}
        <div className="flex gap-2">
          <Button icon={<Wrench size={16} />} loading={busy === 'loader'} disabled={d.gameDir === null || !!locked} onClick={() => run('loader', () => call('mods:loader', ref), 'Mod loader ready')}>{d.loader.inSet ? 'Repair mod loader' : 'Install mod loader'}</Button>
        </div>
        <Details label="Details">
          <p className="text-sm text-hub-subtext">The mod loader is BepInEx (BepInExPack_Valheim from Thunderstore). It lives in this set's folder; the game{ref.kind === 'server' ? " server's" : "'s"} folder only gets its two small starter files (winhttp.dll and doorstop_config.ini on Windows, doorstop_libs on Linux), which do nothing unless this app starts the game with mods.</p>
          <p className="text-xs text-hub-subtext break-all mt-2">{d.dir}</p>
        </Details>
      </Card>

      <Card>
        <CardHeader icon={<Package size={18} />} title="Mods" subtitle={d.set.mods.length ? 'Turned-off mods stay installed but don\'t load.' : 'None yet: find some below.'} />
        {d.issues.length > 0 && (
          <div className="mb-3 rounded-lg border border-hub-warn/40 p-3 text-sm text-hub-text space-y-1">
            {d.issues.map((i, n) => <p key={n} className="flex gap-2"><AlertTriangle size={16} className="text-hub-warn flex-shrink-0" aria-hidden />{issueText(i)}</p>)}
          </div>
        )}
        <ul className="divide-y divide-hub-border">
          {d.set.mods.map(m => {
            const up = updates.find(u => u.fullName === m.fullName)
            const side = sideLabel(m.side)
            return (
              <li key={m.fullName} className="py-2 flex items-center gap-3 flex-wrap">
                <label className="flex items-center gap-2 flex-1 min-w-[200px] cursor-pointer">
                  <input type="checkbox" className="w-4 h-4 accent-[#cba6f7]" checked={m.enabled} disabled={!!locked} aria-label={`${m.enabled ? 'Turn off' : 'Turn on'} ${modName(m.fullName)}`}
                    onChange={e => run(`t:${m.fullName}`, () => call('mods:toggle', ref, m.fullName, e.target.checked))} />
                  <span className={`text-sm ${m.enabled ? 'text-hub-text' : 'text-hub-muted line-through'}`}>{modName(m.fullName)}</span>
                  <span className="text-xs text-hub-subtext">{m.version}{!m.root ? ' · needed by another mod' : ''}</span>
                </label>
                <span title={side.help}><Badge tone={m.side === 'server' ? 'info' : m.side === 'unknown' || !m.side ? 'neutral' : 'accent'}>{side.label}</Badge></span>
                {up && <Badge tone="warn">{up.to} available</Badge>}
                <Button size="sm" variant="ghost" icon={<Trash2 size={14} />} loading={busy === `r:${m.fullName}`} disabled={!!locked} aria-label={`Remove ${modName(m.fullName)}`}
                  onClick={() => run(`r:${m.fullName}`, () => call('mods:remove', ref, m.fullName), `${modName(m.fullName)} removed`)}>Remove</Button>
              </li>
            )
          })}
        </ul>
      </Card>

      <Browse onInstall={(n, v) => run(`i:${n}`, () => call('mods:install', ref, n, v), `${modName(n)} added`, 'browse')} busy={busy?.startsWith('i:') ? busy.slice(2) : null}
        have={d.set.mods.map(m => m.fullName)} locked={locked} problem={err?.at === 'browse' ? err.text : null} />

      {profile && (
        <Card>
          <CardHeader icon={<Upload size={18} />} title="Share with r2modman users" subtitle="Friends who use r2modman or Thunderstore Mod Manager can import a profile code." />
          <Button icon={<Upload size={16} />} loading={busy === 'export'} onClick={() => setConfirmExport(true)}>Upload to Thunderstore and get a code</Button>
          <p className={HELP}>This uploads the mod list and its settings files to Thunderstore (they keep it for a while). Friends using this app should get a share code instead (Share button at the top).</p>
        </Card>
      )}
      <ConfirmDialog isOpen={confirmExport} title="Upload this profile to Thunderstore?"
        message="The mod list and the mods' settings files are uploaded to thunderstore.io, and anyone with the code can download them. Nothing else from your computer is sent."
        confirmLabel="Upload" onCancel={() => setConfirmExport(false)}
        onConfirm={async () => {
          setConfirmExport(false); setBusy('export')
          const r = await call<{ code: string }>('mods:r2Export', ref, true)
          setBusy(null)
          if (r.success) { await copyText(r.code); toast({ tone: 'success', title: `Profile code ${r.code} copied`, body: 'Friends paste it in r2modman: Profiles > Import > From code.' }) } else setErr({ text: r.message || 'The upload failed.', at: 'top' })
        }} />
      <ConfirmDialog isOpen={removing} title={`Delete "${profile?.name}"?`} message="Its mods and their settings go. Your game and other profiles stay as they are." confirmLabel="Delete profile" danger
        onCancel={() => setRemoving(false)} onConfirm={async () => { setRemoving(false); await call('mods:deleteProfile', ref.id); reload() }} />
    </div>
  )
}

const modName = (fullName: string) => fullName.split('-').slice(1).join('-').replace(/_/g, ' ')

function issueText(i: { kind: string; mod?: string; dependency?: string; installed?: string; required?: string }): string {
  switch (i.kind) {
    case 'missingDependency': return `${modName(i.mod || '')} needs ${i.dependency}, which isn't here. Add it, or re-add ${modName(i.mod || '')}.`
    case 'disabledDependency': return `${modName(i.mod || '')} needs ${modName(i.dependency || '')}, which is turned off.`
    case 'outdatedDependency': return `${modName(i.mod || '')} needs a newer ${modName(i.dependency || '')}.`
    case 'duplicate': return 'A mod is in here twice.'
    default: return i.kind
  }
}

function Browse({ onInstall, busy, have, locked, problem }: { onInstall: (fullName: string, version?: string) => void; busy: string | null; have: string[]; locked: string | null; problem: string | null }) {
  const inSet = new Set(have.map(n => n.toLowerCase()))
  const [text, setText] = useState('')
  const [results, setResults] = useState<{ total: number; items: PackageSummary[] } | null>(null)
  const [page, setPage] = useState(0)
  const [loading, setLoading] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  const search = async (p = 0) => {
    setLoading(true); setErr(null)
    const r = await call<{ total: number; items: PackageSummary[] }>('mods:search', { text, page: p })
    setLoading(false)
    if (r.success) { setResults(r); setPage(p) } else setErr(r.message || "Thunderstore didn't answer.")
  }
  return (
    <Card>
      <CardHeader icon={<Search size={18} />} title="Find mods" subtitle="From Thunderstore, where Valheim mods live. The first search loads the mod list (a few seconds)." />
      <form className="flex gap-2" onSubmit={e => { e.preventDefault(); void search(0) }}>
        <input className={FIELD} placeholder="Search mods (or leave empty for the most popular)" value={text} onChange={e => setText(e.target.value)} aria-label="Search mods" />
        <Button type="submit" variant="primary" icon={<Search size={16} />} loading={loading}>Search</Button>
      </form>
      {err && <div className="mt-3"><ErrorPanel compact title="The mod list didn't load" body={err} onRetry={() => search(page)} /></div>}
      {problem && <div className="mt-3"><ErrorPanel compact title="That mod wasn't added" body={problem} /></div>}
      {locked && results && <p className="text-sm text-hub-warn mt-3">{locked}</p>}
      {results && (
        <>
          <p className="text-sm text-hub-subtext mt-3">{results.total} mod{results.total === 1 ? '' : 's'}</p>
          <ul className="divide-y divide-hub-border mt-1">
            {results.items.map(p => {
              const side = sideLabel(p.side.side)
              return (
                <li key={p.fullName} className="py-3 flex items-start gap-3">
                  <div className="flex-1 min-w-0">
                    <p className="text-sm text-hub-text font-medium">{p.name.replace(/_/g, ' ')} <span className="text-hub-subtext font-normal">by {p.owner}</span></p>
                    <p className="text-sm text-hub-subtext line-clamp-2">{p.description}</p>
                    <p className="text-xs text-hub-subtext mt-1">{p.latest} · {p.downloads.toLocaleString()} downloads · <span title={p.side.reason}>Needed by: {side.label}</span>{p.deprecated ? ' · No longer maintained' : ''}</p>
                  </div>
                  {inSet.has(p.fullName.toLowerCase())
                    ? <Badge tone="success" icon={<CheckCircle2 size={12} />}>Added</Badge>
                    : <Button size="sm" icon={<Plus size={14} />} loading={busy === p.fullName} disabled={!!locked || (!!busy && busy !== p.fullName)} onClick={() => onInstall(p.fullName)}>Add</Button>}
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

function NewProfileDialog({ open, onClose, onMade }: { open: boolean; onClose: () => void; onMade: (id: string) => void }) {
  const [name, setName] = useState('My mods')
  const make = async () => {
    const r = await call<{ id: string }>('mods:createProfile', name)
    if (r.success) onMade(r.id); else toast({ tone: 'danger', title: "The profile wasn't made", body: r.message })
  }
  return (
    <Dialog open={open} onClose={onClose} title="New mod profile" icon={<Package size={18} />} size="sm"
      footer={<><Button variant="ghost" onClick={onClose}>Cancel</Button><Button variant="primary" onClick={make}>Make profile</Button></>}>
      <form onSubmit={e => { e.preventDefault(); void make() }}>
        <label className={LABEL} htmlFor="vh-pname">Name</label>
        <input id="vh-pname" className={FIELD} value={name} onChange={e => setName(e.target.value)} maxLength={80} />
        <p className={HELP}>For example the server you play on, or "Building".</p>
      </form>
    </Dialog>
  )
}

function R2ImportDialog({ open, onClose, onMade }: { open: boolean; onClose: () => void; onMade: (id: string) => void }) {
  const [code, setCode] = useState('')
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  const { modProgress } = useVh()
  const go = async () => {
    setBusy(true); setErr(null)
    const r = await call<{ id: string }>('mods:r2Import', code)
    setBusy(false)
    if (r.success) { toast({ tone: 'success', title: 'Profile imported' }); onMade(r.id) } else setErr(r.message || 'The import failed.')
  }
  return (
    <Dialog open={open} onClose={onClose} title="Import an r2modman profile" icon={<RefreshCw size={18} />} size="md"
      footer={<><Button variant="ghost" onClick={onClose}>Cancel</Button><Button variant="primary" loading={busy} onClick={go}>Import</Button></>}>
      <label className={LABEL} htmlFor="vh-r2">Profile code</label>
      <input id="vh-r2" className={FIELD} value={code} onChange={e => setCode(e.target.value)} placeholder="0192f3a4-..." />
      <p className={HELP}>The code a friend got from r2modman (Settings &gt; Export profile as code). Its mods install at the same versions in a new profile, with its settings.</p>
      {busy && modProgress && <p className="text-sm text-hub-subtext mt-2" aria-live="polite">{modProgress}</p>}
      {err && <div className="mt-3"><ErrorPanel compact title="That didn't import" body={err} /></div>}
    </Dialog>
  )
}
