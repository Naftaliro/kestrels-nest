// 7 Days to Die's Server tab: your servers, making one, installing the dedicated server (one
// copy per game version, shared), start, stop and restart (players are warned, the world is
// saved first, through the server's admin console on this PC), the checks before a start, how
// friends join, who's online (kick, ban, a message to everyone), the game's difficulty, admin
// from other PCs and the web dashboard (both off unless you turn them on), and the firewall.

import { useCallback, useEffect, useState } from 'react'
import { Server, Play, Square, RotateCw, Plus, Download, Users, Shield, FolderOpen, CheckCircle2, Circle, Flame, Trash2, Globe, Megaphone, AlertTriangle, Copy, SlidersHorizontal, XCircle, Swords, Terminal, Save } from 'lucide-react'
import type { GameTabProps } from '../../../shared/games/ui'
import { SPOTLIGHT } from '../../../shared/games/ui'
import { Badge, Button, Card, CardHeader, Details, EmptyState, ErrorPanel, Switch, toast, problemsTone } from '../../../core/ui/ds'
import ConfirmDialog from '../../../core/ui/components/ConfirmDialog'
import { DIFFICULTY_PRESETS } from '../shared/sandbox'
import { call, copyText, hub, FIELD, LABEL, HELP } from './api'
import { useSeven, stateOf, installServer } from './store'
import { serverStatus, milestones, players, worldLine, difficultyName, worldName } from './logic'
import type { PreStartProblem, ServerView } from './types'
import CreateServerDialog from './CreateServerDialog'
import { ServerListingCard } from '../../../core/ui/game/ServerListing'
import type { ServerVisibility } from '../../../shared/games/types'
import { sevenDaysGame } from '../module'
import { sevenDaysVisibility } from '../shared/listing'

export default function ServerTab(_props: GameTabProps) {
  const { servers, loaded, selected, select, openCreate, states } = useSeven()
  if (!loaded) return <div className="p-6 text-hub-subtext">Loading...</div>
  if (!servers.length) {
    return (
      <div className="p-6 max-w-5xl mx-auto">
        <EmptyState icon={<Server size={28} />} title="No 7 Days to Die server yet"
          body="Host your own 7 Days to Die world for friends. The app downloads the free dedicated server (about 18 GB, no Steam login needed), starts it, saves the world safely when it stops, and tells you when friends can join."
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
  const { states, refresh, os, installing, installLines } = useSeven()
  const state = stateOf(s, states)
  const status = serverStatus(state, s.live)
  const [busy, setBusy] = useState<string | null>(null)
  const [error, setError] = useState<{ title: string; body: string } | null>(null)
  const [deleting, setDeleting] = useState(false)
  const [checksKey, setChecksKey] = useState(0)
  const on = state === 'running' || state === 'starting' || state === 'stopping'
  const installingThis = installing === s.id || s.installing

  const act = async (what: 'start' | 'stop' | 'restart') => {
    setBusy(what); setError(null)
    const r = await call<{ saved?: boolean; killed?: boolean; problems?: PreStartProblem[] }>(`servers:${what}`, s.id)
    setBusy(null)
    if (!r.success) {
      if (r.problems?.length) setChecksKey(k => k + 1)
      setError({ title: what === 'stop' ? "The server didn't stop cleanly" : "The server didn't start", body: r.message || 'Something went wrong.' })
    } else if (what !== 'start') {
      if (r.saved === false || r.killed) toast({ tone: 'danger', title: 'The server was closed without a confirmed save', body: r.message || "The last few minutes of play may be lost. The app's snapshots are on the Saves tab." })
      else if (what === 'stop') toast({ tone: 'success', title: 'Saved and stopped' })
    }
    refresh()
  }

  return (
    <div className="space-y-4">
      <Card tone={status.tone === 'neutral' ? 'neutral' : status.tone === 'accent' ? 'accent' : status.tone}>
        <CardHeader level={2} icon={<Server size={20} />} title={s.name}
          subtitle={<>Port <b className="text-hub-text">{s.port}</b> · {worldName(s.settings.world)} · {difficultyName(s.settings.preset)} · up to {s.settings.maxPlayers} players{s.settings.hasPassword ? ' · Join password set' : ' · No join password'}</>}
          actions={<Badge tone={status.tone} dot pulse={status.pulse}>{status.label}</Badge>} />
        <p className="text-sm text-hub-subtext">{status.detail}</p>
        <ol className="flex gap-4 mt-3 flex-wrap" aria-label="Progress">
          {milestones(state, s.live).map(m => (
            <li key={m.label} className={`flex items-center gap-1.5 text-sm ${m.done ? 'text-hub-success' : 'text-hub-muted'}`}>
              {m.done ? <CheckCircle2 size={16} aria-hidden /> : <Circle size={16} aria-hidden />}{m.label}
            </li>
          ))}
        </ol>
        {s.installed && <p className={HELP}>{worldLine(s.world)}{s.live?.version ? ` Game version ${s.live.version}.` : ''}</p>}
        {!s.installed && !on && (
          <div className="mt-4 rounded-lg border border-hub-border p-4 space-y-3">
            <p className="text-sm text-hub-text">The 7 Days to Die server isn't on this computer yet. It's free, about 18 GB, and comes from Steam (no Steam login needed).</p>
            <Button variant="primary" icon={<Download size={16} />} loading={installingThis} disabled={!!installing && installing !== s.id} onClick={() => installServer(s.id, toast)}>Install the server</Button>
            {installing === s.id && installLines.length > 0 && <p className="text-sm text-hub-subtext" aria-live="polite">{installLines[installLines.length - 1]}</p>}
            <Details label="Where it goes"><p className="text-sm text-hub-subtext break-all">{s.installDir}</p></Details>
          </div>
        )}
        {s.installed && (
          <div className="flex gap-2 mt-4 flex-wrap">
            {!on && <Button variant="primary" size="lg" icon={<Play size={18} />} loading={busy === 'start'} disabled={installingThis} onClick={() => act('start')}>Start server</Button>}
            {on && <Button variant="danger" icon={<Square size={16} />} loading={busy === 'stop' || state === 'stopping'} disabled={state === 'stopping'} onClick={() => act('stop')}>Save and stop</Button>}
            {state === 'running' && <Button icon={<RotateCw size={16} />} loading={busy === 'restart'} onClick={() => act('restart')}>Restart</Button>}
          </div>
        )}
        {on && <p className={HELP}>Stopping warns players in game, waits {s.shutdownWaitS} seconds, saves the world, then closes the server.</p>}
        {error && <div className="mt-3"><ErrorPanel compact title={error.title} body={error.body} /></div>}
      </Card>

      {s.installed && !on && <ChecksCard key={`${s.id}:${checksKey}`} s={s} />}
      {s.mods.eac && (
        <Card tone={s.mods.eac.tone === 'warn' ? 'warn' : 'info'}>
          <CardHeader icon={<AlertTriangle size={18} />} title={s.mods.eac.tone === 'warn' ? 'Some mods need the anti-cheat off' : 'The anti-cheat is off'} subtitle={s.mods.eac.text} />
        </Card>
      )}

      <div className="grid gap-4 md:grid-cols-2">
        <JoinCard s={s} />
        <DifficultyCard s={s} running={state === 'running'} />
      </div>
      <ListingCard s={s} running={on} />

      <div className="grid gap-4 md:grid-cols-2">
        <PlayersCard s={s} running={state === 'running' && !!s.live?.ready} />
        <AccessCard s={s} os={os} />
      </div>

      <AdminCard s={s} running={on} />
      <AdvancedCard s={s} running={on} />

      <Card>
        <CardHeader icon={<FolderOpen size={18} />} title="Files and log" />
        <div className="flex gap-2 flex-wrap">
          <Button size="sm" icon={<FolderOpen size={14} />} onClick={() => call('servers:openFolder', s.id, 'data')}>Server's folder (worlds, mods, settings)</Button>
          <Button size="sm" icon={<FolderOpen size={14} />} onClick={() => call('servers:openFolder', s.id, 'program')}>Program folder</Button>
          {s.installed && !on && <Button size="sm" variant="ghost" icon={<Download size={14} />} loading={installingThis} disabled={!!installing} onClick={() => installServer(s.id, toast)}>Check for server updates</Button>}
          {!on && <Button size="sm" variant="ghost" icon={<Trash2 size={14} />} onClick={() => setDeleting(true)}>Remove this server</Button>}
        </div>
        {s.sharedWith.length > 0 && <p className={HELP}>The program folder is shared with {s.sharedWith.map(n => `"${n}"`).join(', ')} (same game version). An update needs all of them stopped.</p>}
        {installing === s.id && s.installed && installLines.length > 0 && <p className="text-sm text-hub-subtext mt-2" aria-live="polite">{installLines[installLines.length - 1]}</p>}
        <Details label="Server log"><LogView id={s.id} live={on} /></Details>
        <Details label="Command line"><CommandLine id={s.id} /></Details>
      </Card>
      <ConfirmDialog isOpen={deleting} title={`Remove "${s.name}" from the app?`}
        message="The app forgets this server. Its folder (worlds, mods, settings), the program and the world snapshots stay on disk, so nothing you built is lost."
        confirmLabel="Remove server" danger onConfirm={async () => { setDeleting(false); await call('servers:delete', s.id, false); refresh() }} onCancel={() => setDeleting(false)} />
    </div>
  )
}

// What would stop a start (or is worth knowing first)
function ChecksCard({ s }: { s: ServerView }) {
  const [problems, setProblems] = useState<PreStartProblem[] | null>(null)
  const load = useCallback(() => call<{ problems: PreStartProblem[] }>('servers:checks', s.id).then(r => r.success && setProblems(r.problems)), [s.id])
  useEffect(() => { void load() }, [load, s.installed, s.mods.total, s.settings.eacOn])
  if (!problems?.length) return null
  return (
    <Card tone={problemsTone(problems.map(p => p.level))}>
      <CardHeader icon={problems.some(p => p.level === 'error') ? <XCircle size={18} className="text-hub-danger" /> : <AlertTriangle size={18} className="text-hub-warn" />} title="Before you start" />
      <div className="space-y-4">
        {problems.map(p => (
          <div key={p.id} className="space-y-1" data-level={p.level}>
            <p className={`text-sm font-semibold flex items-center gap-2 flex-wrap ${p.level === 'error' ? 'text-hub-danger' : 'text-hub-warn'}`}>
              {p.level === 'error' ? <XCircle size={16} aria-hidden /> : <AlertTriangle size={16} aria-hidden />}
              <span className="text-hub-text">{p.title}</span>
              <Badge tone={p.level === 'error' ? 'danger' : 'warn'}>{p.level === 'error' ? 'Stops the start' : 'Warning'}</Badge>
            </p>
            <p className="text-sm text-hub-subtext">{p.message}</p>
            {p.details?.length ? <Details label="Which ones"><ul className="text-sm text-hub-subtext list-disc pl-5">{p.details.map(d => <li key={d}>{d}</li>)}</ul></Details> : null}
          </div>
        ))}
      </div>
    </Card>
  )
}

// "Who can find this server?": ServerVisibility, shown as it is now, changed only on a click
function ListingCard({ s, running }: { s: ServerView; running: boolean }) {
  const change = async (v: ServerVisibility) => {
    const r = await call<{ note?: string }>('servers:setGame', s.id, { visibility: v })
    if (!r.success) toast({ tone: 'danger', title: "That wasn't changed", body: r.message })
    else if (r.note) toast({ tone: 'info', title: r.note })
    useSeven.getState().refresh()
  }
  return <ServerListingCard listing={sevenDaysGame.server?.listing} value={sevenDaysVisibility(s.settings.visibility)} onChange={change}
    footnote={running ? 'A change takes effect when the server starts again.' : undefined} />
}

function JoinCard({ s }: { s: ServerView }) {
  return (
    <Card>
      <CardHeader icon={<Globe size={18} />} title="How friends join" />
      <p className="text-sm text-hub-subtext">In 7 Days to Die: <b className="text-hub-text">Join a Game</b>, then <b className="text-hub-text">Connect to IP</b>, and type your address with port <span className="font-mono text-hub-text">{s.port}</span>.{s.settings.visibility === '2' ? ' Your server is also in the public server list under its name.' : ''} On this PC or your home network, use this PC's local address. A share code fills it in for friends, with the mods they need.</p>
      {s.mods.playersNeed > 0 && <p className={`${HELP} text-hub-warn`}>Friends need {s.mods.playersNeed === 1 ? 'one of your mods' : `${s.mods.playersNeed} of your mods`} installed to join (Mods tab).</p>}
      {!s.settings.eacOn && <p className={HELP}>The anti-cheat is off: friends start the game with "Launch game without EAC" (the Play tab says how).</p>}
    </Card>
  )
}

function DifficultyCard({ s, running }: { s: ServerView; running: boolean }) {
  const [busy, setBusy] = useState(false)
  const [live, setLive] = useState<string[] | null>(null)
  const preset = s.settings.preset
  const pick = async (id: string) => {
    const p = DIFFICULTY_PRESETS.find(x => x.id === id)
    if (!p) return
    setBusy(true)
    const r = await call<{ note?: string }>('servers:setGame', s.id, { sandboxCode: p.code })
    setBusy(false)
    if (r.success) toast({ tone: 'success', title: `Difficulty: ${p.name}`, body: r.note || 'It takes effect when the server starts, also for the world you have.' })
    else toast({ tone: 'danger', title: "That wasn't changed", body: r.message })
    useSeven.getState().refresh()
  }
  const readLive = async () => {
    const r = await call<{ rules: string[] }>('sandbox:read', s.id)
    if (r.success) setLive(r.rules); else toast({ tone: 'danger', title: "The server didn't answer", body: r.message })
  }
  const rules = live ?? s.settings.rules
  return (
    <Card>
      <CardHeader icon={<Swords size={18} />} title="Difficulty" subtitle={preset === 'custom' ? 'Custom game rules (from a code).' : DIFFICULTY_PRESETS.find(p => p.id === preset)?.summary} />
      <label className={LABEL} htmlFor={`sd-diff-${s.id}`}>Pick one</label>
      <select id={`sd-diff-${s.id}`} className={FIELD} value={preset && preset !== 'custom' ? preset : ''} disabled={busy} onChange={e => pick(e.target.value)}>
        {(!preset || preset === 'custom') && <option value="">Custom rules</option>}
        {DIFFICULTY_PRESETS.map(p => <option key={p.id} value={p.id}>{p.name}: {p.blurb.split(':')[0]}</option>)}
      </select>
      <p className={HELP}>Day length, loot, XP, blood moons and the rest are in the same game rules code: change it on the Configs tab (Game rules). A change applies at the next start, also to the world you already have.</p>
      {rules.length > 0 && (
        <Details label="What differs from the normal rules">
          <ul className="text-sm text-hub-subtext list-disc pl-5">{rules.map(r => <li key={r}>{r}</li>)}</ul>
        </Details>
      )}
      {running && <Button size="sm" variant="ghost" className="mt-2" onClick={readLive}>Ask the server what it's using</Button>}
    </Card>
  )
}

function PlayersCard({ s, running }: { s: ServerView; running: boolean }) {
  const list = s.live?.players || []
  const [msg, setMsg] = useState('')
  const [confirm, setConfirm] = useState<{ kind: 'kick' | 'ban'; id: string; name: string } | null>(null)
  const announce = async () => {
    if (!msg.trim()) return
    const r = await call('admin:say', s.id, msg)
    if (r.success) { setMsg(''); toast({ tone: 'success', title: 'Sent to everyone in game' }) } else toast({ tone: 'danger', title: "It wasn't sent", body: r.message })
  }
  const save = async () => {
    const r = await call<{ saved: boolean }>('admin:save', s.id)
    toast(r.success && r.saved ? { tone: 'success', title: 'World saved' } : { tone: 'danger', title: "The server didn't confirm a save", body: r.message })
  }
  const doIt = async () => {
    if (!confirm) return
    const c = confirm
    setConfirm(null)
    const r = await call(`admin:${c.kind}`, s.id, c.id)
    if (r.success) toast({ tone: 'success', title: c.kind === 'kick' ? `${c.name} was kicked` : `${c.name} is banned` }); else toast({ tone: 'danger', title: "That didn't work", body: r.message })
    useSeven.getState().refresh()
  }
  return (
    <Card>
      <CardHeader icon={<Users size={18} />} title="Players" subtitle={running ? players(list.length) : 'The server is not running.'}
        actions={running ? <Button size="sm" variant="ghost" icon={<Save size={14} />} onClick={save}>Save now</Button> : undefined} />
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
        message={confirm?.kind === 'ban' ? "They are removed now and can't come back. The server keeps the ban in its admin list (serveradmin.xml)." : 'They are removed now and can join again.'}
        confirmLabel={confirm?.kind === 'ban' ? 'Ban' : 'Kick'} danger onConfirm={doIt} onCancel={() => setConfirm(null)} />
    </Card>
  )
}

function AccessCard({ s, os }: { s: ServerView; os: string }) {
  const [fw, setFw] = useState<{ supported: boolean; upToDate: boolean } | null>(null)
  const [busy, setBusy] = useState(false)
  useEffect(() => { hub().firewall.status('sevendays').then((r: any) => r?.success && setFw(r)).catch(() => undefined) }, [s.port, s.installDir, s.installed])
  const allow = async () => {
    setBusy(true)
    const r = await hub().firewall.allow('sevendays')
    setBusy(false)
    if (r.success) { setFw(r); toast({ tone: 'success', title: 'Windows Firewall lets the server through' }) } else toast({ tone: 'danger', title: "The firewall wasn't changed", body: r.message })
  }
  const open = s.ports.filter(p => p.public && !p.localOnly)
  return (
    <Card>
      <CardHeader icon={<Shield size={18} />} title="Getting through" subtitle={`Friends outside your home need ports ${s.port} to ${s.port + 3} (TCP ${s.port}, UDP ${s.port} to ${s.port + 3}) forwarded on your router to this PC.`} />
      {os === 'win32' && s.installed && fw?.supported && (
        fw.upToDate
          ? <p className="text-sm text-hub-success flex items-center gap-2"><CheckCircle2 size={16} aria-hidden />Windows Firewall lets the server through.</p>
          : <div className="space-y-2">
              <p className="text-sm text-hub-subtext">Windows Firewall may block the server. One admin prompt fixes it for all your 7 Days to Die servers.</p>
              <Button icon={<Flame size={16} />} loading={busy} onClick={allow}>Allow through the firewall</Button>
            </div>
      )}
      {os === 'linux' && (
        <div className="text-sm text-hub-subtext space-y-1">
          <p>If your computer has a firewall on (ufw, firewalld), open:</p>
          <ul className="font-mono text-hub-text">{open.map(p => <li key={`${p.port}/${p.protocol}`}>{p.port}/{p.protocol}</li>)}</ul>
          <Details label="Commands"><pre className="text-xs text-hub-text whitespace-pre-wrap">{open.map(p => `sudo ufw allow ${p.port}/${p.protocol}`).join('\n')}</pre></Details>
        </div>
      )}
      <p className={HELP}>Port {s.telnetPort} (TCP) is the admin console the app uses{s.webDashboard ? `, and ${s.webPort} the web dashboard` : ''}. Never forward {s.webDashboard ? 'them' : 'it'}.</p>
    </Card>
  )
}

// The admin console from other PCs and the game's web dashboard: off unless turned on
function AdminCard({ s, running }: { s: ServerView; running: boolean }) {
  const { secretsProtected } = useSeven()
  const [busy, setBusy] = useState(false)
  const set = async (patch: Record<string, unknown>) => {
    setBusy(true)
    const r = await call<{ note?: string }>('servers:update', s.id, patch)
    setBusy(false)
    if (r.success) toast({ tone: 'success', title: 'Saved', body: r.note }); else toast({ tone: 'danger', title: "That wasn't changed", body: r.message })
    useSeven.getState().refresh()
  }
  const copy = async () => {
    const r = await hub().secrets.copy('sevendays', `server/${s.id}/telnet`)
    if (r?.success) toast({ tone: 'success', title: 'Admin console password copied', body: 'It is cleared from the clipboard in 2 minutes.' })
    else toast({ tone: 'danger', title: "It wasn't copied", body: r?.message })
  }
  return (
    <Card>
      <CardHeader icon={<Terminal size={18} />} title="Admin tools" subtitle="The app talks to the server through its admin console, on this PC only. Nothing here is needed to play." />
      <div className="space-y-4">
        <Switch checked={s.remoteAdmin} disabled={busy} onChange={v => set({ remoteAdmin: v })}
          label="Admin from other PCs (telnet)"
          description={`Off: the console only listens on this PC, without a password. On: the app makes a password and keeps it${secretsProtected ? '' : ' (this computer has no password keyring, so in a file only your account can read)'}, and the console listens on your network too. Never forward port ${s.telnetPort}: telnet isn't encrypted.`} />
        {s.remoteAdmin && <Button size="sm" icon={<Copy size={14} />} onClick={copy}>Copy the console password</Button>}
        <Switch checked={s.webDashboard} disabled={busy} onChange={v => set({ webDashboard: v })}
          label="The game's web dashboard"
          description={`A page with the map and players at http://localhost:${s.webPort}. Off by default: some of its pages (who's online, server stats) answer anyone who can reach the port, without logging in. Never forward port ${s.webPort}.`} />
        {s.webDashboard && running && <Button size="sm" variant="ghost" icon={<Globe size={14} />} onClick={() => hub().shell?.openExternal?.(`http://localhost:${s.webPort}`)}>Open the dashboard</Button>}
        {running && <p className={HELP}>Changes here take effect when the server starts again.</p>}
      </div>
    </Card>
  )
}

function AdvancedCard({ s, running }: { s: ServerView; running: boolean }) {
  const [port, setPort] = useState(String(s.port))
  const [telnetPort, setTelnetPort] = useState(String(s.telnetPort))
  const [webPort, setWebPort] = useState(String(s.webPort))
  const [wait, setWait] = useState(String(s.shutdownWaitS))
  const [every, setEvery] = useState(String(s.snapshots.everyMinutes))
  const [busy, setBusy] = useState(false)
  const save = async () => {
    setBusy(true)
    const r = await call<{ note?: string }>('servers:update', s.id, {
      port: Number(port), telnetPort: Number(telnetPort), webPort: Number(webPort), shutdownWaitS: Number(wait),
      snapshots: { ...s.snapshots, everyMinutes: Number(every) },
    })
    setBusy(false)
    if (r.success) toast({ tone: 'success', title: 'Saved', body: r.note }); else toast({ tone: 'danger', title: "That wasn't saved", body: r.message })
    useSeven.getState().refresh()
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
      <CardHeader icon={<SlidersHorizontal size={18} />} title="Ports and snapshots" />
      <Details label="Change them">
        <div className="grid gap-4 md:grid-cols-3 mt-2">
          {num('sd-port', 'Game port', port, setPort, 'What friends type after the address. The server also uses the next three.')}
          {num('sd-telnet', 'Admin console port (TCP)', telnetPort, setTelnetPort, 'Change it only if something else uses it.')}
          {num('sd-web', 'Web dashboard port (TCP)', webPort, setWebPort, 'Only used when the dashboard is on.')}
          {num('sd-wait', 'Warning before stopping (seconds)', wait, setWait, '0 to 60.')}
          {num('sd-every', 'Snapshot every (minutes)', every, setEvery, 'While people play. 0: only when it stops.')}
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
