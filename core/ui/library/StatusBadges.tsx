// A game's state as badges: "Installed" / "Server only" / "Not installed" ..., and for a game
// with a dedicated server, a second one when its server is here ("Server") or running. The same
// on the library cards, the game's header and Overview, and the setup guide.

import type { CardInfo } from './libraryState'
import { Badge } from '../ds'

export function StatusBadges({ info, className = '' }: { info: CardInfo; className?: string }) {
  return (
    <span className={`inline-flex items-center gap-1.5 flex-wrap ${className}`}>
      <MainBadge info={info} />
      <ServerBadgeView info={info} />
    </span>
  )
}

// the two on their own, for a layout that puts them apart (the library card)
export function MainBadge({ info }: { info: CardInfo }) {
  return (
    <Badge tone={info.tone} dot={info.state === 'installed'}
      title={info.serverOnly ? "Only the game's dedicated server is on this PC, not the game itself" : undefined}>
      {info.label}
    </Badge>
  )
}

export function ServerBadgeView({ info }: { info: CardInfo }) {
  return info.server ? <Badge tone={info.server.tone} dot={info.server.dot} title={info.server.title}>{info.server.label}</Badge> : null
}
