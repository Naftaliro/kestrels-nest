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

export function startServerPresence(): () => void {
  let alive = true
  const ids = serverGameIds()
  const look = async () => {
    for (const id of ids) {
      if (!alive) return
      const p = presenceOf(await window.hub?.servers.list(id).catch(() => null))
      if (p && alive) useShell.getState().setServers(id, p)
    }
  }
  void look()
  const t = setInterval(() => { if (!document.hidden) void look() }, EVERY_MS)
  return () => { alive = false; clearInterval(t) }
}
