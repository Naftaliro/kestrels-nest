// Palworld's Server tab: your servers, making one, installing the dedicated server, start,
// stop and restart (the world is saved first, through the server's admin API), the checks
// before a start (with one-click fixes you can undo), how friends join, who's online (kick,
// ban, a message to everyone), the admin password the app keeps, and the firewall.

import { useCallback, useEffect, useState } from 'react'
import { Server, Play, Square, RotateCw, Plus, Download, Users, Shield, KeyRound, FolderOpen, CheckCircle2, Circle, Flame, Trash2, Globe, Megaphone, AlertTriangle, Undo2, Wrench, Copy, SlidersHorizontal, XCircle } from 'lucide-react'
import type { GameTabProps } from '../../../shared/games/ui'
import { SPOTLIGHT } from '../../../shared/games/ui'
import { Badge, Button, Card, CardHeader, Details, EmptyState, ErrorPanel, toast, problemsTone, LogBox } from '../../../core/ui/ds'
import { ServerListingCard } from '../../../core/ui/game/ServerListing'
import type { ServerVisibility } from '../../../shared/games/types'
import { palworldGame } from '../module'
import { palworldConsoleFriends, palworldVisibility } from '../shared/listing'
import ConfirmDialog from '../../../core/ui/components/ConfirmDialog'
import { call, copyText, hub, FIELD, LABEL, HELP } from './api'
import { usePal, stateOf, installServer } from './store'
import { serverStatus, milestones, players, ago, worldLine, CONSOLE_FRIENDS_HELP } from './logic'
import type { PreStartProblem, PreStartUndo, ServerView } from './types'
import CreateServerDialog from './CreateServerDialog'
import { downloadGbFor } from '../../../shared/steam/serverTemplate'
import { PALWORLD_SERVER_TEMPLATE } from '../shared/serverTemplate'
import { RouterPortsSection } from '../../../core/ui/components/RouterPorts'

const serverGb = () => downloadGbFor(PALWORLD_SERVER_TEMPLATE, hub().platform.os)

export default function ServerTab(_props: GameTabProps) {
  const { servers, loaded, selected, select, openCreate, states } = usePal()
  if (!loaded) return <div className="p-6 text-hub-subtext">Loading...</div>
  if (!servers.length) {
    return (
      <div className="p-6 max-w-5xl">
        <EmptyState icon={<Server size={28} />} title="No Palworld server yet"
          body={`Host one for your friends. It takes about a minute to set up. The app downloads the free Palworld server (about ${serverGb()} GB), starts it, backs up the world and tells you when friends can join.`}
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
  const { states, refresh, os, installing, installLines } = usePal()
  const state = stateOf(s, states)
  const [busy, setBusy] = useState<string | null>(null)
  // a restart goes through "stopping": say what's really happening
  const status = busy === 'restart' && (state === 'stopping' || state === 'stopped')
    ? { ...serverStatus(state, s.live), label: 'Restarting', tone: 'warn' as const, detail: 'Players get a short warning, the world is saved, then the server starts again.', pulse: true }
    : serverStatus(state, s.live)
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
      if (r.saved === false || r.killed) toast({ tone: 'danger', title: 'The server was closed without a confirmed save', body: r.message || 'The last few minutes of play may be lost. Palworld\'s own backups and the app\'s are on the Saves tab.' })
      else if (what === 'stop') toast({ tone: 'success', title: 'Saved and stopped' })
    }
    refresh()
  }

  return (
    <div className="space-y-4">
      <Card tone={status.tone === 'neutral' ? 'neutral' : status.tone === 'accent' ? 'accent' : status.tone}>
        <CardHeader level={2} icon={<Server size={20} />} title={s.name}
          subtitle={<>Port <b className="text-hub-text">{s.port}</b> · up to {s.players} players{s.consoleFriends ? ' · In the public list' : ' · Just friends'}{s.hasJoinPassword ? ' · Join password set' : ' · No join password'}</>}
          actions={<Badge tone={status.tone} dot pulse={status.pulse}>{status.label}</Badge>} />
        <p className="text-sm text-hub-subtext">{status.detail}</p>
        <ol className="flex gap-4 mt-3 flex-wrap" aria-label="Progress">
          {milestones(state, s.live).map(m => (
            <li key={m.label} className={`flex items-center gap-1.5 text-sm ${m.done ? 'text-hub-success' : 'text-hub-muted'}`}>
              {m.done ? <CheckCircle2 size={16} aria-hidden /> : <Circle size={16} aria-hidden />}{m.label}
            </li>
          ))}
        </ol>
        {s.installed && <p className={HELP}>{worldLine(s.world)}</p>}
        {!s.installed && !on && (
          <div className="mt-4 rounded-lg border border-hub-border p-4 space-y-3">
            <p className="text-sm text-hub-text">The Palworld server isn't on this computer yet. It's free, about {serverGb()} GB, and comes from Steam (no Steam login needed).</p>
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
        {on && <p className={HELP}>Stopping warns players in game, waits {s.shutdownWaitS} seconds, saves the world, then closes the server.</p>}
        {error && <div className="mt-3"><ErrorPanel compact title={error.title} body={error.body} /></div>}
      </Card>

      {s.installed && !on && <ChecksCard key={`${s.id}:${checksKey}`} s={s} />}

      <div className="grid gap-4 md:grid-cols-2">
        <JoinCard s={s} />
        <AdminPasswordCard s={s} />
      </div>
      <ListingCard s={s} running={on} />

      <div className="grid gap-4 md:grid-cols-2">
        <PlayersCard s={s} running={state === 'running'} />
        <AccessCard s={s} os={os} />
      </div>

      <AdvancedCard s={s} running={on} />

      <Card>
        <CardHeader icon={<FolderOpen size={18} />} title="Files and log" />
        <div className="flex gap-2 flex-wrap">
          <Button size="sm" icon={<FolderOpen size={14} />} onClick={() => call('servers:openFolder', s.id, 'world')}>World folder</Button>
          <Button size="sm" icon={<FolderOpen size={14} />} onClick={() => call('servers:openFolder', s.id, 'install')}>Server folder</Button>
          {s.installed && !on && <Button size="sm" variant="ghost" icon={<Download size={14} />} loading={installing === s.id} disabled={!!installing} onClick={() => installServer(s.id, toast)}>Check for server updates</Button>}
          {!on && <Button size="sm" variant="ghost" icon={<Trash2 size={14} />} onClick={() => setDeleting(true)}>Remove this server</Button>}
        </div>
        {installing === s.id && s.installed && installLines.length > 0 && <p className="text-sm text-hub-subtext mt-2" aria-live="polite">{installLines[installLines.length - 1]}</p>}
        <Details label="Server log"><LogView id={s.id} live={on} /></Details>
        <Details label="Command line"><CommandLine id={s.id} /></Details>
      </Card>
      <ConfirmDialog isOpen={deleting} title={`Remove "${s.name}" from the app?`}
        message="The app forgets this server and its admin password. The server folder (with its world) and the world backups stay on disk, so nothing you built is lost."
        confirmLabel="Remove server" danger onConfirm={async () => { setDeleting(false); await call('servers:delete', s.id, false); refresh() }} onCancel={() => setDeleting(false)} />
    </div>
  )
}

// What would stop a start, and the fixes made before (each one undoable)
function ChecksCard({ s }: { s: ServerView }) {
  const [data, setData] = useState<{ problems: PreStartProblem[]; undos: PreStartUndo[] } | null>(null)
  const [busy, setBusy] = useState<string | null>(null)
  const load = useCallback(() => hub().servers.checks('palworld', s.id).then((r: any) => r?.success && setData({ problems: r.problems || [], undos: r.undos || [] })), [s.id])
  useEffect(() => { void load() }, [load, s.world?.hasWorldOption, s.installed])
  if (!data || (!data.problems.length && !data.undos.length)) return null
  const fix = async (p: PreStartProblem) => {
    setBusy(p.id)
    const r = await hub().servers.fix('palworld', s.id, p.id)
    setBusy(null)
    if (r?.success) toast({ tone: 'success', title: 'Sorted', body: p.fix?.undoExplain ? `You can undo it here: ${p.fix.undoExplain}` : undefined }); else toast({ tone: 'danger', title: "That wasn't fixed", body: r?.message })
    load(); usePal.getState().refresh()
  }
  const undo = async (u: PreStartUndo) => {
    setBusy(u.id)
    const r = await hub().servers.undoFix('palworld', s.id, u.id)
    setBusy(null)
    if (r?.success) toast({ tone: 'success', title: 'Put back' }); else toast({ tone: 'danger', title: "That wasn't undone", body: r?.message })
    load(); usePal.getState().refresh()
  }
  return (
    <Card tone={problemsTone(data.problems.map(p => p.level))}>
      <CardHeader icon={data.problems.some(p => p.level === 'error') ? <XCircle size={18} className="text-hub-danger" /> : <AlertTriangle size={18} className={data.problems.length ? 'text-hub-warn' : undefined} />}
        title={data.problems.length ? 'Before you start' : 'Fixes you can undo'} />
      <div className="space-y-4">
        {data.problems.map(p => (
          <div key={p.id} className="space-y-2" data-level={p.level}>
            <p className={`text-sm font-semibold flex items-center gap-2 flex-wrap ${p.level === 'error' ? 'text-hub-danger' : 'text-hub-warn'}`}>
              {p.level === 'error' ? <XCircle size={16} aria-hidden /> : <AlertTriangle size={16} aria-hidden />}
              <span className="text-hub-text">{p.title}</span>
              <Badge tone={p.level === 'error' ? 'danger' : 'warn'}>{p.level === 'error' ? 'Stops the start' : 'Warning'}</Badge>
            </p>
            <p className="text-sm text-hub-subtext">{p.message}</p>
            {p.details?.length ? <Details label="What it overrides"><ul className="text-sm text-hub-subtext list-disc pl-5">{p.details.map(d => <li key={d}>{d}</li>)}</ul></Details> : null}
            {p.fix && (
              <div className="flex items-center gap-3 flex-wrap">
                <Button variant="primary" icon={<Wrench size={16} />} loading={busy === p.id} onClick={() => fix(p)}>{p.fix.label}</Button>
                <span className="text-xs text-hub-subtext">{p.fix.explain}</span>
              </div>
            )}
          </div>
        ))}
        {data.undos.length > 0 && (
          <div>
            <p className="text-sm text-hub-subtext mb-1">Undo a fix:</p>
            <ul className="space-y-1">
              {data.undos.map(u => (
                <li key={u.id} className="flex items-center gap-2 text-sm">
                  <span className="text-hub-text flex-1">{u.label} <span className="text-hub-subtext">({ago(Date.parse(u.at))})</span></span>
                  <Button size="sm" variant="ghost" icon={<Undo2 size={14} />} loading={busy === u.id} onClick={() => undo(u)}>Undo</Button>
                </li>
              ))}
            </ul>
          </div>
        )}
      </div>
    </Card>
  )
}

function JoinCard({ s }: { s: ServerView }) {
  return (
    <Card>
      <CardHeader icon={<Globe size={18} />} title="How friends join" />
      <p className="text-sm text-hub-subtext">In Palworld: <b className="text-hub-text">Join Multiplayer Game</b>, then type your address with the port at the bottom, for example <span className="font-mono text-hub-text">203.0.113.5:{s.port}</span>. On this PC or your home network, use this PC's local address. A share code fills the address in for friends.</p>
      {s.consoleFriends && <p className="text-sm text-hub-subtext mt-2">Your server is also in the in-game community server list, so Xbox and PlayStation friends can find it there.</p>}
    </Card>
  )
}

// "Who can find this server?": a community server (-publiclobby) or not. Shows what it is now,
// changes only on a click
function ListingCard({ s, running }: { s: ServerView; running: boolean }) {
  const change = async (v: ServerVisibility) => {
    const r = await call<{ note?: string }>('servers:update', s.id, { consoleFriends: palworldConsoleFriends(v) })
    if (!r.success) toast({ tone: 'danger', title: "That wasn't changed", body: r.message })
    else if (r.note) toast({ tone: 'info', title: r.note })
    usePal.getState().refresh()
  }
  return (
    <div>
      <ServerListingCard listing={palworldGame.server?.listing} value={palworldVisibility(s)} onChange={change}
        footnote={running ? 'A change takes effect when the server starts again.' : undefined} />
      {s.consoleFriends && <ul className={`${HELP} list-disc pl-5 space-y-1 mt-2`}>{CONSOLE_FRIENDS_HELP.slice(1).map(t => <li key={t}>{t}</li>)}</ul>}
    </div>
  )
}

function AdminPasswordCard({ s }: { s: ServerView }) {
  const { secretsProtected, refresh } = usePal()
  const [fixing, setFixing] = useState(false)
  const fix = async () => {
    setFixing(true)
    const r = await call<{ kept: boolean }>('servers:fixAdminPassword', s.id)
    setFixing(false)
    if (r.success) toast({ tone: 'success', title: 'Admin password fixed', body: r.kept ? "The app saved the password the server already uses, so nothing changes for it." : 'The app made a new admin password for this server.' })
    else toast({ tone: 'danger', title: "It wasn't fixed", body: r.message })
    void refresh()
  }
  const copy = async () => {
    const r = await hub().secrets.copy('palworld', `server/${s.id}/admin`)
    if (r?.success) toast({ tone: 'success', title: 'Admin password copied', body: 'It is cleared from the clipboard in 2 minutes.' })
    else toast({ tone: 'danger', title: "It wasn't copied", body: r?.message })
  }
  return (
    <Card>
      <CardHeader icon={<KeyRound size={18} />} title="Admin password" subtitle="The app made one for this server and keeps it. It needs it to save and stop the server safely." />
      {s.adminPasswordLocked && (
        <div role="alert" className="mb-3 rounded-lg border border-hub-warn/40 bg-hub-warn/10 p-3 text-sm text-hub-text">
          <p className="flex items-center gap-2 font-semibold"><AlertTriangle size={16} aria-hidden />The saved admin password can't be unlocked right now</p>
          <p className="mt-1 text-hub-subtext">If you use Linux, unlock your keyring (log in to the desktop, or open your password manager), then come back to this tab. If this came from another PC, or your Windows password was reset, fix it here: the app keeps the password the server already uses. Stopping the server still works.</p>
          <div className="mt-2 flex gap-2">
            <Button icon={<RotateCw size={16} />} variant="ghost" onClick={() => void refresh()}>Check again</Button>
            <Button icon={<Wrench size={16} />} disabled={fixing} onClick={fix}>Fix the admin password</Button>
          </div>
        </div>
      )}
      <Button icon={<Copy size={16} />} onClick={copy} disabled={s.adminPasswordLocked}>Copy admin password</Button>
      <p className={HELP}>Only for you: in game, open chat and type <span className="font-mono">/AdminPassword</span> followed by it to become admin. It is never put in share codes.{!secretsProtected ? ' This computer has no password keyring, so it is stored in a file only your user account can read.' : ''}</p>
    </Card>
  )
}

function PlayersCard({ s, running }: { s: ServerView; running: boolean }) {
  const list = s.live?.players || []
  const [msg, setMsg] = useState('')
  const [confirm, setConfirm] = useState<{ kind: 'kick' | 'ban'; id: string; name: string } | null>(null)
  const announce = async () => {
    if (!msg.trim()) return
    const r = await call('admin:announce', s.id, msg)
    if (r.success) { setMsg(''); toast({ tone: 'success', title: 'Sent to everyone in game' }) } else toast({ tone: 'danger', title: "It wasn't sent", body: r.message })
  }
  const doIt = async () => {
    if (!confirm) return
    const c = confirm
    setConfirm(null)
    const r = await call(`admin:${c.kind}`, s.id, c.id)
    if (r.success) toast({ tone: 'success', title: c.kind === 'kick' ? `${c.name} was kicked` : `${c.name} is banned` }); else toast({ tone: 'danger', title: "That didn't work", body: r.message })
    usePal.getState().refresh()
  }
  return (
    <Card>
      <CardHeader icon={<Users size={18} />} title="Players" subtitle={running ? players(list.length) : 'The server is stopped.'} />
      {running && list.length > 0 && (
        <ul className="divide-y divide-hub-border">
          {list.map(p => (
            <li key={p.id || p.name} className="py-2 flex items-center gap-2 text-sm">
              <span className="text-hub-text flex-1">{p.name}{p.level ? <span className="text-hub-subtext"> · level {p.level}</span> : null}</span>
              {p.ping !== undefined && <span className="text-hub-subtext text-xs">{p.ping} ms</span>}
              {p.id && <Button size="sm" variant="ghost" onClick={() => setConfirm({ kind: 'kick', id: p.id!, name: p.name })}>Kick</Button>}
              {p.id && <Button size="sm" variant="ghost" onClick={() => setConfirm({ kind: 'ban', id: p.id!, name: p.name })}>Ban</Button>}
            </li>
          ))}
        </ul>
      )}
      {running && (
        <form className="flex gap-2 mt-3" onSubmit={e => { e.preventDefault(); void announce() }}>
          <input className={FIELD} aria-label="Message to everyone in game" placeholder="Message to everyone in game" maxLength={200} value={msg} onChange={e => setMsg(e.target.value)} />
          <Button type="submit" icon={<Megaphone size={16} />} disabled={!msg.trim()}>Send</Button>
        </form>
      )}
      <ConfirmDialog isOpen={!!confirm} title={confirm?.kind === 'ban' ? `Ban ${confirm?.name}?` : `Kick ${confirm?.name}?`}
        message={confirm?.kind === 'ban' ? "They are removed now and can't come back. The server keeps the ban in its own ban list." : 'They are removed now and can join again.'}
        confirmLabel={confirm?.kind === 'ban' ? 'Ban' : 'Kick'} danger onConfirm={doIt} onCancel={() => setConfirm(null)} />
    </Card>
  )
}

function AccessCard({ s, os }: { s: ServerView; os: string }) {
  const [fw, setFw] = useState<{ supported: boolean; upToDate: boolean } | null>(null)
  const [busy, setBusy] = useState(false)
  useEffect(() => { hub().firewall.status('palworld').then((r: any) => r?.success && setFw(r)).catch(() => undefined) }, [s.port, s.installDir, s.installed])
  const allow = async () => {
    setBusy(true)
    const r = await hub().firewall.allow('palworld')
    setBusy(false)
    if (r.success) { setFw(r); toast({ tone: 'success', title: 'Windows Firewall lets the server through' }) } else toast({ tone: 'danger', title: "The firewall wasn't changed", body: r.message })
  }
  const open = s.ports.filter(p => p.public && !p.localOnly)
  return (
    <Card>
      <CardHeader icon={<Shield size={18} />} title="Getting through" subtitle={`Friends outside your home need ${open.map(p => `${p.protocol.toUpperCase()} ${p.port}`).join(' and ')} forwarded on your router to this PC.`} />
      {os === 'win32' && s.installed && fw?.supported && (
        fw.upToDate
          ? <p className="text-sm text-hub-success flex items-center gap-2"><CheckCircle2 size={16} aria-hidden />Windows Firewall lets the server through.</p>
          : <div className="space-y-2">
              <p className="text-sm text-hub-subtext">Windows Firewall may block the server. One admin prompt fixes it for all your Palworld servers.</p>
              <Button icon={<Flame size={16} />} loading={busy} onClick={allow}>Allow through the firewall</Button>
            </div>
      )}
      {os === 'linux' && (
        <div className="text-sm text-hub-subtext space-y-1">
          <p>If your computer has a firewall on (ufw, firewalld), open:</p>
          <ul className="font-mono text-hub-text">{open.map(p => <li key={p.port}>{p.port}/{p.protocol}</li>)}</ul>
          <Details label="Commands"><pre className="text-xs text-hub-text whitespace-pre-wrap">{open.map(p => `sudo ufw allow ${p.port}/${p.protocol}`).join('\n')}</pre></Details>
        </div>
      )}
      <p className={HELP}>Port {s.restPort} (TCP) is the admin API the app uses. It stays closed: never forward it.</p>
      <RouterPortsSection gameId="palworld" gameName="Palworld" />
    </Card>
  )
}

function AdvancedCard({ s, running }: { s: ServerView; running: boolean }) {
  const [port, setPort] = useState(String(s.port))
  const [restPort, setRestPort] = useState(String(s.restPort))
  const [playersN, setPlayersN] = useState(String(s.players))
  const [wait, setWait] = useState(String(s.shutdownWaitS))
  const [every, setEvery] = useState(String(s.snapshots.everyMinutes))
  const [busy, setBusy] = useState(false)
  const save = async () => {
    setBusy(true)
    const r = await call<{ note?: string }>('servers:update', s.id, {
      port: Number(port), restPort: Number(restPort), players: Number(playersN), shutdownWaitS: Number(wait),
      snapshots: { ...s.snapshots, everyMinutes: Number(every) },
    })
    setBusy(false)
    if (r.success) toast({ tone: 'success', title: 'Saved', body: r.note }); else toast({ tone: 'danger', title: "That wasn't saved", body: r.message })
    usePal.getState().refresh()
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
      <CardHeader icon={<SlidersHorizontal size={18} />} title="Players, ports and backups" />
      <Details label="Change them">
        <div className="grid gap-4 md:grid-cols-3 mt-2">
          {num('pw-players', 'Max players', playersN, setPlayersN, '1 to 32. Eight is comfortable for most PCs.')}
          {num('pw-port', 'Game port (UDP)', port, setPort, 'What friends type after the address.')}
          {num('pw-rest', 'Admin API port (TCP)', restPort, setRestPort, 'Local only. Change it only if something else uses it.')}
          {num('pw-wait', 'Warning before stopping (seconds)', wait, setWait, '1 to 30.')}
          {num('pw-every', 'Back up every (minutes)', every, setEvery, 'While people play. 0: only when it stops.')}
        </div>
        <Button className="mt-3" loading={busy} onClick={save}>Save</Button>
        {running && <p className={HELP}>The server uses changes here after a restart.</p>}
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
