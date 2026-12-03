// A game's pictures: Steam's own art when the game is installed (read from Steam's library
// cache, nothing downloaded), otherwise a Mocha placeholder in the game's accent colour.

import type { GameDescriptor } from '../../../shared/games/types'
import { ACCENT_HEX, MOCHA } from '../design/tokens'
import { useSteamArt } from '../art'

export function GameIcon({ game, size = 36, installed }: { game: GameDescriptor; size?: number; installed?: boolean }) {
  const hex = ACCENT_HEX[game.art.accent]
  const art = useSteamArt(game.id, installed)
  // Steam's capsule (tall) or header (wide) picture, cropped to the tile
  const pic = art.capsule || art.header
  if (pic) return <img src={pic} alt="" className="rounded-lg object-cover flex-shrink-0 fade-in" style={{ width: size, height: size, border: `1px solid ${hex}55` }} />
  return (
    <div aria-hidden className="rounded-lg flex items-center justify-center font-bold flex-shrink-0"
      style={{ width: size, height: size, background: `linear-gradient(135deg, ${hex}40, ${hex}14)`, color: hex, border: `1px solid ${hex}55`, fontSize: size * 0.36 }}>
      {game.art.initials}
    </div>
  )
}

// The wide picture on library cards and the Overview (Steam's header is 460x215)
export function GameBanner({ game, installed, className = '', showName = true }: { game: GameDescriptor; installed?: boolean; className?: string; showName?: boolean }) {
  const hex = ACCENT_HEX[game.art.accent]
  const art = useSteamArt(game.id, installed)
  if (art.header) return <img src={art.header} alt="" className={`w-full h-full object-cover fade-in ${className}`} />
  return (
    <div aria-hidden className={`w-full h-full relative overflow-hidden flex items-end ${className}`}
      style={{
        background: `radial-gradient(120% 140% at 100% 0%, ${hex}55, transparent 55%), linear-gradient(160deg, ${MOCHA.surface0}, ${MOCHA.mantle})`,
      }}>
      {/* soft diagonal lines, so a placeholder still looks made on purpose */}
      <div className="absolute inset-0 opacity-[0.07]"
        style={{ backgroundImage: `repeating-linear-gradient(135deg, ${hex} 0 2px, transparent 2px 14px)` }} />
      <span className="absolute -right-3 -top-6 font-black leading-none select-none" style={{ color: `${hex}26`, fontSize: '7rem' }}>{game.art.initials}</span>
      {showName && (
        <span className="relative m-4 text-lg font-bold leading-tight" style={{ color: hex }}>{game.name}</span>
      )}
    </div>
  )
}
