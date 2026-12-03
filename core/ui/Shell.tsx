// The app's frame: title bar, update banner, the game library on the left and the open game
// (or Settings) on the right. Looks for installed games when it opens.

import { useEffect } from 'react'
import TitleBar from './components/TitleBar'
import UpdateBanner from './components/UpdateBanner'
import ErrorBoundary from './components/ErrorBoundary'
import Library from './library/Library'
import GamePage from './game/GamePage'
import SettingsPage from './settings/SettingsPage'
import { useShell } from './store'
import { GAMES } from '../../games/index'
import type { GameSummary } from '../../shared/games/types'

export default function Shell() {
  const { view, gameId, setSummaries, setDetecting } = useShell()

  const detect = async () => {
    setDetecting(true)
    try { setSummaries(await window.hub.library.detect() as GameSummary[]) } finally { setDetecting(false) }
  }
  useEffect(() => { void detect() }, [])

  // ctrl+1..9 opens the games in the library, ctrl+, opens Settings
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!e.ctrlKey || e.altKey || e.metaKey) return
      if (e.key === ',') { e.preventDefault(); useShell.getState().openSettings(); return }
      const n = Number(e.key)
      if (n >= 1 && n <= GAMES.length) { e.preventDefault(); useShell.getState().openGame(GAMES[n - 1].id) }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])

  return (
    <div className="flex flex-col h-full bg-hub-base text-hub-text">
      <TitleBar />
      <UpdateBanner />
      <div className="flex flex-1 overflow-hidden">
        <Library onRefresh={() => void detect()} />
        <main className="flex-1 overflow-hidden">
          <ErrorBoundary key={view === 'game' ? gameId : 'settings'}>
            {view === 'settings' ? <SettingsPage /> : <GamePage key={gameId} gameId={gameId} />}
          </ErrorBoundary>
        </main>
      </div>
    </div>
  )
}
