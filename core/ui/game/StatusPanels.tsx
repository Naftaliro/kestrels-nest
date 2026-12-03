// The panels a tab shows when the game itself has nothing to show there: "coming soon" (the
// game's roadmap line) and "not on your OS" (a line from unsupportedLines.ts, then the facts).

import { Hourglass, Ghost } from 'lucide-react'
import type { Capability, GameDescriptor, HostPlatform } from '../../../shared/games/types'
import { TAB_LABELS, type CapabilitySupport } from '../../../games/index'
import { OS_NAMES, ACCENT_HEX } from '../art'
import { unsupportedText } from './unsupportedLines'
import { FixCard } from '../components/OurFix'

export function ComingSoon({ game, tab }: { game: GameDescriptor; tab: Capability }) {
  return (
    <div className="h-full flex items-center justify-center p-8">
      <div className="max-w-lg text-center space-y-3">
        <Hourglass size={36} className="mx-auto" style={{ color: ACCENT_HEX[game.art.accent] }} />
        <h2 className="text-lg font-semibold text-hub-text">{TAB_LABELS[tab]} for {game.name} is coming soon</h2>
        <p className="text-sm text-hub-subtext">{game.roadmap?.[tab] || "It's on the list."}</p>
      </div>
    </div>
  )
}

export function NotOnThisOs({ game, tab, os, support, fixesOn, onFixes }: {
  game: GameDescriptor; tab: Capability; os: HostPlatform; support: CapabilitySupport; fixesOn: string[]; onFixes: (on: string[]) => void
}) {
  const t = unsupportedText({ game: game.name, os: OS_NAMES[os], area: support.area, level: support.level, note: support.note, tab })
  return (
    <div className="h-full flex items-center justify-center p-8">
      <div className="max-w-lg text-center space-y-3">
        <Ghost size={40} className={`mx-auto ${t.planned ? 'text-hub-blue' : 'text-hub-peach'}`} />
        <h2 className="text-lg font-semibold text-hub-text">{t.headline}</h2>
        <p className="text-sm text-hub-text">{t.facts}</p>
        {t.explain && <p className="text-sm text-hub-subtext">{t.explain}</p>}
        {t.note && <p className="text-sm text-hub-subtext border border-hub-border rounded-md px-3 py-2 bg-hub-mantle">{t.note}</p>}
        {support.fixes.length > 0 && (
          <div className="pt-2 space-y-2">
            <p className="text-sm text-hub-text">This doesn't normally work on {OS_NAMES[os]}, but we made a fix you can try:</p>
            {support.fixes.map(f => <FixCard key={f.id} gameId={game.id} fix={f} on={fixesOn.includes(f.id)} onChange={onFixes} />)}
          </div>
        )}
      </div>
    </div>
  )
}
