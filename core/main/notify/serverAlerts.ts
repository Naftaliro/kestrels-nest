// Alerts from the core's server controller, for every game whose server the core runs
// (SupervisedServer): its state changes and log events become alerts on the bus, with no
// code in the game. Games that run their own servers (CustomServer, Project Zomboid) publish
// their own through ctx.notify.
//
//   stopped/… -> starting           server-started
//   starting  -> running            server-ready (an adopted server, already running, isn't)
//   joinable with a new join code   server-ready with the code
//   … -> stopped                    server-stopped (not after a crash)
//   … -> crashed                    server-crashed (start-failed when it never came up)
//   player-joined / player-left     with how many are on now
//   saved                           server-saved
//   problem about a mod/plugin      mod-problem

import type { ServerEvent, ServerState } from '../../../shared/games/types'
import type { AlertEvent } from '../../../shared/notify/events'

const MOD_WORDS = /\b(mod|mods|plugin|plugins|bepinex|workshop item)\b/i

export interface ServerAlertTap {
  onState(profileId: string, state: ServerState, detail?: string): void
  onEvent(profileId: string, event: ServerEvent): void
}

export function serverAlertTap(gameId: string, publish: (e: AlertEvent) => void, nameOf: (profileId: string) => string | undefined): ServerAlertTap {
  const last = new Map<string, ServerState>()
  const names = new Map<string, string>()
  const online = new Map<string, Set<string>>()
  const codes = new Map<string, string>()

  const src = (profileId: string) => {
    const n = nameOf(profileId)
    if (n) names.set(profileId, n)
    const serverName = names.get(profileId)
    return { gameId, profileId, ...(serverName ? { serverName } : {}) }
  }
  const safe = (e: AlertEvent) => { try { publish(e) } catch { /* an alert never breaks a server */ } }

  return {
    onState(profileId, state, detail) {
      const prev = last.get(profileId)
      last.set(profileId, state)
      if (state === prev) return
      const s = src(profileId)
      if (state === 'starting') { codes.delete(profileId); safe({ ...s, kind: 'server-started' }) }
      else if (state === 'running' && prev === 'starting') safe({ ...s, kind: 'server-ready', ...(codes.get(profileId) ? { joinCode: codes.get(profileId) } : {}) })
      else if (state === 'stopped' && prev && prev !== 'crashed') safe({ ...s, kind: 'server-stopped' })
      else if (state === 'crashed') safe({ ...s, kind: 'server-crashed', how: prev === 'starting' ? 'start-failed' : 'crashed', ...(detail ? { detail } : {}) })
      if (state === 'stopped' || state === 'crashed') { online.delete(profileId); codes.delete(profileId) }
    },
    onEvent(profileId, e) {
      const s = src(profileId)
      if (e.kind === 'joinable' && e.joinCode && codes.get(profileId) !== e.joinCode) {
        codes.set(profileId, e.joinCode)
        // the code usually comes after "ready": say it then. Before that, the ready alert carries it
        if (last.get(profileId) === 'running') safe({ ...s, kind: 'server-ready', joinCode: e.joinCode })
      } else if (e.kind === 'player-joined' || e.kind === 'player-left') {
        const set = online.get(profileId) || new Set<string>()
        online.set(profileId, set)
        const key = e.id || e.name
        if (e.kind === 'player-joined') {
          // the same join read twice (log and polling) is one alert
          if (set.has(key)) return
          set.add(key)
        } else set.delete(key)
        safe({ ...s, kind: e.kind, player: e.name, online: set.size })
      } else if (e.kind === 'saved') safe({ ...s, kind: 'server-saved' })
      else if (e.kind === 'problem' && MOD_WORDS.test(e.message)) safe({ ...s, kind: 'mod-problem', detail: e.message })
    },
  }
}
