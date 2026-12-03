// A game's page: header (art, name, install state, Share), the tabs its capabilities ask
// for, and each tab's panel. Which panel: "not on your OS" when that part of the game doesn't
// work here, "coming soon" for a game that isn't built yet, else the game's own panel or the
// core's generic one (Configs: the schema editor).

import { useEffect, useMemo, useState } from 'react'
import { Share2, FolderOpen } from 'lucide-react'
import { gameById, tabsFor, TAB_LABELS, capabilitySupport } from '../../../games/index'
import { gameUi } from '../../../games/ui'
import type { Capability } from '../../../shared/games/types'
import type { GameNav } from '../../../shared/games/ui'
import { useShell } from '../store'
import { ACCENT_HEX, hostPlatform, useSteamArt } from '../art'
import { GameIcon } from '../library/Library'
import { ComingSoon, NotOnThisOs } from './StatusPanels'
import ConfigsPanel from '../configs/ConfigsPanel'
import ShareDialog from './ShareDialog'
import ErrorBoundary from '../components/ErrorBoundary'
import { OurFixBadge } from '../components/OurFix'

export default function GamePage({ gameId }: { gameId: string }) {
  const game = gameById(gameId)!
  const ui = gameUi(gameId)
  const { tabs: chosen, setTab, openSettings, summaries } = useShell()
  const summary = summaries[gameId]
  const tabs = tabsFor(game)
  const tab: Capability = chosen[gameId] && tabs.includes(chosen[gameId]) ? chosen[gameId] : tabs[0]
  const os = hostPlatform()
  const [sharing, setSharing] = useState(false)
  const hex = ACCENT_HEX[game.art.accent]
  const [fixesOn, setFixesOn] = useState<string[]>([])
  useEffect(() => { window.hub.fixes.state(gameId).then((r: { on: string[] }) => setFixesOn(r.on || [])).catch(() => undefined) }, [gameId])
  const art = useSteamArt(gameId, summary?.installed)

  const nav: GameNav = useMemo(() => ({
    activeTab: tab,
    openTab: (t: Capability) => setTab(gameId, t),
    openAppSettings: openSettings,
  }), [tab, gameId])

  const panel = (() => {
    const support = capabilitySupport(game, os, tab, fixesOn)
    if (!support.usable) return <NotOnThisOs game={game} tab={tab} os={os} support={support} fixesOn={fixesOn} onFixes={setFixesOn} />
    if (game.status !== 'ready') return <ComingSoon game={game} tab={tab} />
    const Custom = ui?.tabs[tab]
    if (Custom) return <Custom game={game} summary={summary} nav={nav} />
    if (tab === 'configs') return <ConfigsPanel game={game} />
    return <ComingSoon game={game} tab={tab} />
  })()

  const canShare = game.status === 'ready' && game.capabilities.includes('share') && capabilitySupport(game, os, 'share').usable
  const Root = game.status === 'ready' && ui?.Root

  const body = (
    <div className="flex-1 overflow-hidden">
      <ErrorBoundary key={`${gameId}:${tab}`}>{panel}</ErrorBoundary>
    </div>
  )

  return (
    <div className="h-full flex flex-col overflow-hidden">
      <div className="px-6 pt-4 pb-0 border-b border-hub-border relative overflow-hidden" style={{ background: `linear-gradient(90deg, ${hex}1a, transparent 60%)` }}>
        {art.header && <img src={art.header} alt="" className="absolute right-0 top-0 h-full w-1/2 object-cover opacity-25 pointer-events-none fade-in" style={{ maskImage: 'linear-gradient(90deg, transparent, black 60%)' }} />}
        <div className="flex items-center gap-3">
          <GameIcon game={game} size={44} installed={summary?.installed} />
          <div className="min-w-0 flex-1">
            <h1 className="text-lg font-semibold text-hub-text leading-tight">{game.name}</h1>
            <p className="text-xs text-hub-muted">
              {game.status === 'coming-soon' ? 'Coming soon' : summary ? (summary.installed ? 'Installed' : 'Not installed') : 'Checking...'}
              {summary?.install?.dir && <span className="ml-2 font-mono">{summary.install.dir}</span>}
              {summary?.install?.proton && <span className="ml-2 text-hub-blue">via Proton</span>}
              {game.art.tagline && <span className="ml-2 italic">{game.art.tagline}</span>}
            </p>
          </div>
          {summary?.install?.dir && (
            <button className="btn-ghost text-xs" onClick={() => window.hub.shell.openPath(summary.install!.dir)} title="Open the game's folder"><FolderOpen size={13} /></button>
          )}
          {canShare && <button className="btn-outline text-xs py-1.5" onClick={() => setSharing(true)}><Share2 size={13} /> Share</button>}
        </div>
        <div className="flex gap-1 mt-3" role="tablist" aria-label={`${game.name} sections`}
          onKeyDown={e => {
            // left/right moves between tabs, like any tab bar
            if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return
            const i = tabs.indexOf(tab) + (e.key === 'ArrowRight' ? 1 : -1)
            const next = tabs[(i + tabs.length) % tabs.length]
            setTab(gameId, next)
            requestAnimationFrame(() => (document.getElementById(`tab-${gameId}-${next}`) as HTMLElement | null)?.focus())
          }}>
          {tabs.map(t => {
            const sup = capabilitySupport(game, os, t, fixesOn)
            const usable = sup.usable
            return (
              <button key={t} id={`tab-${gameId}-${t}`} role="tab" aria-selected={t === tab} tabIndex={t === tab ? 0 : -1} onClick={() => setTab(gameId, t)}
                className={`px-3.5 py-2 text-sm border-b-2 -mb-px transition-colors ${t === tab ? 'border-hub-accent text-hub-text' : 'border-transparent text-hub-muted hover:text-hub-text'} ${usable ? '' : 'opacity-60'}`}>
                {TAB_LABELS[t]}
                {sup.viaFix && <span className="ml-1.5"><OurFixBadge fix={sup.viaFix} /></span>}
              </button>
            )
          })}
        </div>
      </div>
      {Root ? <Root nav={nav}>{body}</Root> : body}
      {sharing && <ShareDialog game={game} onClose={() => setSharing(false)} />}
    </div>
  )
}
