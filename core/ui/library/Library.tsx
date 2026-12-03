// The game library on the left: every registered game as a tile (placeholder art until there's
// real art), whether it's installed, search, and "installed only". Settings at the bottom.

import { Search, Settings, RefreshCw } from 'lucide-react'
import { GAMES, usableOn } from '../../../games/index'
import type { GameDescriptor } from '../../../shared/games/types'
import { useShell } from '../store'
import { ACCENT_HEX, hostPlatform, useSteamArt } from '../art'

export function GameIcon({ game, size = 36, installed }: { game: GameDescriptor; size?: number; installed?: boolean }) {
  const hex = ACCENT_HEX[game.art.accent]
  const art = useSteamArt(game.id, installed)
  // Steam's capsule (tall) or header (wide) picture, cropped to the tile
  const pic = art.capsule || art.header
  if (pic) return <img src={pic} alt="" className="rounded-md object-cover flex-shrink-0 fade-in" style={{ width: size, height: size, border: `1px solid ${hex}55` }} />
  return (
    <div
      className="rounded-md flex items-center justify-center font-bold flex-shrink-0"
      style={{ width: size, height: size, background: `${hex}26`, color: hex, border: `1px solid ${hex}55`, fontSize: size * 0.36 }}
    >
      {game.art.initials}
    </div>
  )
}

export default function Library({ onRefresh }: { onRefresh: () => void }) {
  const { view, gameId, openGame, openSettings, query, setQuery, installedOnly, setInstalledOnly, summaries, detecting } = useShell()
  const os = hostPlatform()
  const q = query.trim().toLowerCase()
  const list = GAMES.filter(g => !q || `${g.name} ${g.shortName || ''}`.toLowerCase().includes(q))
    .filter(g => !installedOnly || summaries[g.id]?.installed)

  return (
    <div className="w-60 bg-hub-mantle border-r border-hub-border flex flex-col flex-shrink-0 overflow-hidden">
      <div className="p-3 space-y-2 border-b border-hub-border">
        <div className="relative">
          <Search size={14} className="absolute left-2.5 top-1/2 -translate-y-1/2 text-hub-muted" />
          <input
            className="input w-full pl-8 py-1.5 text-sm"
            placeholder="Search games"
            value={query}
            onChange={e => setQuery(e.target.value)}
          />
        </div>
        <div className="flex items-center justify-between text-xs text-hub-muted">
          <label className="flex items-center gap-1.5 cursor-pointer">
            <input type="checkbox" checked={installedOnly} onChange={e => setInstalledOnly(e.target.checked)} />
            Installed only
          </label>
          <button onClick={onRefresh} className="flex items-center gap-1 hover:text-hub-text" title="Look for installed games again">
            <RefreshCw size={11} className={detecting ? 'animate-spin' : ''} /> Rescan
          </button>
        </div>
      </div>

      <div className="flex-1 overflow-y-auto p-2 space-y-0.5">
        <div className="px-2 pt-1 pb-1.5 text-[11px] font-semibold uppercase tracking-wider text-hub-muted">Library</div>
        {list.length === 0 && <p className="px-2 py-4 text-xs text-hub-muted text-center">No games match.</p>}
        {list.map(g => {
          const s = summaries[g.id]
          const selected = view === 'game' && gameId === g.id
          const usable = usableOn(g, os)
          return (
            <button
              key={g.id}
              onClick={() => openGame(g.id)}
              className={`w-full flex items-center gap-2.5 px-2 py-1.5 rounded-md text-left transition-colors ${
                selected ? 'bg-hub-accent/10' : 'hover:bg-hub-card'} ${usable ? '' : 'opacity-60'}`}
            >
              <GameIcon game={g} installed={s?.installed} />
              <div className="min-w-0 flex-1">
                <div className={`text-sm truncate ${selected ? 'text-hub-accent' : 'text-hub-text'}`}>{g.name}</div>
                <div className="text-[11px] text-hub-muted flex items-center gap-1.5">
                  {g.status === 'coming-soon'
                    ? <span className="text-hub-yellow">Coming soon</span>
                    : <>
                        <span className={`w-1.5 h-1.5 rounded-full ${s?.installed ? 'bg-hub-green' : 'bg-hub-surface2'}`} />
                        {s ? (s.installed ? 'Installed' : 'Not installed') : 'Checking...'}
                      </>}
                </div>
              </div>
            </button>
          )
        })}
      </div>

      <div className="p-2 border-t border-hub-border">
        <button
          onClick={openSettings}
          className={`w-full flex items-center gap-2 px-2 py-1.5 rounded text-sm transition-colors ${
            view === 'settings' ? 'bg-hub-accent/10 text-hub-accent' : 'text-hub-muted hover:text-hub-text hover:bg-hub-card'}`}
        >
          <Settings size={16} /> Settings
        </button>
      </div>
    </div>
  )
}
