// Valheim's Server tab: your servers, making one, installing the dedicated server, start and
// stop, whether friends can join yet (and the crossplay join code), who's online, the admin /
// ban / allow lists, and the firewall.

import { useEffect, useState } from 'react'
import { Server, Play, Square, RotateCw, Plus, Download, Copy, Users, Shield, KeyRound, FolderOpen, CheckCircle2, Circle, Flame, Trash2, Globe } from 'lucide-react'
import type { GameTabProps } from '../../../shared/games/ui'
import { SPOTLIGHT } from '../../../shared/games/ui'
import { Badge, Button, Card, CardHeader, Details, EmptyState, ErrorPanel, toast, LogBox } from '../../../core/ui/ds'
import ConfirmDialog from '../../../core/ui/components/ConfirmDialog'
import { call, copyText, hub, FIELD, HELP } from './api'
import { useVh, stateOf } from './store'
import { serverStatus, milestones, players, ago } from './logic'
import type { ServerView } from './types'
import CreateServerDialog from './CreateServerDialog'
import { downloadGbFor } from '../../../shared/steam/serverTemplate'
import { VALHEIM_SERVER_TEMPLATE } from '../shared/serverTemplate'
import { ServerListingCard } from '../../../core/ui/game/ServerListing'
import type { ServerVisibility } from '../../../shared/games/types'
import { valheimGame } from '../module'
import { valheimFriendsJoin, valheimPublic, valheimVisibility } from '../shared/listing'
import { RouterPortsSection } from '../../../core/ui/components/RouterPorts'

export default function ServerTab(_props: GameTabProps) {
  const { servers, loaded, selected, select, openCreate, states } = useVh()
  if (!loaded) return <div className="p-6 text-hub-subtext">Loading...</div>
  if (!servers.length) {
    return (
      <div className="p-6 max-w-5xl">
        <EmptyState icon={<Server size={28} />} title="No Valheim server yet"
          body="Host one for your friends. It takes about a minute to set up. The app downloads the free Valheim server, starts it, backs up the world and tells you when friends can join."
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
  const { states, refresh, os } = useVh()
  const state = stateOf(s, states)
  const [busy, setBusy] = useState<string | null>(null)
  // a restart goes through "stopping": say what's really happening
  const status = busy === 'restart' && (state === 'stopping' || state === 'stopped')
    ? { ...serverStatus(state, s.live), label: 'Restarting', tone: 'warn' as const, detail: 'Saving the world, then starting it again.', pulse: true }
    : serverStatus(state, s.live)
  const [error, setError] = useState<{ title: string; body: string } | null>(null)
  const [deleting, setDeleting] = useState(false)

  const act = async (what: 'start' | 'stop' | 'restart') => {
    setBusy(what); setError(null)
    const r = await call(`servers:${what}`, s.id)
    setBusy(null)
    if (!r.success) setError({ title: what === 'stop' ? "The server didn't stop cleanly" : "The server didn't start", body: r.message || 'Something went wrong.' })
    // the same word as the other games' servers when a stop is done
    else if (what === 'stop') toast({ tone: 'success', title: 'Saved and stopped' })
    refresh()
  }
  const on = state === 'running' || state === 'starting' || state === 'stopping'

  return (
    <div className="space-y-4">
      <Card tone={status.tone === 'neutral' ? 'neutral' : status.tone === 'accent' ? 'accent' : status.tone}>
        <CardHeader level={2} icon={<Server size={20} />} title={s.name}
          subtitle={<>World <b className="text-hub-text">{s.world}</b>{s.crossplay ? ' · Crossplay on' : ' · Steam only'}{s.modded ? ' · With mods' : ''}</>}
          actions={<Badge tone={status.tone} dot pulse={status.pulse}>{status.label}</Badge>} />
        <p className="text-sm text-hub-subtext">{status.detail}</p>
        <ol className="flex gap-4 mt-3 flex-wrap" aria-label="Progress">
          {milestones(state, s.live).map(m => (
            <li key={m.label} className={`flex items-center gap-1.5 text-sm ${m.done ? 'text-hub-success' : 'text-hub-muted'}`}>
              {m.done ? <CheckCircle2 size={16} aria-hidden /> : <Circle size={16} aria-hidden />}{m.label}
            </li>
          ))}
        </ol>
        {!s.installed && !on && <InstallServer s={s} />}
        {s.installed && (
          <div className="flex gap-2 mt-4 flex-wrap">
            {!on && <Button variant="primary" size="lg" icon={<Play size={18} />} loading={busy === 'start'} onClick={() => act('start')}>Start server</Button>}
            {on && <Button variant="danger" icon={<Square size={16} />} loading={busy === 'stop' || state === 'stopping'} disabled={state === 'stopping'} onClick={() => act('stop')}>Stop</Button>}
            {state === 'running' && <Button icon={<RotateCw size={16} />} loading={busy === 'restart'} onClick={() => act('restart')}>Restart</Button>}
          </div>
        )}
        {error && <div className="mt-3"><ErrorPanel compact title={error.title} body={error.body} /></div>}
      </Card>

      {(state === 'running' || state === 'starting') && <JoinCard s={s} />}
      <ListingCard s={s} running={on} />

      <div className="grid gap-4 md:grid-cols-2">
        <PlayersCard s={s} running={on} />
        <AccessCard s={s} os={os} />
      </div>
      <ListsCard s={s} />

      <Card>
        <CardHeader icon={<FolderOpen size={18} />} title="Files and log" />
        <div className="flex gap-2 flex-wrap">
          <Button size="sm" icon={<FolderOpen size={14} />} onClick={() => call('servers:openFolder', s.id, 'save')}>World folder</Button>
          <Button size="sm" icon={<FolderOpen size={14} />} onClick={() => call('servers:openFolder', s.id, 'install')}>Server folder</Button>
          {s.installed && !on && <Button size="sm" variant="ghost" icon={<Download size={14} />} onClick={() => installNow(s.installDir)}>Check for server updates</Button>}
          {!on && <Button size="sm" variant="ghost" icon={<Trash2 size={14} />} onClick={() => setDeleting(true)}>Delete this server</Button>}
        </div>
        <Details label="Server log"><LogView id={s.id} live={on} /></Details>
        <Details label="Command line"><CommandLine id={s.id} /></Details>
      </Card>
      <ConfirmDialog isOpen={deleting} title={`Delete "${s.name}"?`}
        message="Its settings and mod list go. The world and its backups stay in the app's data folder, so nothing you built is lost."
        confirmLabel="Delete server" danger onConfirm={async () => { setDeleting(false); await call('servers:delete', s.id, false); refresh() }} onCancel={() => setDeleting(false)} />
    </div>
  )
}

async function installNow(dir?: string) {
  const st = useVh.getState()
  st.setInstalling(true)
  const r = await call('servers:install', dir)
  st.setInstalling(false)
  if (r.success) toast({ tone: 'success', title: 'The Valheim server is installed' })
  else toast({ tone: 'danger', title: "The server didn't install", body: r.message })
  st.refresh()
}

function InstallServer({ s }: { s: ServerView }) {
  const { installing, installLines } = useVh()
  return (
    <div className="mt-4 rounded-lg border border-hub-border p-4 space-y-3">
      <p className="text-sm text-hub-text">The Valheim server isn't on this computer yet. It's free, about {downloadGbFor(VALHEIM_SERVER_TEMPLATE, hub().platform.os)} GB, and comes from Steam (no Steam login needed).</p>
      <Button variant="primary" icon={<Download size={16} />} loading={installing} onClick={() => installNow(s.installDir)}>Install the server</Button>
      {installLines.length > 0 && <p className="text-sm text-hub-subtext" aria-live="polite">{installLines[installLines.length - 1]}</p>}
      <Details label="Where it goes"><p className="text-sm text-hub-subtext break-all">{s.installDir}</p></Details>
    </div>
  )
}

// "Who can find this server?" for a server that exists: shows what it is now, changes only on a click
function ListingCard({ s, running }: { s: ServerView; running: boolean }) {
  const change = async (v: ServerVisibility) => {
    if (v === 'everyone' && !s.hasPassword) { toast({ tone: 'warn', title: 'Set a password first', body: 'Valheim only lists servers with a password of 5 or more characters (Configs tab, Server settings).' }); return }
    const r = await call<{ note?: string }>('servers:update', s.id, { public: valheimPublic(v) })
    if (!r.success) toast({ tone: 'danger', title: "That wasn't changed", body: r.message })
    else if (r.note) toast({ tone: 'info', title: r.note })
    useVh.getState().refresh()
  }
  return <ServerListingCard listing={valheimGame.server?.listing} value={valheimVisibility(s)} onChange={change} friendsJoin={valheimFriendsJoin(s.crossplay)}
    footnote={running ? 'A change takes effect when the server starts again.' : undefined} />
}

function JoinCard({ s }: { s: ServerView }) {
  const code = s.live?.joinCode
  if (!s.crossplay) {
    return (
      <Card>
        <CardHeader icon={<Globe size={18} />} title="How friends join" />
        <p className="text-sm text-hub-subtext">In Valheim: <b className="text-hub-text">Join game</b> &gt; <b className="text-hub-text">Add server</b>, then your public address with port <b className="text-hub-text">{s.port}</b> (for example 203.0.113.5:{s.port}). Friends outside your home need the ports opened on your router (below). Share codes fill this in for them.</p>
      </Card>
    )
  }
  return (
    <Card tone={code ? 'success' : 'neutral'}>
      <CardHeader icon={<KeyRound size={18} />} title="Join code" subtitle="Friends type this in Valheim: Join game > Add server. It can change when the server restarts: check it here." />
      {code ? (
        <div className="flex items-center gap-3 flex-wrap">
          <span className="font-mono text-3xl tracking-[0.3em] text-hub-text" aria-label={`Join code ${code.split('').join(' ')}`}>{code}</span>
          <Button icon={<Copy size={16} />} onClick={async () => toast({ tone: (await copyText(code)) ? 'success' : 'danger', title: 'Join code copied' })}>Copy</Button>
        </div>
      ) : <p className="text-sm text-hub-subtext">The code shows up here once the server has signed in (usually within a minute of starting).</p>}
    </Card>
  )
}

function PlayersCard({ s, running }: { s: ServerView; running: boolean }) {
  const list = s.live?.players || []
  return (
    <Card>
      <CardHeader icon={<Users size={18} />} title="Players" subtitle={running ? players(s.live?.playerCount ?? list.length) : 'The server is stopped.'} />
      {running && list.length > 0 && (
        <ul className="divide-y divide-hub-border">
          {list.map(p => (
            <li key={p.id} className="py-2 flex items-center gap-2 text-sm">
              <span className="text-hub-text flex-1">{p.name || 'Joining...'}</span>
              <span className="text-hub-subtext">{ago(p.connectedAt)}</span>
            </li>
          ))}
        </ul>
      )}
      {s.live?.lastSaveAt && <p className={HELP}>World last saved {ago(s.live.lastSaveAt)}.</p>}
    </Card>
  )
}

function AccessCard({ s, os }: { s: ServerView; os: string }) {
  const [fw, setFw] = useState<{ supported: boolean; upToDate: boolean; readable: boolean } | null>(null)
  const [busy, setBusy] = useState(false)
  useEffect(() => { hub().firewall.status('valheim').then((r: any) => r.success && setFw(r)).catch(() => undefined) }, [s.port, s.installDir])
  const allow = async () => {
    setBusy(true)
    const r = await hub().firewall.allow('valheim')
    setBusy(false)
    if (r.success) { setFw(r); toast({ tone: 'success', title: 'Windows Firewall lets the server through' }) } else toast({ tone: 'danger', title: "The firewall wasn't changed", body: r.message })
  }
  return (
    <Card>
      <CardHeader icon={<Shield size={18} />} title="Getting through" subtitle={s.crossplay ? "Crossplay needs no open ports: friends connect through Valheim's relay." : `Friends outside your home need UDP ${s.port} and ${s.port + 1} open on your router.`} />
      {os === 'win32' && fw?.supported && (
        fw.upToDate
          ? <p className="text-sm text-hub-success flex items-center gap-2"><CheckCircle2 size={16} aria-hidden />Windows Firewall lets the server through.</p>
          : <div className="space-y-2">
              <p className="text-sm text-hub-subtext">Windows Firewall may block the server. One admin prompt fixes it for all your Valheim servers.</p>
              <Button icon={<Flame size={16} />} loading={busy} onClick={allow}>Allow through the firewall</Button>
            </div>
      )}
      {os === 'linux' && !s.crossplay && (
        <div className="text-sm text-hub-subtext space-y-1">
          <p>If your computer has a firewall on (ufw, firewalld), open:</p>
          <ul className="font-mono text-hub-text">{s.ports.map(p => <li key={p.port}>{p.port}/{p.protocol}</li>)}</ul>
          <Details label="Commands"><pre className="text-xs text-hub-text whitespace-pre-wrap">{`sudo ufw allow ${s.port}:${s.port + 1}/udp\n# or\nsudo firewall-cmd --add-port=${s.port}-${s.port + 1}/udp --permanent && sudo firewall-cmd --reload`}</pre></Details>
        </div>
      )}
      {!s.crossplay && <RouterPortsSection gameId="valheim" gameName="Valheim" />}
    </Card>
  )
}

const LIST_INFO = {
  admin: { title: 'Admins', help: 'Can kick, ban and use admin commands in game (F5 console).' },
  ban: { title: 'Banned', help: "Can't join." },
  allow: { title: 'Allowed only', help: 'When this has anyone in it, only these players can join.' },
} as const

function ListsCard({ s }: { s: ServerView }) {
  const [lists, setLists] = useState<Record<'admin' | 'ban' | 'allow', string[]> | null>(null)
  const [adding, setAdding] = useState<Record<string, string>>({})
  const load = () => call<{ admin: string[]; ban: string[]; allow: string[] }>('lists:get', s.id).then(r => r.success && setLists({ admin: r.admin, ban: r.ban, allow: r.allow }))
  useEffect(() => { void load() }, [s.id])
  const save = async (kind: 'admin' | 'ban' | 'allow', ids: string[]) => {
    const r = await call('lists:set', s.id, kind, ids)
    if (!r.success) toast({ tone: 'danger', title: "That wasn't saved", body: r.message })
    else { setAdding({ ...adding, [kind]: '' }); load() }
  }
  if (!lists) return null
  return (
    <Card>
      <CardHeader icon={<Shield size={18} />} title="Admins, bans and who may join"
        subtitle="Use the player's Steam id (17 digits, from their Steam profile link) or the id the server log shows (Steam_..., PlayFab_..., Xbox_...). Changes count right away." />
      <div className="grid gap-4 md:grid-cols-3">
        {(['admin', 'ban', 'allow'] as const).map(kind => (
          <div key={kind}>
            <h4 className="text-sm font-semibold text-hub-text">{LIST_INFO[kind].title}</h4>
            <p className={HELP}>{LIST_INFO[kind].help}</p>
            <ul className="mt-2 space-y-1">
              {lists[kind].map(id => (
                <li key={id} className="flex items-center gap-2 text-sm">
                  <span className="font-mono text-hub-text truncate flex-1" title={id}>{id}</span>
                  <Button size="sm" variant="ghost" aria-label={`Remove ${id}`} onClick={() => save(kind, lists[kind].filter(x => x !== id))}>Remove</Button>
                </li>
              ))}
              {!lists[kind].length && <li className="text-sm text-hub-muted">Nobody</li>}
            </ul>
            <form className="flex gap-2 mt-2" onSubmit={e => { e.preventDefault(); if (adding[kind]?.trim()) save(kind, [...lists[kind], adding[kind].trim()]) }}>
              <input className={FIELD} aria-label={`Add to ${LIST_INFO[kind].title}`} placeholder="76561198..." value={adding[kind] || ''} onChange={e => setAdding({ ...adding, [kind]: e.target.value })} />
              <Button type="submit" size="md">Add</Button>
            </form>
          </div>
        ))}
      </div>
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
  const [c, setC] = useState<{ exe?: string; args?: string[]; problem?: string | null } | null>(null)
  useEffect(() => { call<{ exe?: string; args?: string[]; problem?: string | null }>('servers:commandLine', id).then(setC) }, [id])
  if (!c) return null
  return (
    <div className="text-xs space-y-2">
      {c.problem && <p className="text-hub-warn">{c.problem}</p>}
      {c.exe && <pre className="bg-hub-base rounded-lg p-3 text-hub-subtext whitespace-pre-wrap break-all">{[c.exe, ...(c.args || [])].map(a => (/\s/.test(a) ? `"${a}"` : a)).join(' ')}</pre>}
    </div>
  )
}
