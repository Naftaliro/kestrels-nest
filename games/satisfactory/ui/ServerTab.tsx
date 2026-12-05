// Satisfactory's Server tab: your servers, making one, installing the dedicated server, start,
// stop and restart (the world is saved first, through the server's HTTPS API), the checks
// before a start, how friends join, who's online, the passwords the app keeps (admin and
// join), the certificate the app trusts, the firewall, and ports.

import { useEffect, useState } from 'react'
import { Server, Play, Square, RotateCw, Plus, Download, Users, Shield, KeyRound, FolderOpen, CheckCircle2, Circle, Flame, Trash2, Globe, AlertTriangle, Copy, SlidersHorizontal, XCircle, Lock, ShieldCheck, HardDrive } from 'lucide-react'
import type { GameTabProps } from '../../../shared/games/ui'
import { SPOTLIGHT } from '../../../shared/games/ui'
import { Badge, Button, Card, CardHeader, Details, EmptyState, ErrorPanel, Switch, toast, problemsTone } from '../../../core/ui/ds'
import ConfirmDialog from '../../../core/ui/components/ConfirmDialog'
import { call, copyText, hub, FIELD, LABEL, HELP } from './api'
import { useSf, stateOf, installServer } from './store'
import { serverStatus, milestones, players, worldLine } from './logic'
import type { PreStartProblem, ServerView } from './types'
import CreateServerDialog from './CreateServerDialog'
import { downloadGbFor } from '../../../shared/steam/serverTemplate'
import { SATISFACTORY_SERVER_TEMPLATE } from '../shared/serverTemplate'

// the Windows server is about 16 GB, the Linux one about 3
const serverGb = () => downloadGbFor(SATISFACTORY_SERVER_TEMPLATE, hub().platform.os)

export default function ServerTab(_props: GameTabProps) {
  const { servers, loaded, selected, select, openCreate, states } = useSf()
  if (!loaded) return <div className="p-6 text-hub-subtext">Loading...</div>
  if (!servers.length) {
    return (
      <div className="p-6 max-w-5xl mx-auto">
        <EmptyState icon={<Server size={28} />} title="No Satisfactory server yet"
          body={`Host your own factory for friends. The app downloads the free Satisfactory server (about ${serverGb()} GB), sets it up and makes your world (no Server Manager steps), saves it safely when it stops, and tells you when friends can join.`}
          action={{ label: 'Create a server', onClick: openCreate, icon: <Plus size={16} />, spotlight: SPOTLIGHT.createServer }} />
        <CreateServerDialog />
      </div>
    )
  }
  const s = servers.find(x => x.id === selected) || servers[0]
  return (
    <div className="h-full overflow-y-auto">
      <div className="px-6 py-6 max-w-5xl mx-auto space-y-4">
        <div className="flex items-center gap-2 flex-wrap" role="tablist" aria-label="Your servers">
          {servers.map(x => {
            const st = serverStatus(stateOf(x, states), x.live)
            return (
              <button key={x.id} role="tab" aria-selected={x.id === s.id} onClick={() => select(x.id)}
                className={`h-10 px-4 rounded-lg border text-sm flex items-center gap-2 ${x.id === s.id ? 'border-hub-accent bg-hub-accent/10 text-hub-text' : 'border-hub-border text-hub-subtext hover:text-hub-text'}`}>
                <span className={`w-2 h-2 rounded-full ${st.tone === 'success' ? 'bg-hub-success' : st.tone === 'warn' || st.tone === 'info' ? 'bg-hub-warn' : st.tone === 'danger' ? 'bg-hub-danger' : 'bg-hub-muted'}`} aria-hidden />
                {x.name}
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
  const { states, refresh, os, installing, installLines } = useSf()
  const state = stateOf(s, states)
  const status = serverStatus(state, s.live)
  const [busy, setBusy] = useState<string | null>(null)
  const [error, setError] = useState<{ title: string; body: string } | null>(null)
  const [deleting, setDeleting] = useState(false)
  const on = state === 'running' || state === 'starting' || state === 'stopping'

  const act = async (what: 'start' | 'stop' | 'restart') => {
    setBusy(what); setError(null)
    const r = await call<{ saved?: boolean; killed?: boolean; problems?: PreStartProblem[] }>(`servers:${what}`, s.id)
    setBusy(null)
    if (!r.success) setError({ title: what === 'stop' ? "The server didn't stop cleanly" : "The server didn't start", body: r.message || 'Something went wrong.' })
    else if (what !== 'start') {
      if (r.saved === false || r.killed) toast({ tone: 'danger', title: 'The server was closed without a confirmed save', body: r.message || 'The last few minutes of play may be lost. The server\'s autosaves and the app\'s snapshots are on the Saves tab.' })
      else if (what === 'stop') toast({ tone: 'success', title: 'Saved and stopped' })
    }
    refresh()
  }

  return (
    <div className="space-y-4">
      <Card tone={status.tone === 'neutral' ? 'neutral' : status.tone === 'accent' ? 'accent' : status.tone}>
        <CardHeader level={2} icon={<Server size={20} />} title={s.name}
          subtitle={<>Port <b className="text-hub-text">{s.port}</b> · up to {s.maxPlayers} players{s.hasJoinPassword ? ' · Join password set' : ' · No join password'}</>}
          actions={<Badge tone={status.tone} dot pulse={status.pulse}>{status.label}</Badge>} />
        <p className="text-sm text-hub-subtext">{status.detail}</p>
        <ol className="flex gap-4 mt-3 flex-wrap" aria-label="Progress">
          {milestones(state, s.live).map(m => (
            <li key={m.label} className={`flex items-center gap-1.5 text-sm ${m.done ? 'text-hub-success' : 'text-hub-muted'}`}>
              {m.done ? <CheckCircle2 size={16} aria-hidden /> : <Circle size={16} aria-hidden />}{m.label}
            </li>
          ))}
        </ol>
        {s.installed && <p className={HELP}>{worldLine(s.world, s.sessionName)}</p>}
        {s.live?.phase === 'problem' && <LiveProblem s={s} />}
        {!s.installed && !on && (
          <div className="mt-4 rounded-lg border border-hub-border p-4 space-y-3">
            <p className="text-sm text-hub-text">The Satisfactory server isn't on this computer yet. It's free, about {serverGb()} GB, and comes from Steam (no Steam login needed).</p>
            <Button variant="primary" icon={<Download size={16} />} loading={installing === s.id} disabled={!!installing && installing !== s.id} onClick={() => installServer(s.id, toast)}>Install the server</Button>
            {installing === s.id && installLines.length > 0 && <p className="text-sm text-hub-subtext" aria-live="polite">{installLines[installLines.length - 1]}</p>}
            <Details label="Where it goes"><p className="text-sm text-hub-subtext break-all">{s.installDir}</p></Details>
          </div>
        )}
        {s.installed && (
          <div className="flex gap-2 mt-4 flex-wrap">
            {!on && <Button variant="primary" size="lg" icon={<Play size={18} />} loading={busy === 'start'} onClick={() => act('start')}>Start server</Button>}
            {on && <Button variant="danger" icon={<Square size={16} />} loading={busy === 'stop' || state === 'stopping'} disabled={state === 'stopping'} onClick={() => act('stop')}>Save and stop</Button>}
            {state === 'running' && <Button icon={<RotateCw size={16} />} loading={busy === 'restart'} onClick={() => act('restart')}>Restart</Button>}
          </div>
        )}
        {!s.claimed && s.installed && !on && <p className={HELP}>On its first start the app sets the server up for you (name and admin password) and makes your world. There's nothing to do in the game's Server Manager.</p>}
        {error && <div className="mt-3"><ErrorPanel compact title={error.title} body={error.body} /></div>}
      </Card>

      {s.installed && !on && <ChecksCard s={s} />}

      <div className="grid gap-4 md:grid-cols-2">
        <JoinCard s={s} />
        <PasswordsCard s={s} running={state === 'running'} />
      </div>

      <div className="grid gap-4 md:grid-cols-2">
        <PlayersCard s={s} running={state === 'running'} />
        <AccessCard s={s} os={os} />
      </div>

      <AdvancedCard s={s} running={on} />

      <Card>
        <CardHeader icon={<FolderOpen size={18} />} title="Files and log" />
        <div className="flex gap-2 flex-wrap">
          <Button size="sm" icon={<FolderOpen size={14} />} onClick={() => call('servers:openFolder', s.id, 'saves')}>Saves folder</Button>
          <Button size="sm" icon={<FolderOpen size={14} />} onClick={() => call('servers:openFolder', s.id, 'install')}>Server folder</Button>
          {s.installed && !on && <Button size="sm" variant="ghost" icon={<Download size={14} />} loading={installing === s.id} disabled={!!installing} onClick={() => installServer(s.id, toast)}>Check for server updates</Button>}
          {!on && <Button size="sm" variant="ghost" icon={<Trash2 size={14} />} onClick={() => setDeleting(true)}>Remove this server</Button>}
        </div>
        {s.saveRoot && <p className={HELP}><HardDrive size={12} className="inline mr-1" aria-hidden />Satisfactory keeps the worlds of every server on this PC in one folder of yours, not in the server folder: <span className="font-mono break-all">{s.saveRoot}</span>. The app snapshots and restores this server's world ("{s.sessionName}") only.</p>}
        {installing === s.id && s.installed && installLines.length > 0 && <p className="text-sm text-hub-subtext mt-2" aria-live="polite">{installLines[installLines.length - 1]}</p>}
        <Details label="Server log"><LogView id={s.id} live={on} /></Details>
        <Details label="Command line"><CommandLine id={s.id} /></Details>
      </Card>
      <ConfirmDialog isOpen={deleting} title={`Remove "${s.name}" from the app?`}
        message="The app forgets this server and its passwords. The server folder, its world (in your saves folder) and the world snapshots stay on disk, so nothing you built is lost."
        confirmLabel="Remove server" danger onConfirm={async () => { setDeleting(false); await call('servers:delete', s.id, false); refresh() }} onCancel={() => setDeleting(false)} />
    </div>
  )
}

// The app can't sign in: a changed password or certificate, each with its way out
function LiveProblem({ s }: { s: ServerView }) {
  const { refresh } = useSf()
  const [pw, setPw] = useState('')
  const [busy, setBusy] = useState<string | null>(null)
  const run = async (what: string, channel: string, ...args: unknown[]) => {
    setBusy(what)
    const r = await call(channel, s.id, ...args)
    setBusy(null)
    if (!r.success) toast({ tone: 'danger', title: "That didn't work", body: r.message })
    refresh()
  }
  const wrongPw = /admin password/i.test(s.live?.apiProblem || '')
  return (
    <div role="alert" className="mt-3 rounded-lg border border-hub-danger/40 bg-hub-danger/10 p-3 space-y-2 text-sm">
      <p className="text-hub-text flex items-center gap-2"><AlertTriangle size={16} aria-hidden />{s.live?.apiProblem}</p>
      {s.live?.certProblem && <Button size="sm" icon={<ShieldCheck size={14} />} loading={busy === 'cert'} onClick={() => run('cert', 'servers:trustCertificate')}>Trust the server's new certificate</Button>}
      {wrongPw && (
        <form className="flex gap-2" onSubmit={e => { e.preventDefault(); if (pw) void run('pw', 'servers:setAdminPassword', pw).then(() => setPw('')) }}>
          <input type="password" className={FIELD} aria-label="The server's admin password" placeholder="The server's admin password" value={pw} onChange={e => setPw(e.target.value)} autoComplete="off" />
          <Button type="submit" loading={busy === 'pw'} disabled={!pw}>Use it</Button>
        </form>
      )}
      {!s.live?.certProblem && !wrongPw && <Button size="sm" icon={<RotateCw size={14} />} loading={busy === 'retry'} onClick={() => run('retry', 'servers:retrySignIn')}>Try again</Button>}
    </div>
  )
}

function ChecksCard({ s }: { s: ServerView }) {
  const [problems, setProblems] = useState<PreStartProblem[]>([])
  useEffect(() => { call<{ problems: PreStartProblem[] }>('servers:checks', s.id).then(r => r.success && setProblems(r.problems || [])) }, [s.id, s.installed, s.port, s.reliablePort, s.sessionName])
  if (!problems.length) return null
  return (
    <Card tone={problemsTone(problems.map(p => p.level))}>
      <CardHeader icon={<XCircle size={18} className="text-hub-danger" />} title="Before you start" />
      <div className="space-y-3">
        {problems.map(p => (
          <div key={p.id}>
            <p className="text-sm font-semibold text-hub-text flex items-center gap-2">{p.title}<Badge tone={p.level === 'error' ? 'danger' : 'warn'}>{p.level === 'error' ? 'Stops the start' : 'Warning'}</Badge></p>
            <p className="text-sm text-hub-subtext">{p.message}</p>
          </div>
        ))}
      </div>
    </Card>
  )
}

function JoinCard({ s }: { s: ServerView }) {
  return (
    <Card>
      <CardHeader icon={<Globe size={18} />} title="How friends join" />
      <p className="text-sm text-hub-subtext">In Satisfactory: <b className="text-hub-text">Server Manager</b>, <b className="text-hub-text">Add Server</b>, then your address and port <span className="font-mono text-hub-text">{s.port}</span>, for example <span className="font-mono text-hub-text">203.0.113.5</span> and <span className="font-mono text-hub-text">{s.port}</span>. On this PC or your home network, use this PC's local address. The first time, the game asks them to trust the server's certificate: that's normal.</p>
      <p className={HELP}>A share code (top of the page) gives friends the address and the list of mods they need.</p>
    </Card>
  )
}

function PasswordsCard({ s, running }: { s: ServerView; running: boolean }) {
  const { secretsProtected, refresh } = useSf()
  const [join, setJoin] = useState('')
  const [busy, setBusy] = useState(false)
  const copy = async () => {
    const r = await hub().secrets.copy('satisfactory', `server/${s.id}/admin`)
    if (r?.success) toast({ tone: 'success', title: 'Admin password copied', body: 'It is cleared from the clipboard in 2 minutes.' })
    else toast({ tone: 'danger', title: "It wasn't copied", body: r?.message })
  }
  const setJoinPw = async (value: string) => {
    setBusy(true)
    const r = await call<{ note?: string }>('servers:setJoinPassword', s.id, value)
    setBusy(false)
    if (r.success) { setJoin(''); toast({ tone: 'success', title: value ? 'Join password set' : 'Join password removed', body: r.note }) } else toast({ tone: 'danger', title: "That wasn't changed", body: r.message })
    refresh()
  }
  return (
    <Card>
      <CardHeader icon={<KeyRound size={18} />} title="Passwords" subtitle="The app keeps them for you. They are never put in share codes unless you tick the box for the join password." />
      {s.adminPasswordLocked && <p className="text-sm text-hub-warn mb-2">The saved admin password can't be unlocked right now (a locked keyring). Unlock it, then come back. Stopping the server still works.</p>}
      <div className="space-y-3">
        <div>
          <Button icon={<Copy size={16} />} onClick={copy} disabled={s.adminPasswordLocked}>Copy admin password</Button>
          <p className={HELP}>For the game's Server Manager, if you want to manage the server from inside the game too.{!secretsProtected ? ' This computer has no password keyring, so it is stored in a file only your user account can read.' : ''}</p>
        </div>
        <form className="space-y-1" onSubmit={e => { e.preventDefault(); if (join) void setJoinPw(join) }}>
          <label className={LABEL} htmlFor={`sf-join-${s.id}`}><Lock size={12} className="inline mr-1" aria-hidden />Join password {s.hasJoinPassword ? '(set)' : '(none)'}</label>
          <div className="flex gap-2">
            <input id={`sf-join-${s.id}`} type="password" className={FIELD} value={join} onChange={e => setJoin(e.target.value)} placeholder={s.hasJoinPassword ? 'Type a new one' : 'Type one'} autoComplete="new-password" />
            <Button type="submit" loading={busy} disabled={!join}>Set</Button>
            {s.hasJoinPassword && <Button variant="ghost" disabled={busy} onClick={() => setJoinPw('')}>Remove</Button>}
          </div>
          <p className={HELP}>{running ? 'The server gets it right away.' : 'The server gets it when it starts.'}</p>
        </form>
      </div>
    </Card>
  )
}

function PlayersCard({ s, running }: { s: ServerView; running: boolean }) {
  const [list, setList] = useState<Array<{ name: string }>>([])
  useEffect(() => {
    if (!running) { setList([]); return }
    let alive = true
    const load = () => call<{ players: Array<{ name: string }> }>('servers:live', s.id).then(r => { if (alive && r.success) setList(r.players || []) })
    void load()
    const t = setInterval(load, 10_000)
    return () => { alive = false; clearInterval(t) }
  }, [s.id, running])
  const live = s.live
  return (
    <Card>
      <CardHeader icon={<Users size={18} />} title="Players" subtitle={running ? players(live?.players ?? list.length, live?.playerLimit) : 'The server is stopped.'} />
      {running && list.length > 0 && <ul className="divide-y divide-hub-border">{list.map(p => <li key={p.name} className="py-2 text-sm text-hub-text">{p.name}</li>)}</ul>}
      {running && live?.phase === 'ready' && (
        <p className={HELP}>{live.techTier !== undefined ? `Tier ${live.techTier}` : ''}{live.tickRate ? ` · ${live.tickRate} ticks a second` : ''}{live.paused ? ' · paused while nobody is on' : ''}</p>
      )}
      <p className={HELP}>The server only says how many are on; names come from its log when it has them.</p>
    </Card>
  )
}

function AccessCard({ s, os }: { s: ServerView; os: string }) {
  const [fw, setFw] = useState<{ supported: boolean; upToDate: boolean } | null>(null)
  const [busy, setBusy] = useState(false)
  useEffect(() => { hub().firewall.status('satisfactory').then((r: any) => r?.success && setFw(r)).catch(() => undefined) }, [s.port, s.reliablePort, s.installDir, s.installed])
  const allow = async () => {
    setBusy(true)
    const r = await hub().firewall.allow('satisfactory')
    setBusy(false)
    if (r.success) { setFw(r); toast({ tone: 'success', title: 'Windows Firewall lets the server through' }) } else toast({ tone: 'danger', title: "The firewall wasn't changed", body: r.message })
  }
  const open = s.ports.filter(p => p.public && !p.localOnly)
  return (
    <Card>
      <CardHeader icon={<Shield size={18} />} title="Getting through" subtitle={`Friends outside your home need ${open.map(p => `${p.protocol.toUpperCase()} ${p.port}`).join(', ')} forwarded on your router to this PC.`} />
      {os === 'win32' && s.installed && fw?.supported && (
        fw.upToDate
          ? <p className="text-sm text-hub-success flex items-center gap-2"><CheckCircle2 size={16} aria-hidden />Windows Firewall lets the server through.</p>
          : <div className="space-y-2">
              <p className="text-sm text-hub-subtext">Windows Firewall may block the server. One admin prompt fixes it for all your Satisfactory servers.</p>
              <Button icon={<Flame size={16} />} loading={busy} onClick={allow}>Allow through the firewall</Button>
            </div>
      )}
      {os === 'linux' && (
        <div className="text-sm text-hub-subtext space-y-1">
          <p>If your computer has a firewall on (ufw, firewalld), open:</p>
          <ul className="font-mono text-hub-text">{open.map(p => <li key={`${p.protocol}${p.port}`}>{p.port}/{p.protocol}</li>)}</ul>
          <Details label="Commands"><pre className="text-xs text-hub-text whitespace-pre-wrap">{open.map(p => `sudo ufw allow ${p.port}/${p.protocol}`).join('\n')}</pre></Details>
        </div>
      )}
      <p className={HELP}>TCP {s.port} is the server's HTTPS API. Friends' games use it to see and join the server, so it's open too; it needs the admin password for anything that changes the server.</p>
    </Card>
  )
}

function AdvancedCard({ s, running }: { s: ServerView; running: boolean }) {
  const [port, setPort] = useState(String(s.port))
  const [reliable, setReliable] = useState(String(s.reliablePort))
  const [maxP, setMaxP] = useState(String(s.maxPlayers))
  const [every, setEvery] = useState(String(s.snapshots.everyMinutes))
  const [seasonal, setSeasonal] = useState(s.seasonalEvents)
  const [busy, setBusy] = useState(false)
  const save = async () => {
    setBusy(true)
    const r = await call<{ note?: string }>('servers:update', s.id, {
      port: Number(port), reliablePort: Number(reliable), maxPlayers: Number(maxP), seasonalEvents: seasonal,
      snapshots: { ...s.snapshots, everyMinutes: Number(every) },
    })
    setBusy(false)
    if (r.success) toast({ tone: 'success', title: 'Saved', body: r.note }); else toast({ tone: 'danger', title: "That wasn't saved", body: r.message })
    useSf.getState().refresh()
  }
  const num = (id: string, label: string, v: string, set: (v: string) => void, help: string) => (
    <div>
      <label className={LABEL} htmlFor={id}>{label}</label>
      <input id={id} type="number" className={FIELD} value={v} onChange={e => set(e.target.value)} />
      <p className={HELP}>{help}</p>
    </div>
  )
  return (
    <Card>
      <CardHeader icon={<SlidersHorizontal size={18} />} title="Players, ports and snapshots" />
      <Details label="Change them">
        <div className="grid gap-4 md:grid-cols-2 mt-2">
          {num('sf-max', 'Max players', maxP, setMaxP, '1 to 64. The game\'s own limit is 4.')}
          {num('sf-every', 'Snapshot every (minutes)', every, setEvery, 'While people play. 0: only when it stops.')}
          {num('sf-port', 'Game port (UDP and TCP)', port, setPort, 'What friends type in Server Manager. Each server needs its own.')}
          {num('sf-reliable', 'Reliable port (TCP)', reliable, setReliable, 'Players get stuck loading if it\'s blocked.')}
        </div>
        <Switch className="mt-3" checked={seasonal} onChange={setSeasonal} label="Seasonal events (like FICSMAS)" />
        <Button className="mt-3" loading={busy} onClick={save}>Save</Button>
        {running && <p className={HELP}>The server uses port and player changes after a restart.</p>}
        <p className={HELP}>A port change gives the server a fresh setup on its first start there (Satisfactory keeps its setup per port); the app does it again for you.</p>
      </Details>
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
  return <pre className="console-output max-h-80 overflow-auto text-xs bg-hub-base rounded-lg p-3 text-hub-subtext whitespace-pre-wrap">{lines.length ? lines.join('\n') : 'No log yet: start the server.'}</pre>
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
