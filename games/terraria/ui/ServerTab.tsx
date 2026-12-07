// Terraria's Server tab: your servers (vanilla or modded), installing the server program,
// start, save and stop, the checks before a start (with the XNA fix), the world (a new one or
// another), who's online (a message to everyone, kick, ban), how friends join, files and log.

import { useCallback, useEffect, useState } from 'react'
import { Server, Play, Square, RotateCw, Plus, Download, Users, Shield, FolderOpen, CheckCircle2, Circle, Trash2, Globe, Megaphone, AlertTriangle, Undo2, Wrench, Copy, XCircle, Map as MapIcon, Save } from 'lucide-react'
import type { GameTabProps } from '../../../shared/games/ui'
import { SPOTLIGHT } from '../../../shared/games/ui'
import { Badge, Button, Card, CardHeader, Details, Dialog, EmptyState, ErrorPanel, Segmented, toast, problemsTone, LogBox } from '../../../core/ui/ds'
import ConfirmDialog from '../../../core/ui/components/ConfirmDialog'
import type { NewWorldOptions } from '../shared/worldGen'
import { call, copyText, hub, FIELD, HELP } from './api'
import { useTerraria, stateOf, installServer } from './store'
import { serverStatus, milestones, players, ago, worldLine, createProblems, programLine, VARIANT_LABEL } from './logic'
import type { PreStartProblem, PreStartUndo, ServerView } from './types'
import CreateServerDialog from './CreateServerDialog'
import { ExistingWorldList, NewWorldFields } from './WorldPicker'
import { RouterPortsSection } from '../../../core/ui/components/RouterPorts'

export default function ServerTab(_props: GameTabProps) {
  const { servers, loaded, selected, select, openCreate, states } = useTerraria()
  if (!loaded) return <div className="p-6 text-hub-subtext">Loading...</div>
  if (!servers.length) {
    return (
      <div className="p-6 max-w-5xl">
        <EmptyState icon={<Server size={28} />} title="No Terraria server yet"
          body="Host one for your friends. It takes about a minute to set up. Vanilla or modded with tModLoader: the app downloads the official server (about 60 MB, plus the .NET runtime for tModLoader), makes your world, backs it up and tells you when friends can join."
          action={{ label: 'Create a server', onClick: openCreate, icon: <Plus size={16} />, spotlight: SPOTLIGHT.createServer }} />
        <CreateServerDialog />
      </div>
    )
  }
  const s = servers.find(x => x.id === selected) || servers[0]
  return (
    <div className="h-full overflow-y-auto">
      <div className="px-6 py-6 max-w-5xl space-y-4">
        <div className="flex items-center gap-2 flex-wrap" role="tablist" aria-label="Your servers">
          {servers.map(x => {
            const st = serverStatus(stateOf(x, states), x.live, !!x.newWorld)
            return (
              <button key={x.id} role="tab" aria-selected={x.id === s.id} onClick={() => select(x.id)}
                className={`h-10 px-4 rounded-lg border text-sm flex items-center gap-2 ${x.id === s.id ? 'border-hub-accent bg-hub-accent/10 text-hub-text' : 'border-hub-border text-hub-subtext hover:text-hub-text'}`}>
                <span className={`w-2 h-2 rounded-full ${st.tone === 'success' ? 'bg-hub-success' : st.tone === 'warn' || st.tone === 'info' ? 'bg-hub-warn' : st.tone === 'danger' ? 'bg-hub-danger' : 'bg-hub-muted'}`} aria-hidden />
                {x.name}{x.variant === 'tmodloader' ? <span className="text-xs text-hub-subtext">modded</span> : null}
              </button>
            )
          })}
          <Button variant="ghost" icon={<Plus size={16} />} onClick={openCreate} spotlight={SPOTLIGHT.createServer}>New server</Button>
        </div>
        <ServerPage key={s.id} s={s} />
        <CreateServerDialog />
      </div>
    </div>
  )
}

function ServerPage({ s }: { s: ServerView }) {
  const { states, refresh, installing, installLines } = useTerraria()
  const state = stateOf(s, states)
  const [busy, setBusy] = useState<string | null>(null)
  // a restart goes through "stopping": say what's really happening
  const status = busy === 'restart' && (state === 'stopping' || state === 'stopped')
    ? { ...serverStatus(state, s.live, !!s.newWorld), label: 'Restarting', tone: 'warn' as const, detail: 'Saving the world, then starting it again.', pulse: true }
    : serverStatus(state, s.live, !!s.newWorld)
  const [error, setError] = useState<{ title: string; body: string } | null>(null)
  const [deleting, setDeleting] = useState(false)
  const [checksKey, setChecksKey] = useState(0)
  const on = state === 'running' || state === 'starting' || state === 'stopping'

  const act = async (what: 'start' | 'stop' | 'restart') => {
    setBusy(what); setError(null)
    const r = await call<{ saved?: boolean; killed?: boolean; problems?: PreStartProblem[] }>(`servers:${what}`, s.id)
    setBusy(null)
    if (!r.success) {
      if (r.problems?.length) setChecksKey(k => k + 1)
      setError({ title: what === 'stop' ? "The server didn't stop cleanly" : "The server didn't start", body: r.message || 'Something went wrong.' })
    } else if (what !== 'start') {
      if (r.killed) toast({ tone: 'danger', title: 'The server was closed by force', body: r.message || "It didn't stop in time; the last few minutes of play may be lost. Backups are on the Saves tab." })
      else if (what === 'stop') toast({ tone: 'success', title: 'Saved and stopped' })
    }
    refresh()
  }

  return (
    <div className="space-y-4">
      <Card tone={status.tone === 'neutral' ? 'neutral' : status.tone === 'accent' ? 'accent' : status.tone}>
        <CardHeader level={2} icon={<Server size={20} />} title={s.name}
          subtitle={<>{VARIANT_LABEL[s.variant]}{s.version ? ` ${s.version}` : ''} · Port <b className="text-hub-text">{s.port}</b> · up to {s.players} players{s.portable ? ' · portable build (our fix)' : ''}{s.noIcu ? ' · without ICU (our fix)' : ''}</>}
          actions={<Badge tone={status.tone} dot pulse={status.pulse}>{status.label}</Badge>} />
        <p className="text-sm text-hub-subtext">{status.detail}</p>
        <ol className="flex gap-4 mt-3 flex-wrap" aria-label="Progress">
          {milestones(state, s.live).map(m => (
            <li key={m.label} className={`flex items-center gap-1.5 text-sm ${m.done ? 'text-hub-success' : 'text-hub-muted'}`}>
              {m.done ? <CheckCircle2 size={16} aria-hidden /> : <Circle size={16} aria-hidden />}{m.label}
            </li>
          ))}
        </ol>
        {!s.installed && !on && (
          <div className="mt-4 rounded-lg border border-hub-border p-4 space-y-3">
            <p className="text-sm text-hub-text">{s.variant === 'tmodloader'
              ? "tModLoader's server isn't on this computer yet. The app gets it from tModLoader's official releases (about 60 MB) with the .NET runtime it needs (about 30 MB), checks both, and needs no Steam login."
              : "The Terraria server isn't on this computer yet. The app gets it from terraria.org (about 55 MB). No Steam login needed."}</p>
            <Button variant="primary" icon={<Download size={16} />} loading={installing === s.id} disabled={!!installing && installing !== s.id} onClick={() => installServer(s.id, toast)}>Install the server</Button>
            {installing === s.id && installLines.length > 0 && <p className="text-sm text-hub-subtext" aria-live="polite">{installLines[installLines.length - 1]}</p>}
          </div>
        )}
        {s.installed && (
          <div className="flex gap-2 mt-4 flex-wrap">
            {!on && <Button variant="primary" size="lg" icon={<Play size={18} />} loading={busy === 'start'} onClick={() => act('start')}>Start server</Button>}
            {on && <Button variant="danger" icon={<Square size={16} />} loading={busy === 'stop' || state === 'stopping'} disabled={state === 'stopping'} onClick={() => act('stop')}>Save and stop</Button>}
            {state === 'running' && <Button icon={<RotateCw size={16} />} loading={busy === 'restart'} onClick={() => act('restart')}>Restart</Button>}
            {state === 'running' && s.live?.ready && <Button variant="ghost" icon={<Save size={16} />} loading={busy === 'save'} onClick={async () => { setBusy('save'); const r = await call<{ saved?: boolean }>('servers:command', s.id, 'save'); setBusy(null); toast(r.success && r.saved ? { tone: 'success', title: 'World saved' } : { tone: 'danger', title: "The save wasn't confirmed", body: r.message }) }}>Save now</Button>}
          </div>
        )}
        {error && <div className="mt-3"><ErrorPanel compact title={error.title} body={error.body} /></div>}
      </Card>

      {s.installed && !on && <ChecksCard key={`${s.id}:${checksKey}`} s={s} />}

      <div className="grid gap-4 md:grid-cols-2">
        <WorldCard s={s} running={on} />
        <JoinCard s={s} />
      </div>
      <div className="grid gap-4 md:grid-cols-2">
        <PlayersCard s={s} running={state === 'running'} />
        <AccessCard s={s} />
      </div>

      <Card>
        <CardHeader icon={<FolderOpen size={18} />} title="Files and log" />
        <div className="flex gap-2 flex-wrap">
          <Button size="sm" icon={<FolderOpen size={14} />} onClick={() => call('servers:openFolder', s.id, 'worlds')}>Worlds folder</Button>
          <Button size="sm" icon={<FolderOpen size={14} />} onClick={() => call('servers:openFolder', s.id, 'install')}>Server folder</Button>
          {s.installed && !on && <Button size="sm" variant="ghost" icon={<Download size={14} />} loading={installing === s.id} disabled={!!installing} onClick={() => installServer(s.id, toast)}>Check for server updates</Button>}
          {!on && <Button size="sm" variant="ghost" icon={<Trash2 size={14} />} onClick={() => setDeleting(true)}>Remove this server</Button>}
        </div>
        {installing === s.id && s.installed && installLines.length > 0 && <p className="text-sm text-hub-subtext mt-2" aria-live="polite">{installLines[installLines.length - 1]}</p>}
        {s.installed && <p className={HELP}>{programLine(s)}</p>}
        <Details label="Server log"><LogView id={s.id} live={on} /></Details>
        <Details label="Command line"><CommandLine id={s.id} /></Details>
      </Card>
      <ConfirmDialog isOpen={deleting} title={`Remove "${s.name}" from the app?`}
        message="The app forgets this server. Its folder (with the world) and the world backups stay on disk, so nothing you built is lost."
        confirmLabel="Remove server" danger onConfirm={async () => { setDeleting(false); await call('servers:delete', s.id, false); refresh() }} onCancel={() => setDeleting(false)} />
    </div>
  )
}

function ChecksCard({ s }: { s: ServerView }) {
  const [data, setData] = useState<{ problems: PreStartProblem[]; undos: PreStartUndo[] } | null>(null)
  const [busy, setBusy] = useState<string | null>(null)
  const load = useCallback(() => hub().servers.checks('terraria', s.id).then((r: any) => r?.success && setData({ problems: r.problems || [], undos: r.undos || [] })), [s.id])
  useEffect(() => { void load() }, [load, s.installed, s.worldFile, s.portable])
  if (!data || (!data.problems.length && !data.undos.length)) return null
  const fix = async (p: PreStartProblem) => {
    setBusy(p.id)
    const r = await hub().servers.fix('terraria', s.id, p.id)
    setBusy(null)
    if (r?.success) toast({ tone: 'success', title: 'Sorted', body: p.fix?.undoExplain ? `You can undo it here: ${p.fix.undoExplain}` : undefined }); else toast({ tone: 'danger', title: "That wasn't fixed", body: r?.message })
    load(); useTerraria.getState().refresh()
  }
  const undo = async (u: PreStartUndo) => {
    setBusy(u.id)
    const r = await hub().servers.undoFix('terraria', s.id, u.id)
    setBusy(null)
    if (r?.success) toast({ tone: 'success', title: 'Put back' }); else toast({ tone: 'danger', title: "That wasn't undone", body: r?.message })
    load(); useTerraria.getState().refresh()
  }
  return (
    <Card tone={problemsTone(data.problems.map(p => p.level))}>
      <CardHeader icon={data.problems.some(p => p.level === 'error') ? <XCircle size={18} className="text-hub-danger" /> : <AlertTriangle size={18} />}
        title={data.problems.length ? 'Before you start' : 'Fixes you can undo'} />
      <div className="space-y-4">
        {data.problems.map(p => (
          <div key={p.id} className="space-y-2">
            <p className="text-sm font-semibold flex items-center gap-2 flex-wrap">
              <span className="text-hub-text">{p.title}</span>
              <Badge tone={p.level === 'error' ? 'danger' : 'warn'}>{p.level === 'error' ? 'Stops the start' : 'Warning'}</Badge>
            </p>
            <p className="text-sm text-hub-subtext">{p.message}</p>
            {p.fix && (
              <div className="flex items-center gap-3 flex-wrap">
                <Button variant="primary" icon={<Wrench size={16} />} loading={busy === p.id} onClick={() => fix(p)}>{p.fix.label}</Button>
                <span className="text-xs text-hub-subtext">{p.fix.explain}</span>
              </div>
            )}
          </div>
        ))}
        {data.undos.length > 0 && (
          <ul className="space-y-1">
            {data.undos.map(u => (
              <li key={u.id} className="flex items-center gap-2 text-sm">
                <span className="text-hub-text flex-1">{u.label} <span className="text-hub-subtext">({ago(Date.parse(u.at))})</span></span>
                <Button size="sm" variant="ghost" icon={<Undo2 size={14} />} loading={busy === u.id} onClick={() => undo(u)}>Undo</Button>
              </li>
            ))}
          </ul>
        )}
      </div>
    </Card>
  )
}

function WorldCard({ s, running }: { s: ServerView; running: boolean }) {
  const { refresh } = useTerraria()
  const [open, setOpen] = useState(false)
  const [mode, setMode] = useState<'new' | 'existing'>('new')
  const [world, setWorld] = useState<NewWorldOptions>({ name: 'New World', size: 'medium', difficulty: 'classic', evil: 'random' })
  const [pick, setPick] = useState<{ source: number | null; file: string }>({ source: null, file: '' })
  const [busy, setBusy] = useState(false)
  const others = s.worlds.filter(w => !w.active)
  const problems = createProblems({ name: 'x', players: 1, world: mode === 'new' ? world : null })
  const apply = async () => {
    setBusy(true)
    const r = mode === 'new' ? await call('worlds:new', s.id, world) : await call('worlds:import', s.id, pick.source, pick.file)
    setBusy(false)
    if (!r.success) { toast({ tone: 'danger', title: "The world wasn't changed", body: r.message }); return }
    toast({ tone: 'success', title: mode === 'new' ? 'The new world is made on the next start' : 'World brought in', body: r.message })
    setOpen(false); refresh()
  }
  return (
    <Card>
      <CardHeader icon={<MapIcon size={18} />} title="World" subtitle={worldLine(s.world, s.newWorld)} />
      {others.length > 0 && (
        <div className="space-y-1 mb-2">
          <p className="text-xs text-hub-subtext">Other worlds on this server:</p>
          {others.map(w => (
            <div key={w.file} className="flex items-center gap-2 text-sm">
              <span className="flex-1 text-hub-text">{w.name} <span className="text-hub-subtext">{[w.size, w.difficulty].filter(Boolean).join(', ')}</span></span>
              <Button size="sm" variant="ghost" disabled={running || w.tooNew} onClick={async () => { const r = await call('worlds:use', s.id, w.file); if (!r.success) toast({ tone: 'danger', title: "Didn't switch", body: r.message }); refresh() }}>Use this</Button>
            </div>
          ))}
        </div>
      )}
      <Button size="sm" icon={<Globe size={14} />} disabled={running} onClick={() => setOpen(true)}>New or other world</Button>
      {running && <p className={HELP}>Stop the server to change its world.</p>}
      <Dialog open={open} onClose={() => setOpen(false)} title="Change the world" icon={<MapIcon size={18} />} size="lg"
        footer={<><Button variant="ghost" onClick={() => setOpen(false)}>Cancel</Button><Button variant="primary" loading={busy} disabled={mode === 'new' ? Object.keys(problems).length > 0 : pick.source === null} onClick={apply}>{mode === 'new' ? 'Make it on the next start' : 'Bring it in'}</Button></>}>
        <div className="space-y-4">
          <p className="text-sm text-hub-subtext">The current world stays in the server's folder (and in its backups): you can switch back any time.</p>
          <Segmented<'new' | 'existing'> label="World" size="sm" value={mode} onChange={setMode} options={[{ id: 'new', label: 'Make a new world' }, { id: 'existing', label: 'Use a world I have' }]} />
          {mode === 'new'
            ? <NewWorldFields idPrefix={`tr-w-${s.id}`} world={world} onChange={setWorld} errors={{ worldName: problems.worldName, seed: problems.seed }} />
            : <ExistingWorldList serverId={s.id} variant={s.variant} value={pick} onChange={setPick} />}
        </div>
      </Dialog>
    </Card>
  )
}

function JoinCard({ s }: { s: ServerView }) {
  const game = s.variant === 'tmodloader' ? 'tModLoader' : 'Terraria'
  return (
    <Card>
      <CardHeader icon={<Users size={18} />} title="How friends join" />
      <ol className="text-sm text-hub-subtext list-decimal pl-5 space-y-1">
        <li>They start {game}{s.variant === 'tmodloader' ? ' (free on Steam)' : ''}, then Multiplayer, Join via IP.</li>
        <li>They type your address (your public IP, or the LAN IP at home){s.port !== 7777 ? <> and port <b className="text-hub-text">{s.port}</b></> : null}.</li>
        {s.variant === 'tmodloader' && <li>tModLoader downloads the server's mods for them when they join. A share code turns the same list on before they join.</li>}
      </ol>
      <p className={HELP}>"Share my setup" (top of the page) makes a code with the address{s.variant === 'tmodloader' ? ' and the exact mod list' : ''}.</p>
    </Card>
  )
}

function PlayersCard({ s, running }: { s: ServerView; running: boolean }) {
  const [msg, setMsg] = useState('')
  const [busy, setBusy] = useState<string | null>(null)
  const list = s.live?.players || []
  const send = async (cmd: string, arg = '') => {
    setBusy(`${cmd}:${arg}`)
    const r = await call('servers:command', s.id, cmd, arg)
    setBusy(null)
    if (!r.success) toast({ tone: 'danger', title: "That didn't go through", body: r.message })
    else if (cmd === 'say') { setMsg(''); toast({ tone: 'success', title: 'Message sent' }) }
    else toast({ tone: 'success', title: cmd === 'kick' ? `${arg} was kicked` : `${arg} is banned` })
  }
  return (
    <Card>
      <CardHeader icon={<Users size={18} />} title="Players" subtitle={running ? players(list.length) : 'The server is stopped.'} />
      {running && (
        <>
          {list.length > 0 && (
            <ul className="divide-y divide-hub-border mb-3">
              {list.map(p => (
                <li key={p.name} className="py-1.5 flex items-center gap-2 text-sm">
                  <span className="flex-1 text-hub-text">{p.name} <span className="text-hub-subtext">since {ago(p.since)}</span></span>
                  <Button size="sm" variant="ghost" loading={busy === `kick:${p.name}`} onClick={() => send('kick', p.name)}>Kick</Button>
                  <Button size="sm" variant="ghost" loading={busy === `ban:${p.name}`} onClick={() => send('ban', p.name)}>Ban</Button>
                </li>
              ))}
            </ul>
          )}
          <form className="flex gap-2" onSubmit={e => { e.preventDefault(); if (msg.trim()) void send('say', msg) }}>
            <input aria-label="Message to everyone" className={FIELD} value={msg} maxLength={200} placeholder="A message to everyone" onChange={e => setMsg(e.target.value)} />
            <Button type="submit" icon={<Megaphone size={16} />} loading={busy?.startsWith('say:')} disabled={!msg.trim()}>Send</Button>
          </form>
        </>
      )}
    </Card>
  )
}

function AccessCard({ s }: { s: ServerView }) {
  const { os } = useTerraria()
  const [fw, setFw] = useState<{ supported: boolean; upToDate: boolean } | null>(null)
  const [fwBusy, setFwBusy] = useState(false)
  useEffect(() => { if (os === 'win32') hub().firewall.status('terraria').then((r: any) => r?.success && setFw(r)).catch(() => undefined) }, [os, s.port, s.installDir, s.installed])
  const allow = async () => {
    setFwBusy(true)
    const r = await hub().firewall.allow('terraria')
    setFwBusy(false)
    if (r.success) { setFw(r); toast({ tone: 'success', title: 'Windows Firewall lets the server through' }) } else toast({ tone: 'danger', title: "The firewall wasn't changed", body: r.message })
  }
  return (
    <Card>
      <CardHeader icon={<Shield size={18} />} title="Getting through" subtitle={`Friends outside your home need TCP ${s.port} forwarded on your router to this PC.`} />
      {os === 'win32' && s.installed && fw?.supported && (
        fw.upToDate
          ? <p className="text-sm text-hub-success flex items-center gap-2 mb-2"><CheckCircle2 size={16} aria-hidden />Windows Firewall lets the server through.</p>
          : <div className="space-y-2 mb-2">
              <p className="text-sm text-hub-subtext">Windows Firewall may block the server. One admin prompt fixes it for all your Terraria servers.</p>
              <Button icon={<Shield size={16} />} loading={fwBusy} onClick={allow}>Allow through the firewall</Button>
            </div>
      )}
      {os === 'win32' && !(s.installed && fw?.supported) && <p className="text-sm text-hub-subtext">The first time the server starts, Windows may ask whether to let it through the firewall: allow it on private networks (and public ones if you play away from home).</p>}
      {os === 'linux' && (
        <div className="text-sm text-hub-subtext space-y-1">
          <p>If your computer has a firewall on (ufw, firewalld), open {s.port}/tcp.</p>
          <Details label="Command"><pre className="text-xs text-hub-text whitespace-pre-wrap">{`sudo ufw allow ${s.port}/tcp`}</pre></Details>
        </div>
      )}
      <p className={HELP}>The server doesn't touch your router (UPnP is off) unless you turn it on in Configs.</p>
      <RouterPortsSection gameId="terraria" gameName="Terraria" />
    </Card>
  )
}

function LogView({ id, live }: { id: string; live: boolean }) {
  const [lines, setLines] = useState<string[]>([])
  useEffect(() => {
    let alive = true
    const load = () => call<{ lines: string[] }>('servers:log', id, 200).then(r => { if (alive && r.success) setLines(r.lines) })
    void load()
    const t = live ? setInterval(load, 3000) : null
    return () => { alive = false; if (t) clearInterval(t) }
  }, [id, live])
  return <LogBox lines={lines} />
}

function CommandLine({ id }: { id: string }) {
  const [c, setC] = useState<{ exe?: string; args?: string[]; problem?: string } | null>(null)
  useEffect(() => { call<{ exe?: string; args?: string[]; problem?: string }>('servers:commandLine', id).then(setC) }, [id])
  if (!c) return null
  return (
    <div className="text-xs space-y-2">
      {c.problem && <p className="text-hub-warn">{c.problem}</p>}
      {c.exe && <pre className="bg-hub-base rounded-lg p-3 text-hub-subtext whitespace-pre-wrap break-all">{[c.exe, ...(c.args || [])].map(a => (/\s/.test(a) ? `"${a}"` : a)).join(' ')}</pre>}
      {c.exe && <Button size="sm" variant="ghost" icon={<Copy size={14} />} onClick={() => copyText([c.exe!, ...(c.args || [])].join(' '))}>Copy</Button>}
    </div>
  )
}
