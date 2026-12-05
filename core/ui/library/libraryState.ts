// What a game's card and header say about it: installed or not (or only its dedicated server),
// coming soon, or not on this OS, whether a server is here or running, and the one thing to do
// about it. Pure, so the library, the Overview and the tests agree.

import type { GameDescriptor, GameSummary, HostPlatform } from '../../../shared/games/types'
import type { Tone } from '../design/tokens'
import { usableOn } from '../../../games/index'

export type CardState = 'checking' | 'installed' | 'not-installed' | 'coming-soon' | 'unsupported'

// A game's servers right now, from the servers list (hub:servers:list): how many there are and
// how many run. Kept fresh by serverPresence.ts; detection only looks once, at start
export interface ServerPresence { servers: number; running: number }

// the second badge, for a game with a dedicated server: "Server" (one is installed here) or
// "Server running"; "Running" next to "Server only"
export interface ServerBadge { label: string; tone: Tone; dot: boolean; title: string }

export interface CardInfo {
  state: CardState
  // something of the game is on this PC: the game, or only its dedicated server
  installed: boolean
  // only the dedicated server is here, not the game (a headless box, or hosting for friends)
  serverOnly: boolean
  label: string
  tone: Tone
  // the card's main button
  action: 'open' | 'get-on-steam' | 'details'
  actionLabel: string
  server?: ServerBadge
}

const OS: Record<HostPlatform, string> = { win32: 'Windows', linux: 'Linux', darwin: 'macOS' }

// Detection found only the dedicated server (older hosts don't say so: the game's folder is
// then the server's)
export function isServerOnly(summary: GameSummary | undefined): boolean {
  const i = summary?.install
  if (!summary?.installed || !i) return false
  return i.serverOnly ?? (!!i.serverDir && i.dir === i.serverDir)
}

// Whether a dedicated server is on this PC, and running. "Installed" comes from detection
// (the startup look: the server's folder), "running" from the servers list
export function serverState(game: GameDescriptor, summary: GameSummary | undefined, presence?: ServerPresence): 'none' | 'installed' | 'running' {
  if (!game.capabilities.includes('server')) return 'none'
  if (presence?.running) return 'running'
  return summary?.install?.serverDir ? 'installed' : 'none'
}

function serverBadge(game: GameDescriptor, state: 'none' | 'installed' | 'running', serverOnly: boolean, presence?: ServerPresence): ServerBadge | undefined {
  if (state === 'running') {
    const n = presence?.running || 1
    return { label: serverOnly ? 'Running' : 'Server running', tone: 'success', dot: true, title: `${n === 1 ? 'A' : n} ${game.name} server${n === 1 ? ' is' : 's are'} running on this PC` }
  }
  if (state === 'installed' && !serverOnly) return { label: 'Server', tone: 'neutral', dot: false, title: `The ${game.name} dedicated server is installed on this PC too` }
  return undefined
}

export function cardInfo(game: GameDescriptor, summary: GameSummary | undefined, os: HostPlatform, presence?: ServerPresence): CardInfo {
  const sState = serverState(game, summary, presence)
  // a running server means the server is here, even when the startup look didn't see it yet
  const serverOnly = isServerOnly(summary) || (!summary?.installed && sState === 'running')
  const installed = !!summary?.installed || serverOnly
  const base = { installed, serverOnly }
  if (!usableOn(game, os)) return { ...base, state: 'unsupported', label: `Not on ${OS[os]}`, tone: 'neutral', action: 'details', actionLabel: 'Why not?' }
  if (game.status === 'coming-soon') return { ...base, state: 'coming-soon', label: installed ? 'Installed · coming soon' : 'Coming soon', tone: 'warn', action: 'details', actionLabel: "See what's coming" }
  if (!summary && !serverOnly) return { ...base, installed: false, state: 'checking', label: 'Checking...', tone: 'neutral', action: 'open', actionLabel: 'Open' }
  const server = serverBadge(game, sState, serverOnly, presence)
  const extra = server ? { server } : {}
  if (serverOnly) return { ...base, ...extra, state: 'installed', label: 'Server only', tone: 'info', action: 'open', actionLabel: 'Open' }
  if (installed) return { ...base, ...extra, state: 'installed', label: 'Installed', tone: 'success', action: 'open', actionLabel: 'Open' }
  if (game.steamAppId) return { ...base, ...extra, state: 'not-installed', label: 'Not installed', tone: 'neutral', action: 'get-on-steam', actionLabel: 'Get it on Steam' }
  return { ...base, ...extra, state: 'not-installed', label: 'Not installed', tone: 'neutral', action: 'open', actionLabel: 'Open' }
}

// the card's state in one line, for places with room for one (the sidebar): "Installed · Server running"
export function cardLine(info: CardInfo): string {
  return info.server ? `${info.label} · ${info.server.label}` : info.label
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
export function librarySummary(games: readonly GameDescriptor[], summaries: Record<string, GameSummary | undefined>, os: HostPlatform, presence: Record<string, ServerPresence | undefined> = {}): string {
  const infos = games.map(g => cardInfo(g, summaries[g.id], os, presence[g.id]))
  const installed = infos.filter(i => i.installed).length
  const soon = infos.filter(i => i.state === 'coming-soon').length
  const running = games.reduce((n, g) => n + (g.capabilities.includes('server') ? presence[g.id]?.running || 0 : 0), 0)
  const parts = [`${installed} installed`]
  if (running) parts.push(`${running} server${running === 1 ? '' : 's'} running`)
  if (soon) parts.push(`${soon} coming soon`)
  return parts.join(' · ')
}
