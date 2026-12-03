// What a game's card and header say about it: installed or not, coming soon, or not on this OS,
// and the one thing to do about it. Pure, so the library, the Overview and the tests agree.

import type { GameDescriptor, GameSummary, HostPlatform } from '../../../shared/games/types'
import type { Tone } from '../design/tokens'
import { usableOn } from '../../../games/index'

export type CardState = 'checking' | 'installed' | 'not-installed' | 'coming-soon' | 'unsupported'

export interface CardInfo {
  state: CardState
  installed: boolean
  label: string
  tone: Tone
  // the card's main button
  action: 'open' | 'get-on-steam' | 'details'
  actionLabel: string
}

const OS: Record<HostPlatform, string> = { win32: 'Windows', linux: 'Linux', darwin: 'macOS' }

export function cardInfo(game: GameDescriptor, summary: GameSummary | undefined, os: HostPlatform): CardInfo {
  const installed = !!summary?.installed
  if (!usableOn(game, os)) return { state: 'unsupported', installed, label: `Not on ${OS[os]}`, tone: 'neutral', action: 'details', actionLabel: 'Why not?' }
  if (game.status === 'coming-soon') return { state: 'coming-soon', installed, label: installed ? 'Installed · coming soon' : 'Coming soon', tone: 'warn', action: 'details', actionLabel: "See what's coming" }
  if (!summary) return { state: 'checking', installed: false, label: 'Checking...', tone: 'neutral', action: 'open', actionLabel: 'Open' }
  if (installed) return { state: 'installed', installed, label: 'Installed', tone: 'success', action: 'open', actionLabel: 'Open' }
  if (game.steamAppId) return { state: 'not-installed', installed, label: 'Not installed', tone: 'neutral', action: 'get-on-steam', actionLabel: 'Get it on Steam' }
  return { state: 'not-installed', installed, label: 'Not installed', tone: 'neutral', action: 'open', actionLabel: 'Open' }
}

// "3 minutes ago", "yesterday", for last backups and last played
export function timeAgo(iso: string | number | undefined, now = Date.now()): string {
  if (iso === undefined) return ''
  const t = typeof iso === 'number' ? iso : Date.parse(iso)
  if (!Number.isFinite(t)) return ''
  const s = Math.max(0, (now - t) / 1000)
  if (s < 60) return 'just now'
  const m = Math.floor(s / 60)
  if (m < 60) return m === 1 ? 'a minute ago' : `${m} minutes ago`
  const h = Math.floor(m / 60)
  if (h < 24) return h === 1 ? 'an hour ago' : `${h} hours ago`
  const d = Math.floor(h / 24)
  if (d === 1) return 'yesterday'
  if (d < 30) return `${d} days ago`
  const mo = Math.floor(d / 30)
  return mo <= 1 ? 'a month ago' : mo < 12 ? `${mo} months ago` : 'over a year ago'
}

// The summary line under "Your games"
export function librarySummary(games: readonly GameDescriptor[], summaries: Record<string, GameSummary | undefined>, os: HostPlatform): string {
  const infos = games.map(g => cardInfo(g, summaries[g.id], os))
  const installed = infos.filter(i => i.installed).length
  const soon = infos.filter(i => i.state === 'coming-soon').length
  const parts = [`${installed} installed`]
  if (soon) parts.push(`${soon} coming soon`)
  return parts.join(' · ')
}
