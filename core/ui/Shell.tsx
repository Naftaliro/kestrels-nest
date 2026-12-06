// The app's frame: title bar, update banner, the sidebar on the left and the library, the open
// game or Settings on the right. Looks for installed games when it opens; on the very first
// start the setup guide opens over it; join links open the Join dialog.

import { Suspense, useEffect } from 'react'
import TitleBar from './components/TitleBar'
import UpdateBanner from './components/UpdateBanner'
import ErrorBoundary from './components/ErrorBoundary'
import Library from './library/Library'
import LibraryHome from './library/LibraryHome'
import GamePage from './game/GamePage'
import SettingsPage from './settings/SettingsPage'
import SetupWizard from './wizard/SetupWizard'
import JoinDialog, { takeJoinLink } from './join/JoinDialog'
import { ReportHost } from './report/ReportDialog'
import { Toaster, toast } from './ds'
import { isViewOnly, VIEW_ONLY_EVENT, VIEW_ONLY_TEXT } from './remote/viewOnly'
import { useShell } from './store'
import { useGamepad } from './gamepad'
import { PadHints } from './pad/PadHints'
import { PadSelect } from './pad/PadSelect'
import { shouldOpenGuide } from './wizard/wizardLogic'
import { startNotifyBridge } from './notify/notifyStore'
import { startRemoteHostsBridge } from './remote/remoteHostsStore'
import { startServerPresence } from './library/serverPresence'
import { GAMES, gameById } from '../../games/index'
import type { GameSummary } from '../../shared/games/types'
import { markShellRendered, markLibraryReady } from './startupTiming'

export default function Shell() {
  const { view, gameId, setSummaries, setDetecting, wizardOpen } = useShell()
  // a controller drives the app like a keyboard (Steam Deck)
  useGamepad()

  const detect = async () => {
    setDetecting(true)
    // the first answer also ends the startup timing (docs/PERFORMANCE.md)
    try { setSummaries(await window.hub.library.detect() as GameSummary[]) } finally { setDetecting(false); markLibraryReady() }
  }

  // server alerts: the bell's list, pop-ups, and "open this server" from a notification or the tray
  useEffect(() => startNotifyBridge(), [])
  // paired headless hosts and their state, for the sidebar (nothing until one is added)
  useEffect(() => startRemoteHostsBridge(), [])
  // which games have a server running, for the library's "Server running" badges
  useEffect(() => startServerPresence(), [])

  // a view-only browser pressed something that changes things: one friendly note, not a pile
  useEffect(() => {
    let last = 0
    const say = () => {
      if (Date.now() - last < 4000) return
      last = Date.now()
      toast({ tone: 'info', title: 'View only', body: VIEW_ONLY_TEXT })
    }
    window.addEventListener(VIEW_ONLY_EVENT, say)
    return () => window.removeEventListener(VIEW_ONLY_EVENT, say)
  }, [])

  useEffect(() => {
    markShellRendered()
    void detect()
    // where the last session was, and whether this is the first start
    ;(async () => {
      // a join link that started the app goes first; the guide waits for the next start
      const linkWaiting = await takeJoinLink()
      const s = await window.hub.appSettings.get().catch(() => null) as { lastGameId?: string; libraryInstalledOnly?: boolean; setupGuideDone?: boolean } | null
      if (s?.libraryInstalledOnly) useShell.setState({ installedOnly: true })
      if (s?.lastGameId && gameById(s.lastGameId)) useShell.setState({ view: 'game', gameId: s.lastGameId })
      // the setup guide changes things, which a view-only browser can't
      if (shouldOpenGuide(s, linkWaiting) && !isViewOnly()) useShell.getState().openWizard()
    })()
  }, [])

  // ctrl+1..9 opens the games in the library, ctrl+0 the library, ctrl+, opens Settings
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!e.ctrlKey || e.altKey || e.metaKey) return
      if (e.key === ',') { e.preventDefault(); useShell.getState().openSettings(); return }
      if (e.key === '0') { e.preventDefault(); useShell.getState().openLibrary(); return }
      const n = Number(e.key)
      if (n >= 1 && n <= GAMES.length) { e.preventDefault(); useShell.getState().openGame(GAMES[n - 1].id) }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])

  return (
    <div className="flex flex-col h-full bg-hub-base text-hub-text">
      <a href="#main" data-pad-skip className="skip-link" onClick={e => { e.preventDefault(); document.getElementById('main')?.focus() }}>Skip to content</a>
      <TitleBar />
      <UpdateBanner />
      <div className="flex flex-1 overflow-hidden">
        <Library onRefresh={() => void detect()} />
        <main id="main" tabIndex={-1} className="flex-1 min-w-0 overflow-hidden outline-none">
          <ErrorBoundary key={view === 'game' ? gameId : view}>
            <Suspense fallback={null}>
              {view === 'settings' ? <SettingsPage /> : view === 'library' ? <LibraryHome /> : <GamePage key={gameId} gameId={gameId} />}
            </Suspense>
          </ErrorBoundary>
        </main>
      </div>
      {wizardOpen && <SetupWizard />}
      <JoinDialog />
      <ReportHost />
      <Toaster />
      {/* the controller's drop-down list and its button hints (core/ui/gamepad.ts) */}
      <PadSelect />
      <PadHints />
    </div>
  )
}
