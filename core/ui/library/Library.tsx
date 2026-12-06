// The sidebar: Library (all games), each game with its state, the paired remote hosts (once
// there are any), "Join a friend" and Settings.
// Arrow keys move through the games (one Tab stop for the whole list). Under 1100px wide it
// folds into a rail of icons so the page keeps its room (small laptops, Steam Deck docked).

import { useEffect, useRef } from 'react'
import { Search, Settings, RefreshCw, LayoutGrid, Link2, X } from 'lucide-react'
import { GAMES } from '../../../games/index'
import { preloadGameUi } from '../../../games/ui'
import { useShell } from '../store'
import { hostPlatform } from '../art'
import { cardInfo, cardLine } from './libraryState'
import { GameIcon } from './GameArt'
import { listIndex } from '../ds/logic'
import { IconButton } from '../ds'
import RemoteNav from '../remote/RemoteNav'

// kept here too: older screens import it from the library
export { GameIcon } from './GameArt'

const RAIL = 'max-[1099px]:hidden'
// a button's own words in the narrow rail: not shown, still read out (the name and status)
const RAIL_LABEL = 'max-[1099px]:sr-only'

function NavButton({ icon, label, active, onClick }: { icon: React.ReactNode; label: string; active: boolean; onClick: () => void }) {
  return (
    <button onClick={onClick} aria-current={active ? 'page' : undefined} title={label}
      className={`w-full h-10 flex items-center gap-3 px-3 max-[1099px]:justify-center max-[1099px]:px-0 rounded-lg text-sm transition-colors ${
        active ? 'bg-hub-accent/15 text-hub-accent' : 'text-hub-subtext hover:text-hub-text hover:bg-hub-card'}`}>
      {icon}<span className={RAIL_LABEL}>{label}</span>
    </button>
  )
}

export default function Library({ onRefresh }: { onRefresh: () => void }) {
  const { view, gameId, openGame, openSettings, openLibrary, openJoin, query, setQuery, installedOnly, setInstalledOnly, summaries, servers, detecting } = useShell()
  const os = hostPlatform()
  const listRef = useRef<HTMLUListElement>(null)
  const q = query.trim().toLowerCase()
  const list = GAMES.filter(g => !q || `${g.name} ${g.shortName || ''}`.toLowerCase().includes(q))
    .filter(g => !installedOnly || summaries[g.id]?.installed)
  const selectedIndex = list.findIndex(g => view === 'game' && g.id === gameId)

  // the open game stays visible in the list (opened from the library page, a shortcut or a
  // link, it could sit below the fold on a short window like the Steam Deck's)
  useEffect(() => {
    if (view !== 'game' || !gameId) return
    listRef.current?.querySelector<HTMLButtonElement>(`button[data-game="${gameId}"]`)?.scrollIntoView?.({ block: 'nearest' })
  }, [view, gameId])

  const onKey = (e: React.KeyboardEvent) => {
    const items = [...(listRef.current?.querySelectorAll<HTMLButtonElement>('button[data-game]') || [])]
    const i = listIndex(items.indexOf(document.activeElement as HTMLButtonElement), items.length, e.key)
    if (i === null) return
    e.preventDefault()
    items[i].focus()
  }

  return (
    <nav aria-label="Games" className="w-64 max-[1099px]:w-[72px] bg-hub-mantle border-r border-hub-border flex flex-col flex-shrink-0 overflow-hidden">
      <div className="p-3 space-y-1">
        <NavButton icon={<LayoutGrid size={18} />} label="Library" active={view === 'library'} onClick={openLibrary} />
      </div>

      <div className={`px-3 pb-2 space-y-2 ${RAIL}`}>
        <div className="relative">
          <Search size={16} className="absolute left-3 top-1/2 -translate-y-1/2 text-hub-muted pointer-events-none" aria-hidden />
          <input className="input w-full h-10 pl-9 pr-9" placeholder="Search games" aria-label="Search games" value={query} onChange={e => setQuery(e.target.value)} />
          {query && <IconButton label="Clear search" size="sm" icon={<X size={14} />} onClick={() => setQuery('')} className="absolute right-1 top-1" />}
        </div>
        <div className="flex items-center gap-1">
          <button role="switch" aria-checked={installedOnly} onClick={() => setInstalledOnly(!installedOnly)}
            className={`h-8 px-3 rounded-full text-xs border transition-colors ${installedOnly ? 'bg-hub-accent/15 text-hub-accent border-hub-accent/40' : 'text-hub-subtext border-hub-border hover:text-hub-text'}`}>
            Installed only
          </button>
          <span className="flex-1" />
          <IconButton label="Look for installed games again" size="sm" onClick={onRefresh}
            icon={<RefreshCw size={14} className={detecting ? 'animate-spin motion-reduce:animate-none' : ''} />} />
        </div>
      </div>

      <div className="flex-1 overflow-y-auto px-3 pb-3">
        <ul ref={listRef} onKeyDown={onKey} className="space-y-1" aria-label="Your games">
          {list.map((g, i) => {
            const info = cardInfo(g, summaries[g.id], os, servers[g.id])
            const selected = view === 'game' && gameId === g.id
            // one Tab stop for the list: the open game, else the first
            const tabStop = selectedIndex >= 0 ? i === selectedIndex : i === 0
            return (
              <li key={g.id}>
                <button data-game={g.id} tabIndex={tabStop ? 0 : -1} onClick={() => openGame(g.id)} onPointerEnter={() => preloadGameUi(g.id)} onFocus={() => preloadGameUi(g.id)} aria-current={selected ? 'page' : undefined} title={`${g.name} · ${cardLine(info)}`}
                  className={`w-full flex items-center gap-3 p-2 max-[1099px]:justify-center rounded-lg text-left transition-colors ${
                    selected ? 'bg-hub-accent/15' : 'hover:bg-hub-card'} ${info.state === 'unsupported' ? 'opacity-70' : ''}`}>
                  <GameIcon game={g} size={40} installed={info.installed} />
                  <span className={`min-w-0 flex-1 ${RAIL_LABEL}`}>
                    <span className={`block text-sm truncate ${selected ? 'text-hub-accent font-medium' : 'text-hub-text'}`}>{g.name}</span>
                    <span className="flex items-center gap-1.5 text-xs text-hub-muted min-w-0">
                      <span aria-hidden className={`w-1.5 h-1.5 rounded-full flex-shrink-0 ${info.server?.tone === 'success' || info.tone === 'success' ? 'bg-hub-success' : info.tone === 'info' ? 'bg-hub-info' : info.tone === 'warn' ? 'bg-hub-warn' : 'bg-hub-surface2'}`} />
                      <span className="truncate">{cardLine(info)}</span>
                    </span>
                  </span>
                </button>
              </li>
            )
          })}
        </ul>
        {list.length === 0 && (
          <div className={`text-center py-4 space-y-2 ${RAIL}`}>
            <p className="text-xs text-hub-muted">No games match.</p>
            <button className="text-xs text-hub-accent hover:underline h-8" onClick={() => { setQuery(''); setInstalledOnly(false) }}>Show all games</button>
          </div>
        )}
      </div>

      {/* paired headless hosts: only there once one is added in Settings */}
      <RemoteNav />

      <div className="p-3 border-t border-hub-border space-y-1">
        <NavButton icon={<Link2 size={18} />} label="Join a friend" active={false} onClick={() => openJoin()} />
        <NavButton icon={<Settings size={18} />} label="Settings" active={view === 'settings'} onClick={openSettings} />
      </div>
    </nav>
  )
}
