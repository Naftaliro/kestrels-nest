// Players by polling: for a server whose log says nothing about joins (or says it late), the
// core asks the game's admin API every few seconds while the server runs and turns the
// difference into 'player-joined' / 'player-left' events, exactly as a log line would.
// The list it last saw is what the window's player list shows. A failed poll keeps the last
// list (a busy server shouldn't make everyone "leave"). No Electron in here.

import type { PlayerInfo, ServerEvent } from '../../../shared/games/types'
import { diffPlayerLists } from '../../../shared/games/players'

export interface PlayerPoller {
  // the players seen by the last good poll
  current(): PlayerInfo[]
  // poll now (also what the timer runs); returns the events it produced
  pollNow(): Promise<ServerEvent[]>
  stop(): void
}

export function startPlayerPoller(o: {
  fetch: () => Promise<PlayerInfo[]>
  onEvent: (e: ServerEvent) => void
  intervalMs?: number
  setTimer?: (fn: () => void, ms: number) => { clear(): void }
}): PlayerPoller {
  let list: PlayerInfo[] = []
  let stopped = false
  let inFlight: Promise<ServerEvent[]> | null = null
  const setTimer = o.setTimer || ((fn, ms) => { const t = setInterval(fn, ms); t.unref?.(); return { clear: () => clearInterval(t) } })
  const pollNow = (): Promise<ServerEvent[]> => {
    if (stopped) return Promise.resolve([])
    if (inFlight) return inFlight
    inFlight = (async () => {
      try {
        const next = await o.fetch()
        if (stopped || !Array.isArray(next)) return []
        const events = diffPlayerLists(list, next)
        list = next
        for (const e of events) { try { o.onEvent(e) } catch { /* a listener bug never stops polling */ } }
        return events
      } catch {
        return []
      } finally {
        inFlight = null
      }
    })()
    return inFlight
  }
  const timer = setTimer(() => { void pollNow() }, o.intervalMs ?? 10_000)
  return {
    current: () => list,
    pollNow,
    stop: () => {
      stopped = true
      timer.clear()
      // everyone still listed leaves with the server
      const gone = list
      list = []
      for (const p of gone) { try { o.onEvent({ kind: 'player-left', name: p.name, ...(p.id ? { id: p.id } : {}) }) } catch { /* ignore */ } }
    },
  }
}
