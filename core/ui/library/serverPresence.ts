// Which games have servers running right now, for the library's "Server running" badges. Asks
// the servers list (hub:servers:list: the game's own server profiles and the supervisor's
// state, both already in memory or small files) for each game that has a server here, at start
// and every 10 s. No disk scans and nothing that runs SteamCMD: whether a server is installed
// comes from detection at start (GameInstall.serverDir).

import { GAMES, capabilitySupport } from '../../../games/index'
import { hostPlatform } from '../art'
import { useShell } from '../store'
import type { ServerPresence } from './libraryState'

const EVERY_MS = 10_000
const LIVE = ['starting', 'running', 'stopping']

// the servers list answered: how many servers, how many up (starting and stopping count: the
// server is there and busy)
export function presenceOf(r: unknown): ServerPresence | null {
  const res = r as { success?: boolean; servers?: Array<{ state?: string }> } | null
  if (!res?.success || !Array.isArray(res.servers)) return null
  return { servers: res.servers.length, running: res.servers.filter(s => LIVE.includes(String(s?.state))).length }
}

export function serverGameIds(): string[] {
  const os = hostPlatform()
  return GAMES.filter(g => g.status === 'ready' && g.capabilities.includes('server') && capabilitySupport(g, os, 'server').usable).map(g => g.id)
}

// A game's own events (window.hub.games.<id>.on): the servers the core runs send
// 'server:state' each time one starts, comes up or stops. Returns how to stop listening
type GameEvents = { on?: (channel: string, fn: (...a: unknown[]) => void) => unknown }
export function onServerState(game: GameEvents | undefined, fn: () => void): () => void {
  const off = typeof game?.on === 'function' ? game.on('server:state', () => fn()) : null
  return typeof off === 'function' ? (off as () => void) : () => undefined
}

export function startServerPresence(): () => void {
  let alive = true
  const ids = serverGameIds()
  const lookAt = async (id: string) => {
    const p = presenceOf(await window.hub?.servers.list(id).catch(() => null))
    if (p && alive) useShell.getState().setServers(id, p)
  }
  const look = async () => {
    for (const id of ids) {
      if (!alive) return
      await lookAt(id)
    }
  }
  void look()
  // the 10 s check skips while the window is hidden; catch up the moment it shows again, and
  // straight away when one of a game's servers changes state (a stopped server kept its
  // "Running" badge for up to 10 s, or for as long as the window had been covered)
  const t = setInterval(() => { if (!document.hidden) void look() }, EVERY_MS)
  const onVisible = () => { if (!document.hidden) void look() }
  document.addEventListener('visibilitychange', onVisible)
  const games = (window.hub as unknown as { games?: Record<string, GameEvents> } | undefined)?.games
  const offs = ids.map(id => onServerState(games?.[id], () => { void lookAt(id) }))
  return () => { alive = false; clearInterval(t); document.removeEventListener('visibilitychange', onVisible); for (const off of offs) off() }
}
