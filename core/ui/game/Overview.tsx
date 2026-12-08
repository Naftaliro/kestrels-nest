// A game's Overview: everything at a glance and the next thing to do. Whether it's installed
// (and how to get it), your servers and whether they're running, your last backup, sharing,
// what works on this OS and its known limits, and for a game that isn't built yet, what's coming. Games add their
// own cards after these (GameUi.OverviewCards: Project Zomboid shows each server's mods).

import { useEffect, useState, type ReactNode } from 'react'
import { Play, Server, Link2, Share2, Archive, FolderOpen, Hourglass, Monitor, ExternalLink, Plus, Info, Wand2 } from 'lucide-react'
import type { Capability, GameDescriptor, GameSummary, HostPlatform, KnownLimit } from '../../../shared/games/types'
import type { GameTab, GameTabProps, GameUi } from '../../../shared/games/ui'
import { SPOTLIGHT } from '../../../shared/games/ui'
import { capabilitySupport, tabsFor, TAB_LABELS, supportLevel, limitGroups, fixOfLimit, type LimitGroup } from '../../../games/index'
import { hostPlatform, OS_NAMES } from '../art'
import { cardInfo, timeAgo } from '../library/libraryState'
import { GameBanner } from '../library/GameArt'
import { openOnSteam } from '../library/LibraryHome'
import { Badge, Button, Card, CardHeader, EmptyState, Details, type Tone } from '../ds'
import { StatusBadges } from '../library/StatusBadges'
import { OurFixBadge } from '../components/OurFix'
import { useShell } from '../store'
import ErrorBoundary from '../components/ErrorBoundary'
import { RecommendedServers } from './RecommendedServers'

type ServerRow = { id: string; name: string; state: 'stopped' | 'starting' | 'running' | 'stopping' | 'crashed' | string }

const STATE: Record<string, { label: string; tone: Tone; pulse?: boolean }> = {
  running: { label: 'Running', tone: 'success' },
  starting: { label: 'Starting', tone: 'warn', pulse: true },
  stopping: { label: 'Stopping', tone: 'warn', pulse: true },
  crashed: { label: 'Stopped unexpectedly', tone: 'danger' },
  stopped: { label: 'Stopped', tone: 'neutral' },
}

const LEVEL_WORDS: Record<string, string> = {
  native: 'Works', proton: 'Works through Proton', 'via-wine': 'Planned (through Wine)', planned: 'Planned', unsupported: "Doesn't work here",
}

export interface OverviewProps extends GameTabProps {
  ui?: GameUi
  openTab: (tab: GameTab) => void
  createServer: () => void
  openShare: () => void
}

function usable(game: GameDescriptor, cap: Capability) {
  return game.capabilities.includes(cap) && capabilitySupport(game, hostPlatform(), cap).usable
}

export default function Overview(props: OverviewProps) {
  const { game, summary, ui, openTab, createServer, openShare, nav } = props
  const os = hostPlatform()
  const info = cardInfo(game, summary, os, useShell(s => s.servers[game.id]))
  const ready = game.status === 'ready'
  const Extra = ready ? ui?.OverviewCards : undefined
  const Offer = ready ? ui?.ImportOffer : undefined
  // bumped when an import brings servers and backups in (or takes them out): the cards read again
  const [rev, setRev] = useState(0)

  return (
    <div className="h-full overflow-y-auto">
      <div className="max-w-5xl p-6 max-[1279px]:p-4 space-y-4">
        <Hero game={game} summary={summary} info={info} openTab={openTab} createServer={createServer} />
        <div className="grid gap-4 grid-cols-1 lg:grid-cols-2 items-start">
          {Offer && <ErrorBoundary><Offer where="overview" onChanged={() => setRev(r => r + 1)} /></ErrorBoundary>}
          {ready && usable(game, 'server') && <ServersCard key={`s${rev}`} game={game} openTab={openTab} createServer={createServer} ui={ui} />}
          {ready && usable(game, 'saves') && <BackupsCard key={`b${rev}`} game={game} openTab={openTab} servers={usable(game, 'server')} />}
          {ready && game.capabilities.includes('share') && <ShareCard openShare={openShare} openJoin={() => nav.openJoin?.()} servers={usable(game, 'server')} />}
          {!ready && <RoadmapCard game={game} />}
          <RecommendedServers game={game} />
          {ready && game.wand && os === 'win32' && <WandCard game={game} url={game.wand} />}
          {Extra && <ErrorBoundary key={`x${rev}`}><Extra {...props} /></ErrorBoundary>}
          <OsCard game={game} summary={summary} serverOnly={info.serverOnly} openTab={openTab} />
        </div>
      </div>
    </div>
  )
}

function Hero({ game, summary, info, openTab, createServer }: {
  game: GameDescriptor; summary?: GameSummary; info: ReturnType<typeof cardInfo>; openTab: (t: GameTab) => void; createServer: () => void
}) {
  const ready = game.status === 'ready'
  let line: ReactNode
  let actions: ReactNode = null
  if (info.state === 'unsupported') {
    line = `${game.name} doesn't run on ${OS_NAMES[hostPlatform()]} yet. The card below says what's missing.`
  } else if (info.serverOnly && ready) {
    // a headless box, or a PC that hosts for friends without the game on it
    line = `Only the ${game.name} dedicated server is on this computer, not the game. That's all you need to host; to play here too, get the game on Steam.`
    actions = (
      <>
        {usable(game, 'server') && <Button variant="primary" size="lg" icon={<Server size={18} />} onClick={() => openTab('server')}>Open the server</Button>}
        {game.steamAppId && <Button variant="ghost" onClick={() => openOnSteam(game)}>Get the game on Steam</Button>}
      </>
    )
  } else if (!info.installed && info.state !== 'checking' && (ready || game.steamAppId)) {
    line = `${game.name} isn't installed on this computer. Get it from Steam, then come back: it's found by itself.`
    if (!game.steamAppId) line = `${game.name} isn't installed on this computer. Hosting doesn't need it; to play, get it from its makers.`
    if (game.getGame && !game.steamAppId) actions = <Button variant="primary" size="lg" icon={<ExternalLink size={16} />} onClick={() => window.hub.shell.openExternal(game.getGame!.url)}>{game.getGame.label}</Button>
    if (game.steamAppId) {
      actions = (
        <>
          <Button variant="primary" size="lg" onClick={() => openOnSteam(game)}>Get it on Steam</Button>
          <Button variant="ghost" icon={<ExternalLink size={16} />} onClick={() => openOnSteam(game, true)}>Store page in the browser</Button>
        </>
      )
    }
  } else if (!ready) {
    line = `We're building ${game.name} support. Here's what's coming.`
    if (game.getGame && !game.steamAppId) actions = <Button variant="ghost" icon={<ExternalLink size={16} />} onClick={() => window.hub.shell.openExternal(game.getGame!.url)}>{game.getGame.label}</Button>
  } else {
    line = game.art.tagline || 'Servers, mods and configs, in one place.'
    actions = (
      <>
        {usable(game, 'launch') && <Button variant="primary" size="lg" icon={<Play size={18} />} onClick={() => openTab('launch')}>Play</Button>}
        {usable(game, 'server') && <Button size="lg" icon={<Server size={18} />} onClick={() => openTab('server')}>Host a server</Button>}
      </>
    )
  }
  return (
    <Card padding="none" className="overflow-hidden flex max-[1023px]:flex-col">
      <div className="w-[42%] max-[1023px]:w-full aspect-[460/215] flex-shrink-0 bg-hub-mantle">
        <GameBanner game={game} installed={info.installed} />
      </div>
      <div className="flex-1 p-5 flex flex-col gap-3 min-w-0">
        <div className="flex items-center gap-2 flex-wrap">
          <StatusBadges info={info} />
          {summary?.install?.proton && <Badge tone="info">Through Proton</Badge>}
        </div>
        <p className="text-base text-hub-subtext">{line}</p>
        {actions && <div className="flex items-center gap-3 flex-wrap mt-auto">{actions}</div>}
      </div>
    </Card>
  )
}

function ServersCard({ game, openTab, createServer, ui }: { game: GameDescriptor; openTab: (t: GameTab) => void; createServer: () => void; ui?: GameUi }) {
  const [servers, setServers] = useState<ServerRow[] | null>(null)
  useEffect(() => {
    let alive = true
    const load = () => window.hub.servers.list(game.id)
      .then((r: { success: boolean; servers?: ServerRow[] }) => { if (alive) setServers(r.success ? r.servers || [] : []) })
      .catch(() => { if (alive) setServers([]) })
    void load()
    const t = setInterval(load, 5000)
    return () => { alive = false; clearInterval(t) }
  }, [game.id])
  const running = servers?.filter(s => s.state === 'running').length || 0
  return (
    <Card>
      <CardHeader icon={<Server size={18} />} title="Your servers"
        subtitle={servers?.length ? `${servers.length} server${servers.length === 1 ? '' : 's'}${running ? `, ${running} running` : ''}` : undefined}
        actions={servers?.length ? <Button size="sm" variant="ghost" icon={<Plus size={14} />} onClick={createServer}>New</Button> : undefined} />
      {servers === null && <p className="text-sm text-hub-muted">Looking...</p>}
      {servers?.length === 0 && (
        <EmptyState compact title="No server yet" body="Host one for your friends. It takes about a minute."
          action={{ label: 'Create a server', icon: <Plus size={16} />, onClick: createServer, spotlight: SPOTLIGHT.createServer, variant: 'secondary' }} />
      )}
      {!!servers?.length && (
        <ul className="divide-y divide-hub-border -mx-1">
          {servers.slice(0, 5).map(s => {
            const st = STATE[s.state] || STATE.stopped
            return (
              <li key={s.id}>
                <button className="w-full flex items-center gap-3 px-1 py-2 min-h-[44px] rounded-lg text-left hover:bg-hub-border/40"
                  onClick={() => { ui?.actions?.openServer?.(s.id); openTab('server') }}>
                  <span className="flex-1 min-w-0 text-sm text-hub-text truncate">{s.name}</span>
                  <Badge tone={st.tone} dot pulse={st.pulse}>{st.label}</Badge>
                </button>
              </li>
            )
          })}
        </ul>
      )}
    </Card>
  )
}

function BackupsCard({ game, openTab, servers }: { game: GameDescriptor; openTab: (t: GameTab) => void; servers: boolean }) {
  const [last, setLast] = useState<{ at: string; where: string } | null | undefined>(undefined)
  useEffect(() => {
    let alive = true
    ;(async () => {
      const r = await window.hub.saves.list(game.id).catch(() => null)
      const saves: Array<{ id: string; name: string }> = r?.success ? r.saves || [] : []
      let best: { at: string; where: string } | null = null
      for (const s of saves.slice(0, 8)) {
        const snaps = await window.hub.saves.snapshots(game.id, s.id).catch(() => null)
        for (const snap of (snaps?.success ? snaps.snapshots || [] : []) as Array<{ createdAt: string }>) {
          if (!best || Date.parse(snap.createdAt) > Date.parse(best.at)) best = { at: snap.createdAt, where: s.name }
        }
      }
      if (alive) setLast(best)
    })()
    return () => { alive = false }
  }, [game.id])
  return (
    <Card>
      <CardHeader icon={<Archive size={18} />} title="Backups"
        actions={<Button size="sm" variant="ghost" onClick={() => openTab('saves')}>Open {TAB_LABELS.saves}</Button>} />
      {last === undefined && <p className="text-sm text-hub-muted">Looking...</p>}
      {last === null && <p className="text-sm text-hub-subtext">No backups yet. {servers ? 'Your servers get them automatically' : 'One is made before every restore and repair'}, and you can make one any time on the {TAB_LABELS.saves} tab.</p>}
      {last && (
        <p className="text-sm text-hub-subtext">
          Last backup <span className="text-hub-text font-medium">{timeAgo(last.at)}</span>, of <span className="text-hub-text">{last.where}</span>.
        </p>
      )}
    </Card>
  )
}

function ShareCard({ openShare, openJoin, servers }: { openShare: () => void; openJoin: () => void; servers: boolean }) {
  return (
    <Card>
      <CardHeader icon={<Share2 size={18} />} title="Play together" subtitle={servers ? 'One code gives a friend your exact setup: the same mods and the server address.' : 'One code gives a friend your exact setup: the same mods.'} />
      <div className="flex gap-2 flex-wrap">
        <Button icon={<Share2 size={16} />} onClick={openShare}>Share my setup</Button>
        <Button variant="ghost" icon={<Link2 size={16} />} onClick={openJoin}>I have a code</Button>
      </div>
    </Card>
  )
}

// Single-player cheats, through Wand (Windows only). The app only links to the game's page there;
// Wand's own rules don't allow its trainers in multiplayer, and the card says so first
function WandCard({ game, url }: { game: GameDescriptor; url: string }) {
  return (
    <Card>
      <CardHeader icon={<Wand2 size={18} />} title="Cheats for single-player"
        subtitle={`Kestrel's Nest doesn't do cheats itself. For playing ${game.name} on your own, Wand has a trainer for it.`} />
      <p className="text-sm text-hub-subtext mb-3">Single-player only: Wand's rules don't allow it in multiplayer, and servers can ban for it.</p>
      <Button variant="secondary" icon={<ExternalLink size={16} />} onClick={() => window.hub.shell.openExternal(url)}>{game.name} on Wand</Button>
    </Card>
  )
}

function RoadmapCard({ game }: { game: GameDescriptor }) {
  const lines = tabsFor(game).filter(t => game.roadmap?.[t])
  return (
    <Card className="lg:col-span-2">
      <CardHeader icon={<Hourglass size={18} />} title="What's coming" subtitle={`${game.name} isn't ready in the app yet. This is the plan:`} />
      <ul className="grid gap-3 sm:grid-cols-2">
        {lines.map(t => (
          <li key={t} className="rounded-lg bg-hub-mantle/60 border border-hub-border p-3">
            <p className="text-sm font-medium text-hub-text">{TAB_LABELS[t]}</p>
            <p className="text-sm text-hub-subtext mt-0.5">{game.roadmap![t]}</p>
          </li>
        ))}
      </ul>
    </Card>
  )
}

// What works on this OS, side by side with the game's known limits: this OS's and the ones
// true everywhere in view, another OS's behind a disclosure. Full width, after the other cards
function OsCard({ game, summary, serverOnly, openTab }: { game: GameDescriptor; summary?: GameSummary; serverOnly: boolean; openTab: (t: GameTab) => void }) {
  const os = hostPlatform()
  const note = game.platforms[os]?.note
  const rows: Array<[string, string]> = [['Playing', 'client'], ['Hosting a server', 'server'], ['Mods', 'mods']]
  const groups = limitGroups(game, os)
  const here = groups.filter(g => g.key === 'all' || g.key === os)
  const elsewhere = groups.filter(g => g.key !== 'all' && g.key !== os)
  return (
    <Card className="lg:col-span-2">
      <div className={groups.length ? 'grid gap-6 lg:grid-cols-[minmax(0,2fr)_minmax(0,3fr)]' : ''}>
        <div className="min-w-0">
          <CardHeader icon={<Monitor size={18} />} title={`On ${OS_NAMES[os]}`} />
          <dl className="space-y-1.5 text-sm">
            {rows.filter(([, area]) => area !== 'server' || game.capabilities.includes('server')).map(([label, area]) => {
              const level = supportLevel(game, os, area as 'client' | 'server' | 'mods')
              return (
                <div key={area} className="flex items-center gap-3">
                  <dt className="text-hub-subtext flex-1">{label}</dt>
                  <dd className={level === 'native' || level === 'proton' ? 'text-hub-success' : level === 'unsupported' ? 'text-hub-muted' : 'text-hub-info'}>{LEVEL_WORDS[level]}</dd>
                </div>
              )
            })}
          </dl>
          {note && <p className="text-sm text-hub-subtext mt-3">{note}</p>}
          {summary?.install?.dir && (
            <div className="mt-3">
              <Details label={serverOnly ? "Where the server is installed" : "Where it's installed"}>
                <p className="font-mono select-text break-all">{summary.install.dir}</p>
                <Button size="sm" variant="secondary" icon={<FolderOpen size={14} />} className="mt-2" onClick={() => window.hub.shell.openPath(summary.install!.dir)}>Open the folder</Button>
              </Details>
            </div>
          )}
        </div>
        {groups.length > 0 && (
          <section className="min-w-0" aria-label="Known limits">
            <CardHeader icon={<Info size={18} />} title="Known limits" subtitle={`What doesn't work, or needs care, with ${game.name}.`} />
            <div className="space-y-4">
              {here.map(g => <LimitList key={g.key} game={game} group={g} openTab={openTab} />)}
              {elsewhere.map(g => (
                <Details key={g.key} label={`On ${OS_NAMES[g.key as HostPlatform]} (${g.limits.length})`}>
                  <LimitList game={game} group={g} openTab={openTab} bare />
                </Details>
              ))}
            </div>
          </section>
        )}
      </div>
    </Card>
  )
}

// "On Windows and Linux" for what's true everywhere, "Only on Linux" for one OS's own
function groupTitle(game: GameDescriptor, key: LimitGroup['key']): string {
  if (key !== 'all') return `Only on ${OS_NAMES[key]}`
  const oses = (Object.keys(game.platforms) as HostPlatform[]).map(o => OS_NAMES[o])
  return oses.length === 1 ? `On ${oses[0]}` : `On ${oses.slice(0, -1).join(', ')} and ${oses[oses.length - 1]}`
}

function LimitList({ game, group, openTab, bare = false }: { game: GameDescriptor; group: LimitGroup; openTab: (t: GameTab) => void; bare?: boolean }) {
  return (
    <div>
      {!bare && <p className="text-sm font-medium text-hub-text mb-1.5">{groupTitle(game, group.key)}</p>}
      <ul className="space-y-2">
        {group.limits.map(l => <LimitItem key={l.id} game={game} limit={l} openTab={openTab} />)}
      </ul>
    </div>
  )
}

function LimitItem({ game, limit, openTab }: { game: GameDescriptor; limit: KnownLimit; openTab: (t: GameTab) => void }) {
  const fix = fixOfLimit(game, limit)
  return (
    <li className="text-sm text-hub-subtext flex gap-2">
      <span aria-hidden className="mt-2 w-1 h-1 rounded-full bg-hub-muted flex-shrink-0" />
      <div className="min-w-0 space-y-1.5">
        <p>{limit.text}</p>
        {(limit.ourFix || fix) && (
          <div className="rounded-lg border border-hub-fix/30 bg-hub-fix/5 px-3 py-2 space-y-1.5">
            <div className="flex items-start gap-2 flex-wrap">
              <OurFixBadge fix={fix} />
              <span className="text-hub-text flex-1 min-w-[12rem]">{limit.ourFix || fix!.title}</span>
            </div>
            {fix && game.capabilities.includes(fix.capability) && (
              <p className="text-xs text-hub-muted">
                Off until you turn it on, on the {TAB_LABELS[fix.capability]} tab.{' '}
                <button className="text-hub-accent hover:underline" onClick={() => openTab(fix.capability)}>Open {TAB_LABELS[fix.capability]}</button>
              </p>
            )}
          </div>
        )}
      </div>
    </li>
  )
}
