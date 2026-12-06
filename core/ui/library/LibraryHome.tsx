// The library page: every game as a card with its art, what state it's in here (installed, not
// installed, only its server, coming soon, not on your OS; a server here or running) and the one
// thing to do about it. Plus the two things people come for without a game in mind: joining a
// friend, and the setup guide.

import { useRef } from 'react'
import { Link2, Sparkles, Search } from 'lucide-react'
import type { GameDescriptor } from '../../../shared/games/types'
import { GAMES } from '../../../games/index'
import { preloadGameUi } from '../../../games/ui'
import { useShell } from '../store'
import { hostPlatform } from '../art'
import { cardInfo, librarySummary } from './libraryState'
import { GameBanner } from './GameArt'
import { Button, EmptyState } from '../ds'
import { MainBadge, ServerBadgeView } from './StatusBadges'
import { listIndex } from '../ds/logic'

export function openOnSteam(game: GameDescriptor, web = false) {
  if (game.steamAppId) void window.hub.steam.open('store', game.steamAppId, web)
}

// first: the card a controller starts on
function GameCard({ game, first }: { game: GameDescriptor; first?: boolean }) {
  const { summaries, servers, openGame } = useShell()
  const info = cardInfo(game, summaries[game.id], hostPlatform(), servers[game.id])
  const dim = info.state === 'unsupported'
  return (
    <article onPointerEnter={() => preloadGameUi(game.id)} onFocus={() => preloadGameUi(game.id)} className={`group relative rounded-xl overflow-hidden border border-hub-border bg-hub-card hover:border-hub-surface2 transition-colors focus-within:ring-2 focus-within:ring-hub-accent ${dim ? 'opacity-75' : ''}`}>
      <div className="aspect-[460/215] bg-hub-mantle">
        <GameBanner game={game} installed={info.installed} />
      </div>
      <div className="p-4 space-y-3">
        <div className="flex items-start gap-2">
          {/* the whole card opens the game: this button's ::after covers it */}
          <button data-game-card data-pad-initial={first || undefined} className="min-w-0 flex-1 text-left text-base font-semibold text-hub-text leading-snug after:absolute after:inset-0 after:content-[''] focus-visible:outline-none"
            onClick={() => openGame(game.id, 'home')}>
            {game.name}
          </button>
          <MainBadge info={info} />
        </div>
        <div className="relative z-10 flex items-center gap-2">
          {info.action === 'get-on-steam'
            ? <Button variant="primary" size="sm" onClick={() => openOnSteam(game)}>Get it on Steam</Button>
            : <Button variant={info.action === 'open' ? 'primary' : 'secondary'} size="sm" onClick={() => openGame(game.id, 'home')}>{info.actionLabel}</Button>}
          {info.action === 'get-on-steam' && <Button variant="ghost" size="sm" onClick={() => openGame(game.id, 'home')}>Details</Button>}
          {info.server && <span className="ml-auto"><ServerBadgeView info={info} /></span>}
        </div>
      </div>
    </article>
  )
}

export default function LibraryHome() {
  const { summaries, servers, query, setQuery, installedOnly, setInstalledOnly, openJoin, openWizard } = useShell()
  const os = hostPlatform()
  const grid = useRef<HTMLDivElement>(null)
  const q = query.trim().toLowerCase()
  const list = GAMES.filter(g => !q || `${g.name} ${g.shortName || ''}`.toLowerCase().includes(q))
    .filter(g => !installedOnly || summaries[g.id]?.installed)

  // arrow keys move between cards
  const onKey = (e: React.KeyboardEvent) => {
    const cards = [...(grid.current?.querySelectorAll<HTMLElement>('[data-game-card]') || [])]
    const i = listIndex(cards.indexOf(document.activeElement as HTMLElement), cards.length, e.key, 'both')
    if (i === null || !cards.includes(document.activeElement as HTMLElement)) return
    e.preventDefault()
    cards[i].focus()
  }

  return (
    <div className="h-full overflow-y-auto fade-in">
      <div className="max-w-screen-2xl p-6 space-y-6">
        <header className="flex items-end gap-4 flex-wrap">
          <div className="flex-1 min-w-0">
            <h1 className="text-2xl font-semibold text-hub-text">Your games</h1>
            <p className="text-sm text-hub-subtext mt-1">{librarySummary(GAMES, summaries, os, servers)}</p>
          </div>
          <Button data-pad="y" icon={<Link2 size={16} />} onClick={() => openJoin()}>Join a friend</Button>
          <Button variant="ghost" icon={<Sparkles size={16} />} onClick={openWizard}>Setup guide</Button>
        </header>

        <div ref={grid} onKeyDown={onKey} className="grid gap-4 grid-cols-[repeat(auto-fill,minmax(260px,1fr))]">
          {list.map((g, i) => <GameCard key={g.id} game={g} first={i === 0} />)}
        </div>
        {list.length === 0 && (
          <EmptyState compact icon={<Search size={24} />} title="No games match"
            body={installedOnly ? 'Only installed games are shown.' : `Nothing called "${query}".`}
            action={{ label: 'Show all games', onClick: () => { setQuery(''); setInstalledOnly(false) } }} />
        )}
        <p className="text-xs text-hub-muted">More games are on the way. Each one gets servers, mods and configs in the same place.</p>
      </div>
    </div>
  )
}
