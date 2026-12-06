// A game's page: header (art, name, state, Share), the Overview tab then the tabs its
// capabilities ask for, and each tab's panel. Which panel: "not on your OS" when that part of
// the game doesn't work here, "coming soon" for a game that isn't built yet, else the game's
// own panel or the core's generic one (Configs: the schema editor). A "Next step" from the
// setup guide shows above the tab it's for.

import { Suspense, useEffect, useMemo, useState } from 'react'
import { Share2, FolderOpen } from 'lucide-react'
import { gameById, tabsFor, TAB_LABELS, capabilitySupport } from '../../../games/index'
import { gameUi } from '../../../games/ui'
import type { Capability } from '../../../shared/games/types'
import type { GameNav, GameTab } from '../../../shared/games/ui'
import { SPOTLIGHT } from '../../../shared/games/ui'
import { useShell } from '../store'
import { ACCENT_HEX, hostPlatform, useSteamArt } from '../art'
import { GameIcon } from '../library/GameArt'
import { cardInfo } from '../library/libraryState'
import { StatusBadges } from '../library/StatusBadges'
import { ComingSoon, NotOnThisOs } from './StatusPanels'
import ConfigsPanel from '../configs/ConfigsPanel'
import ShareDialog from './ShareDialog'
import Overview from './Overview'
import ErrorBoundary from '../components/ErrorBoundary'
import { OurFixBadge } from '../components/OurFix'
import { GuideBanner } from '../guide/Guide'
import { Badge, Button, IconButton } from '../ds'
import UpdateWarning from '../mods/UpdateWarning'

export default function GamePage({ gameId }: { gameId: string }) {
  const game = gameById(gameId)!
  const ui = gameUi(gameId)
  const { tabs: chosen, setTab, openSettings, summaries, servers, guide, clearGuide, openJoin, showGuide } = useShell()
  const summary = summaries[gameId]
  const tabs: GameTab[] = ['home', ...tabsFor(game)]
  const tab: GameTab = chosen[gameId] && tabs.includes(chosen[gameId]) ? chosen[gameId] : 'home'
  const os = hostPlatform()
  const [sharing, setSharing] = useState(false)
  const hex = ACCENT_HEX[game.art.accent]
  const [fixesOn, setFixesOn] = useState<string[]>([])
  useEffect(() => { window.hub.fixes.state(gameId).then((r: { on: string[] }) => setFixesOn(r.on || [])).catch(() => undefined) }, [gameId])
  const art = useSteamArt(gameId, summary?.installed)
  const info = cardInfo(game, summary, os, servers[gameId])

  // the game's own panels only know capability tabs; on the Overview they see 'launch'
  const nav: GameNav = useMemo(() => ({
    activeTab: tab === 'home' ? 'launch' : tab,
    openTab: (t: Capability) => setTab(gameId, t),
    openAppSettings: openSettings,
    openJoin: (code?: string) => openJoin(code),
    showGuide: step => showGuide(gameId, step),
  }), [tab, gameId])

  const openTab = (t: GameTab) => setTab(gameId, t)
  // "Create a server" from anywhere on the page: the game's own flow, else its Server tab with
  // the create button pointed at
  const createServer = () => {
    // the game's flow, on its Server tab (set both: the game may already think it's there)
    if (ui?.actions?.createServer) { ui.actions.createServer(); setTab(gameId, 'server') }
    else showGuide(gameId, { tab: 'server', target: SPOTLIGHT.createServer, title: 'Create your server' })
  }

  const panel = (() => {
    if (tab === 'home') return <Overview game={game} summary={summary} nav={nav} ui={ui} openTab={openTab} createServer={createServer} openShare={() => setSharing(true)} />
    const support = capabilitySupport(game, os, tab, fixesOn)
    if (!support.usable) return <NotOnThisOs game={game} tab={tab} os={os} support={support} fixesOn={fixesOn} onFixes={setFixesOn} />
    if (game.status !== 'ready') return <ComingSoon game={game} tab={tab} onOverview={() => openTab('home')} />
    const Custom = ui?.tabs[tab]
    if (Custom) return <Custom game={game} summary={summary} nav={nav} />
    if (tab === 'configs') return <ConfigsPanel game={game} onCreateServer={game.capabilities.includes('server') ? createServer : undefined} />
    return <ComingSoon game={game} tab={tab} onOverview={() => openTab('home')} />
  })()

  const canShare = game.status === 'ready' && game.capabilities.includes('share') && capabilitySupport(game, os, 'share').usable
  const Root = game.status === 'ready' && ui?.Root
  const showGuideHere = guide && guide.gameId === gameId && guide.tab === tab

  const body = (
    <div className="flex-1 overflow-hidden flex flex-col">
      {game.status === 'ready' && <UpdateWarning gameId={gameId} gameName={game.shortName || game.name} onCheckMods={() => setTab(gameId, 'mods')} />}
      {showGuideHere && <GuideBanner key={`${guide.title}:${guide.target}`} guide={guide} onDismiss={clearGuide} />}
      <div className="flex-1 min-h-0" id="main-content" tabIndex={-1}>
        {/* a game's screens load the first time they're shown (core/ui/lazyScreens.tsx) */}
        <ErrorBoundary key={`${gameId}:${tab}`}><Suspense fallback={null}>{panel}</Suspense></ErrorBoundary>
      </div>
    </div>
  )

  return (
    <div className="h-full flex flex-col overflow-hidden">
      <div className="px-6 max-[1279px]:px-4 pt-4 border-b border-hub-border relative overflow-hidden" style={{ background: `linear-gradient(90deg, ${hex}1f, transparent 70%)` }}>
        {/* the art fades out before the buttons, so they stay readable. Capped in width: Steam's
            header (460x215) cropped into a strip much wider than 3:1 loses the game's logo */}
        {art.header && <img src={art.header} alt="" className="absolute right-0 top-0 h-full w-1/2 max-w-[320px] object-cover object-center opacity-20 pointer-events-none fade-in"
          style={{ maskImage: 'linear-gradient(90deg, transparent, black 50%, transparent 92%)' }} />}
        <div className="relative flex items-center gap-3">
          <GameIcon game={game} size={44} installed={summary?.installed} />
          <div className="min-w-0 flex-1">
            <h1 className="text-xl font-semibold text-hub-text leading-tight truncate">{game.name}</h1>
            <div className="flex items-center gap-2 mt-1">
              <StatusBadges info={info} />
              {summary?.install?.proton && <Badge tone="info">Through Proton</Badge>}
            </div>
          </div>
          {summary?.install?.dir && (
            <IconButton label={info.serverOnly ? "Open the server's folder" : "Open the game's folder"} variant="secondary" icon={<FolderOpen size={16} />}
              className="bg-hub-base/80" onClick={() => window.hub.shell.openPath(summary.install!.dir)} />
          )}
          {canShare && <Button data-pad="y" icon={<Share2 size={16} />} className="bg-hub-base/80" onClick={() => setSharing(true)}>Share</Button>}
        </div>
        <div className="relative flex gap-1 mt-3 overflow-x-auto overflow-y-hidden" role="tablist" data-pad-tabs aria-label={`${game.name} sections`}
          onKeyDown={e => {
            // left/right moves between tabs, like any tab bar; Home/End to the ends
            const keys = ['ArrowLeft', 'ArrowRight', 'Home', 'End']
            if (!keys.includes(e.key)) return
            e.preventDefault()
            const i = e.key === 'Home' ? 0 : e.key === 'End' ? tabs.length - 1 : tabs.indexOf(tab) + (e.key === 'ArrowRight' ? 1 : -1)
            const next = tabs[(i + tabs.length) % tabs.length]
            setTab(gameId, next)
            requestAnimationFrame(() => (document.getElementById(`tab-${gameId}-${next}`) as HTMLElement | null)?.focus())
          }}>
          {tabs.map(t => {
            const sup = t === 'home' ? null : capabilitySupport(game, os, t, fixesOn)
            const usable = !sup || sup.usable
            return (
              <button key={t} id={`tab-${gameId}-${t}`} role="tab" aria-selected={t === tab} aria-controls="main-content" tabIndex={t === tab ? 0 : -1} onClick={() => setTab(gameId, t)}
                className={`h-11 px-4 text-sm border-b-2 -mb-px whitespace-nowrap transition-colors ${t === tab ? 'border-hub-accent text-hub-text font-medium' : 'border-transparent text-hub-subtext hover:text-hub-text'} ${usable ? '' : 'opacity-60'}`}>
                {t === 'home' ? 'Overview' : TAB_LABELS[t]}
                {sup?.viaFix && <span className="ml-1.5"><OurFixBadge fix={sup.viaFix} /></span>}
              </button>
            )
          })}
        </div>
      </div>
      {Root ? <Suspense fallback={<div className="flex-1" />}><Root nav={nav}>{body}</Root></Suspense> : body}
      {sharing && <ShareDialog game={game} onClose={() => setSharing(false)} onCreateServer={() => { setSharing(false); createServer() }} onOpenMods={() => { setSharing(false); setTab(gameId, 'mods') }} />}
    </div>
  )
}
