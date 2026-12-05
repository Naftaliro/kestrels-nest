// Don't Starve Together's Server tab: your servers, making one, installing the dedicated
// server (once for all of them), start, save-and-stop and restart of both worlds together,
// what would stop a start, the server token from Klei, who can join, caves, the world's
// settings (before it's made), players and the console (save, message, roll back), ports
// and the firewall, folders and logs.

import { useEffect, useState } from 'react'
import { Server, Play, Square, RotateCw, Plus, Download, Users, Shield, FolderOpen, CheckCircle2, Circle, Flame, Trash2, Globe, Home, Megaphone, AlertTriangle, XCircle, KeyRound, ExternalLink, Save, History, Mountain, Sparkles, Copy } from 'lucide-react'
import type { GameTabProps } from '../../../shared/games/ui'
import { SPOTLIGHT } from '../../../shared/games/ui'
import { Badge, Button, Card, CardHeader, Details, EmptyState, ErrorPanel, Segmented, Switch, toast, problemsTone } from '../../../core/ui/ds'
import ConfirmDialog from '../../../core/ui/components/ConfirmDialog'
import { call, copyText, hub, FIELD, LABEL, HELP } from './api'
import { useDst, stateOf, installServer } from './store'
import { serverStatus, milestones, players, ACCESS_CHOICES } from './logic'
import type { Access, PreStartProblem, ServerView } from './types'
import CreateServerDialog from './CreateServerDialog'
import { ServerListingNote } from '../../../core/ui/game/ServerListing'
import { CopyRow } from '../../../core/ui/game/ShareDialog'
import { dstGame } from '../module'

export default function ServerTab(_props: GameTabProps) {
  const { servers, loaded, selected, select, openCreate, states } = useDst()
  if (!loaded) return <div className="p-6 text-hub-subtext">Loading...</div>
  if (!servers.length) {
    return (
      <div className="p-6 max-w-5xl mx-auto">
        <EmptyState icon={<Server size={28} />} title="No Don't Starve Together server yet"
          body="Host your own world for friends, with the caves. The app downloads the free dedicated server (about 5 GB), sets up both worlds, starts and stops them together, and saves them safely."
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
            const st = serverStatus(stateOf(x, states), x.live, x.caves)
            return (
              <button key={x.id} role="tab" aria-selected={x.id === s.id} onClick={() => select(x.id)}
                className={`h-10 px-4 rounded-lg border text-sm flex items-center gap-2 ${x.id === s.id ? 'border-hub-accent bg-hub-accent/10 text-hub-text' : 'border-hub-border text-hub-subtext hover:text-hub-text'}`}>
                <span className={`w-2 h-2 rounded-full ${st.tone === 'success' ? 'bg-hub-success' : st.tone === 'warn' ? 'bg-hub-warn' : st.tone === 'danger' ? 'bg-hub-danger' : 'bg-hub-muted'}`} aria-hidden />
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
  const { states, refresh, os, installing, installLines, install, notes } = useDst()
  const state = stateOf(s, states)
  const status = serverStatus(state, s.live, s.caves)
  const [busy, setBusy] = useState<string | null>(null)
  const [error, setError] = useState<{ title: string; body: string } | null>(null)
  const [deleting, setDeleting] = useState(false)
  const [checksKey, setChecksKey] = useState(0)
  const on = state === 'running' || state === 'starting' || state === 'stopping'
  const myNotes = notes[s.id] || []

  const act = async (what: 'start' | 'stop' | 'restart') => {
    setBusy(what); setError(null)
    const r = await call<{ killed?: boolean; problems?: PreStartProblem[] }>(`servers:${what}`, s.id)
    setBusy(null)
    if (!r.success) {
      if (r.problems?.length) setChecksKey(k => k + 1)
      setError({ title: what === 'stop' ? "The server didn't stop cleanly" : "The server didn't start", body: r.message || 'Something went wrong.' })
    } else if (what !== 'start') {
      if (r.killed) toast({ tone: 'danger', title: 'A world was closed before it finished saving', body: 'The last few minutes may be lost. The snapshots on the Saves tab are there if you need them.' })
      else if (what === 'stop') toast({ tone: 'success', title: 'Saved and stopped' })
    }
    refresh()
  }

  return (
    <div className="space-y-4">
      <Card tone={status.tone === 'neutral' ? 'neutral' : status.tone === 'accent' ? 'accent' : status.tone}>
        <CardHeader level={2} icon={<Server size={20} />} title={s.name}
          subtitle={<>{s.access === 'home' ? 'Home network only' : 'Friends over the internet'} · {s.caves ? 'Surface and caves' : 'Surface only'} · up to {s.maxPlayers} players{s.pvp ? ' · PvP' : ''}{s.hasPassword ? ' · Password set' : ''}</>}
          actions={<Badge tone={status.tone} dot pulse={status.pulse}>{status.label}</Badge>} />
        <p className="text-sm text-hub-subtext">{status.detail}</p>
        <ol className="flex gap-4 mt-3 flex-wrap" aria-label="Progress">
          {milestones(state, s.live, s.caves).map(m => (
            <li key={m.label} className={`flex items-center gap-1.5 text-sm ${m.done ? 'text-hub-success' : 'text-hub-muted'}`}>
              {m.done ? <CheckCircle2 size={16} aria-hidden /> : <Circle size={16} aria-hidden />}{m.label}
            </li>
          ))}
        </ol>
        {!s.installed && !on && (
          <div className="mt-4 rounded-lg border border-hub-border p-4 space-y-3">
            <p className="text-sm text-hub-text">The Don't Starve Together server isn't on this computer yet. It's free, about 5 GB, comes from Steam (no Steam login needed), and serves all your DST servers.</p>
            <Button variant="primary" icon={<Download size={16} />} loading={installing} onClick={() => installServer(toast)}>Install the server</Button>
            {installing && installLines.length > 0 && <p className="text-sm text-hub-subtext" aria-live="polite">{installLines[installLines.length - 1]}</p>}
            <Details label="Where it goes"><p className="text-sm text-hub-subtext break-all">{install.dir}</p></Details>
          </div>
        )}
        {s.installed && (
          <div className="flex gap-2 mt-4 flex-wrap">
            {!on && <Button variant="primary" size="lg" icon={<Play size={18} />} loading={busy === 'start'} onClick={() => act('start')}>Start server</Button>}
            {on && <Button variant="danger" icon={<Square size={16} />} loading={busy === 'stop' || state === 'stopping'} disabled={state === 'stopping'} onClick={() => act('stop')}>Save and stop</Button>}
            {state === 'running' && <Button icon={<RotateCw size={16} />} loading={busy === 'restart'} onClick={() => act('restart')}>Restart</Button>}
          </div>
        )}
        {state === 'starting' && myNotes.length > 0 && <p className="text-sm text-hub-subtext mt-2" aria-live="polite">{myNotes[myNotes.length - 1]}</p>}
        {on && <p className={HELP}>Stopping saves both worlds, then closes them (a few seconds).</p>}
        {error && <div className="mt-3"><ErrorPanel compact title={error.title} body={error.body} /></div>}
      </Card>

      {s.installed && !on && <ChecksCard key={`${s.id}:${checksKey}:${s.token?.state}:${s.access}`} s={s} />}

      <div className="grid gap-4 md:grid-cols-2">
        <WhoCard s={s} running={on} />
        {s.access === 'internet' ? <TokenCard s={s} /> : <HomeCard s={s} />}
      </div>

      <WorldCard s={s} running={on} />

      <div className="grid gap-4 md:grid-cols-2">
        <PlayersCard s={s} running={state === 'running'} />
        <PortsCard s={s} os={os} />
      </div>

      <Card>
        <CardHeader icon={<FolderOpen size={18} />} title="Files and log" />
        <div className="flex gap-2 flex-wrap">
          <Button size="sm" icon={<FolderOpen size={14} />} onClick={() => call('servers:openFolder', s.id, 'cluster')}>World folder</Button>
          <Button size="sm" icon={<FolderOpen size={14} />} onClick={() => call('servers:openFolder', s.id, 'install')}>Server program folder</Button>
          {s.installed && !on && <Button size="sm" variant="ghost" icon={<Download size={14} />} loading={installing} onClick={() => installServer(toast)}>Check for server updates</Button>}
          {!on && <Button size="sm" variant="ghost" icon={<Trash2 size={14} />} onClick={() => setDeleting(true)}>Remove this server</Button>}
        </div>
        {installing && s.installed && installLines.length > 0 && <p className="text-sm text-hub-subtext mt-2" aria-live="polite">{installLines[installLines.length - 1]}</p>}
        {myNotes.length > 0 && <Details label="Before the last start"><ul className="text-sm text-hub-subtext list-disc pl-5">{myNotes.slice(-8).map((n, i) => <li key={i}>{n}</li>)}</ul></Details>}
        <Details label="Surface log"><LogView id={s.id} shard="master" live={on} /></Details>
        {s.caves && <Details label="Caves log"><LogView id={s.id} shard="caves" live={on} /></Details>}
        <Details label="Command lines"><CommandLines id={s.id} /></Details>
      </Card>
      <ConfirmDialog isOpen={deleting} title={`Remove "${s.name}"?`}
        message="The app removes this server, its world folder and its server token. Its snapshots stay on disk (Saves folder), and the server program stays for your other servers."
        confirmLabel="Remove server" danger onConfirm={async () => { setDeleting(false); const r = await call('servers:delete', s.id); if (!r.success) toast({ tone: 'danger', title: "It wasn't removed", body: r.message }); refresh() }} onCancel={() => setDeleting(false)} />
    </div>
  )
}

function ChecksCard({ s }: { s: ServerView }) {
  const [problems, setProblems] = useState<PreStartProblem[] | null>(null)
  useEffect(() => { call<{ problems: PreStartProblem[] }>('servers:checks', s.id).then(r => r.success && setProblems(r.problems)) }, [s.id])
  if (!problems?.length) return null
  return (
    <Card tone={problemsTone(problems.map(p => p.level))}>
      <CardHeader icon={<XCircle size={18} className="text-hub-danger" />} title="Before you start" />
      <div className="space-y-3">
        {problems.map(p => (
          <div key={p.id} data-level={p.level}>
            <p className="text-sm font-semibold text-hub-text flex items-center gap-2">{p.level === 'error' ? <XCircle size={16} className="text-hub-danger" aria-hidden /> : <AlertTriangle size={16} className="text-hub-warn" aria-hidden />}{p.title}</p>
            <p className="text-sm text-hub-subtext mt-1">{p.message}</p>
            {p.command && <div className="mt-2"><CopyRow label="Command" value={p.command} /></div>}
            {p.details?.length ? <ul className="text-sm text-hub-subtext list-disc pl-5 mt-1">{p.details.map(d => <li key={d}>{d}</li>)}</ul> : null}
          </div>
        ))}
      </div>
    </Card>
  )
}

function WhoCard({ s, running }: { s: ServerView; running: boolean }) {
  const [busy, setBusy] = useState(false)
  const update = async (patch: Record<string, unknown>) => {
    setBusy(true)
    const r = await call('servers:update', s.id, patch)
    setBusy(false)
    if (!r.success) toast({ tone: 'danger', title: "That wasn't changed", body: r.message })
    useDst.getState().refresh()
  }
  return (
    <Card>
      <CardHeader icon={<Users size={18} />} title="Who can join" subtitle={running ? 'Stop the server to change these.' : undefined} />
      <Segmented<Access> label="Who can join" value={s.access} onChange={v => { if (!running && !busy) void update({ access: v }) }} options={[
        { id: 'internet', label: ACCESS_CHOICES.internet.label, description: ACCESS_CHOICES.internet.help, icon: <Globe size={16} /> },
        { id: 'home', label: ACCESS_CHOICES.home.label, description: ACCESS_CHOICES.home.help, icon: <Home size={16} /> },
      ]} />
      {s.access === 'internet' && <ServerListingNote className="mt-3" listing={dstGame.server?.listing} showQuestion={false} />}
      <Switch className="mt-3" checked={s.caves} disabled={running || busy} onChange={v => update({ caves: v })} label={<span className="flex items-center gap-2"><Mountain size={14} aria-hidden />Caves</span>}
        description={s.worldExists ? 'Turning caves on for a world made without them adds them; turning them off keeps the caves world on disk.' : 'A second world under the surface. About twice the memory.'} />
    </Card>
  )
}

function TokenCard({ s }: { s: ServerView }) {
  const { tokenPage, secretsProtected, refresh } = useDst()
  const [text, setText] = useState('')
  const [busy, setBusy] = useState(false)
  const t = s.token
  const save = async () => {
    setBusy(true)
    const r = await call<{ note?: string }>('token:set', s.id, text)
    setBusy(false)
    if (r.success) { setText(''); toast({ tone: 'success', title: 'Token saved', body: r.note }) } else toast({ tone: 'danger', title: "The token wasn't saved", body: r.message })
    refresh()
  }
  return (
    <Card tone={t?.state === 'set' ? 'neutral' : 'warn'}>
      <CardHeader icon={<KeyRound size={18} />} title="Server token from Klei"
        subtitle={t?.state === 'set' ? <>Saved ({t.masked}). The app writes it for the server only while it runs.</> : t?.state === 'locked' ? "Saved, but your keyring is locked right now." : 'Needed for friends over the internet. Free, made once.'} />
      {t?.state !== 'set' && (
        <ol className="text-sm text-hub-subtext list-decimal pl-5 space-y-1 mb-3">
          <li>Open Klei's server page and sign in with the account you play on.</li>
          <li>Type a name for the server under "Add New Server", then press it.</li>
          <li>Copy the token that appears and paste it below.</li>
        </ol>
      )}
      <div className="flex gap-2 flex-wrap">
        <Button icon={<ExternalLink size={16} />} onClick={() => call('servers:openTokenPage')} title={tokenPage}>Open Klei's server page</Button>
        {t?.state === 'set' && <Button variant="ghost" onClick={async () => { await call('token:remove', s.id); refresh() }}>Remove token</Button>}
      </div>
      <form className="flex gap-2 mt-3" onSubmit={e => { e.preventDefault(); void save() }}>
        <input className={FIELD} type="password" aria-label="Paste the server token" placeholder={t?.state === 'set' ? 'Paste a new token to replace it' : 'Paste the token here'} value={text} onChange={e => setText(e.target.value)} autoComplete="off" spellCheck={false} />
        <Button type="submit" variant="primary" loading={busy} disabled={!text.trim()}>Save</Button>
      </form>
      <p className={HELP}>The token is like a password: it's kept with the app's secrets{secretsProtected ? ', protected by your system' : ' in a file only your account can read'}, and never put in share codes, snapshots or diagnostics.</p>
    </Card>
  )
}

function HomeCard({ s }: { s: ServerView }) {
  return (
    <Card>
      <CardHeader icon={<Home size={18} />} title="Joining at home" />
      <p className="text-sm text-hub-subtext">In the game: <b className="text-hub-text">Browse Games</b>, then the <b className="text-hub-text">LAN</b> filter. Friends have to be on the same network as this PC. No token is needed.</p>
      <p className={HELP}>Home-network servers don't appear online and can't be joined from outside, by design. Switch "Who can join" to the internet for that.</p>
      {s.localOnly && <p className={HELP}>This server only listens on this PC (for testing).</p>}
    </Card>
  )
}

function WorldCard({ s, running }: { s: ServerView; running: boolean }) {
  const { playstyles, worldSettings, refresh } = useDst()
  const [world, setWorld] = useState(s.world)
  const [busy, setBusy] = useState<string | null>(null)
  const [renew, setRenew] = useState(false)
  useEffect(() => setWorld(s.world), [s.world])
  const shown = s.worldExists ? (s.worldNow || s.world) : world
  const style = playstyles.find(p => p.id === shown.playstyle)
  const save = async () => {
    setBusy('save')
    const r = await call('servers:update', s.id, { world })
    setBusy(null)
    if (r.success) toast({ tone: 'success', title: 'World settings saved', body: 'They are used when the server makes the world.' }); else toast({ tone: 'danger', title: "They weren't saved", body: r.message })
    refresh()
  }
  const newWorld = async () => {
    setRenew(false); setBusy('new')
    const r = await call<{ snapshotId?: string }>('world:new', s.id)
    setBusy(null)
    if (r.success) toast({ tone: 'success', title: 'Ready for a new world', body: `The next start makes a fresh world.${r.snapshotId ? ' The old one is kept on the Saves tab.' : ''}` }); else toast({ tone: 'danger', title: 'That didn\'t work', body: r.message })
    refresh()
  }
  const changed = JSON.stringify(world) !== JSON.stringify(s.world)
  return (
    <Card>
      <CardHeader icon={<Sparkles size={18} />} title="World" subtitle={s.worldExists ? `${style?.label || shown.playstyle} world. Its settings are set: they count when a world is made.` : 'Made the first time the server starts, with these settings.'} />
      {s.worldExists ? (
        <>
          <p className="text-sm text-hub-subtext">{style?.help}</p>
          {Object.keys(shown.settings).length > 0 && (
            <ul className="text-sm text-hub-subtext mt-2 grid md:grid-cols-2 gap-x-4">
              {Object.entries(shown.settings).map(([k, v]) => {
                const w = worldSettings.find(x => x.key === k)
                return <li key={k}>{w?.label || k}: <b className="text-hub-text">{w?.choices.find(c => c.value === v)?.label || v}</b></li>
              })}
            </ul>
          )}
          <Button className="mt-3" variant="ghost" icon={<RotateCw size={16} />} disabled={running} loading={busy === 'new'} onClick={() => setRenew(true)}>Make a new world</Button>
          {running && <p className={HELP}>Stop the server first to make a new world.</p>}
        </>
      ) : (
        <>
          <label className={LABEL} htmlFor={`dst-style-${s.id}`}>World style</label>
          <select id={`dst-style-${s.id}`} className={FIELD} value={world.playstyle} disabled={running} onChange={e => setWorld({ ...world, playstyle: e.target.value })}>
            {playstyles.map(p => <option key={p.id} value={p.id}>{p.label}</option>)}
          </select>
          <p className={HELP}>{playstyles.find(p => p.id === world.playstyle)?.help}</p>
          <Details label="More world settings">
            <div className="grid gap-3 md:grid-cols-2 mt-2">
              {worldSettings.map(w => (
                <div key={w.key}>
                  <label className={LABEL} htmlFor={`dst-ws-${w.key}`}>{w.label}</label>
                  <select id={`dst-ws-${w.key}`} className={FIELD} disabled={running} value={world.settings[w.key] ?? ''}
                    onChange={e => { const settings = { ...world.settings }; if (e.target.value) settings[w.key] = e.target.value; else delete settings[w.key]; setWorld({ ...world, settings }) }}>
                    <option value="">As the world style says</option>
                    {w.choices.map(c => <option key={c.value} value={c.value}>{c.label}</option>)}
                  </select>
                </div>
              ))}
            </div>
          </Details>
          <Button className="mt-3" variant="primary" disabled={!changed || running} loading={busy === 'save'} onClick={save}>Save world settings</Button>
        </>
      )}
      <ConfirmDialog isOpen={renew} title="Make a new world?" message="The next start makes a brand-new world with the settings you pick. The current world is kept as a snapshot on the Saves tab, so you can go back to it." confirmLabel="Make a new world" onConfirm={newWorld} onCancel={() => setRenew(false)} />
    </Card>
  )
}

function PlayersCard({ s, running }: { s: ServerView; running: boolean }) {
  const list = s.live?.players || []
  const [msg, setMsg] = useState('')
  const [back, setBack] = useState(false)
  const send = async (kind: string, arg?: unknown, done?: string) => {
    const r = await call('servers:console', s.id, kind, arg)
    if (r.success) { if (kind === 'announce') setMsg(''); toast({ tone: 'success', title: done || 'Done' }) } else toast({ tone: 'danger', title: "That didn't work", body: r.message })
  }
  return (
    <Card>
      <CardHeader icon={<Users size={18} />} title="Players" subtitle={running ? players(list.length) : 'The server is stopped.'} />
      {running && list.length > 0 && <ul className="divide-y divide-hub-border">{list.map(p => <li key={p.id || p.name} className="py-2 text-sm text-hub-text">{p.name}</li>)}</ul>}
      {running && (
        <>
          <form className="flex gap-2 mt-3" onSubmit={e => { e.preventDefault(); if (msg.trim()) void send('announce', msg, 'Sent to everyone in game') }}>
            <input className={FIELD} aria-label="Message to everyone in game" placeholder="Message to everyone in game" maxLength={200} value={msg} onChange={e => setMsg(e.target.value)} />
            <Button type="submit" icon={<Megaphone size={16} />} disabled={!msg.trim()}>Send</Button>
          </form>
          <div className="flex gap-2 mt-3 flex-wrap">
            <Button size="sm" icon={<Save size={14} />} onClick={() => send('save', undefined, 'Both worlds saved')}>Save now</Button>
            <Button size="sm" variant="ghost" icon={<History size={14} />} onClick={() => setBack(true)}>Roll back a day</Button>
          </div>
        </>
      )}
      <ConfirmDialog isOpen={back} title="Roll back to the last save?" message="The game goes back to its previous daily save (about one in-game day). Everyone online is taken along; what happened since is lost." confirmLabel="Roll back" danger onConfirm={() => { setBack(false); void send('rollback', 1, 'Rolling back') }} onCancel={() => setBack(false)} />
    </Card>
  )
}

function PortsCard({ s, os }: { s: ServerView; os: string }) {
  const [fw, setFw] = useState<{ supported: boolean; upToDate: boolean } | null>(null)
  const [busy, setBusy] = useState(false)
  useEffect(() => { hub().firewall?.status('dst').then((r: any) => r?.success && setFw(r)).catch(() => undefined) }, [s.ports.master, s.installed])
  const allow = async () => {
    setBusy(true)
    const r = await hub().firewall.allow('dst')
    setBusy(false)
    if (r.success) { setFw(r); toast({ tone: 'success', title: 'Windows Firewall lets the server through' }) } else toast({ tone: 'danger', title: "The firewall wasn't changed", body: r.message })
  }
  const open = s.portList.filter(p => p.public && !p.localOnly)
  return (
    <Card>
      <CardHeader icon={<Shield size={18} />} title="Getting through" subtitle={s.access === 'home' ? 'Home-network servers need nothing forwarded.' : `Friends outside your home need UDP ${open.map(p => p.port).join(', ')} forwarded on your router to this PC.`} />
      {os === 'win32' && s.installed && fw?.supported && (
        fw.upToDate
          ? <p className="text-sm text-hub-success flex items-center gap-2"><CheckCircle2 size={16} aria-hidden />Windows Firewall lets the server through.</p>
          : <div className="space-y-2">
              <p className="text-sm text-hub-subtext">Windows Firewall may block the server. One admin prompt fixes it for all your DST servers.</p>
              <Button icon={<Flame size={16} />} loading={busy} onClick={allow}>Allow through the firewall</Button>
            </div>
      )}
      {os === 'linux' && (
        <Details label="If this computer has a firewall (ufw, firewalld)"><pre className="text-xs text-hub-text whitespace-pre-wrap">{open.map(p => `sudo ufw allow ${p.port}/udp`).join('\n')}</pre></Details>
      )}
      <p className={HELP}>Port {s.ports.shard} links the two worlds on this PC only: never forward it.</p>
    </Card>
  )
}

function LogView({ id, shard, live }: { id: string; shard: 'master' | 'caves'; live: boolean }) {
  const [lines, setLines] = useState<string[]>([])
  useEffect(() => {
    let alive = true
    const load = () => call<{ lines: string[] }>('servers:log', id, shard, 200).then(r => { if (alive && r.success) setLines(r.lines) })
    void load()
    const t = live ? setInterval(load, 3000) : null
    return () => { alive = false; if (t) clearInterval(t) }
  }, [id, shard, live])
  return <pre className="console-output max-h-80 overflow-auto text-xs bg-hub-base rounded-lg p-3 text-hub-subtext whitespace-pre-wrap">{lines.length ? lines.join('\n') : 'No log yet: start the server.'}</pre>
}

function CommandLines({ id }: { id: string }) {
  const [c, setC] = useState<{ lines?: Array<{ shard: string; exe: string; args: string[] }>; problem?: string } | null>(null)
  useEffect(() => { call<{ lines?: Array<{ shard: string; exe: string; args: string[] }>; problem?: string }>('servers:commandLine', id).then(setC) }, [id])
  if (!c) return null
  return (
    <div className="text-xs space-y-2">
      {c.problem && <p className="text-hub-warn">{c.problem}</p>}
      {c.lines?.map(l => {
        const text = [l.exe, ...l.args].map(a => (/\s/.test(a) ? `"${a}"` : a)).join(' ')
        return (
          <div key={l.shard}>
            <p className="text-hub-subtext mb-1">{l.shard === 'master' ? 'Surface' : 'Caves'}</p>
            <pre className="bg-hub-base rounded-lg p-3 text-hub-subtext whitespace-pre-wrap break-all">{text}</pre>
            <Button size="sm" variant="ghost" icon={<Copy size={14} />} onClick={() => copyText(text)}>Copy</Button>
          </div>
        )
      })}
    </div>
  )
}
