// A ServerController for a game whose server the core runs (SupervisedServer): the game
// builds the command line and reads the log, the supervisor does the rest. Games with their
// own lifecycle (CustomServer) bring their own controller.

import type { CoreContext, ServerController, ServerEvent, ServerProfileBase, SupervisedServer, ServerState } from '../../../shared/games/types'
import { ProcessSupervisor, type SupervisorDeps } from './supervisor'

export function supervisedController<P extends ServerProfileBase>(
  provider: SupervisedServer<P>, ctx: () => CoreContext, deps: SupervisorDeps,
): ServerController & { supervisor: ProcessSupervisor } {
  // players as the game's log says, per server
  const online = new Map<string, Map<string, { name: string; id?: string }>>()
  const supervisor = new ProcessSupervisor({
    ...deps,
    onEvent: (id: string, e: ServerEvent) => {
      const list = online.get(id) || new Map()
      online.set(id, list)
      if (e.kind === 'player-joined') list.set(e.id || e.name, { name: e.name, ...(e.id ? { id: e.id } : {}) })
      if (e.kind === 'player-left') list.delete(e.id || e.name)
      deps.onEvent?.(id, e)
    },
    onState: (id: string, s: ServerState, detail?: string) => {
      if (s === 'stopped' || s === 'crashed') online.delete(id)
      deps.onState?.(id, s, detail)
    },
  })
  const profile = async (id: string) => (await provider.profiles(ctx())).find(p => p.id === id)
  return {
    supervisor,
    profiles: () => provider.profiles(ctx()),
    state: async (id) => supervisor.state(id),
    start: async (id) => {
      const p = await profile(id)
      if (!p) return { success: false, message: 'That server is no longer in your list.' }
      try {
        const c = ctx()
        await supervisor.start(id, provider.buildLaunch(p, c), {
          readyPattern: provider.readyPattern,
          crashPatterns: provider.crashPatterns,
          logFiles: provider.logFiles?.(p, c),
          stopTimeoutMs: provider.stopTimeoutMs,
          ...(provider.stop ? { gracefulStop: h => provider.stop!(h, c) } : {}),
          ...(provider.parseLine ? { parseLine: (line: string) => provider.parseLine!(line, p) } : {}),
        })
        return { success: true }
      } catch (e) {
        return { success: false, message: e instanceof Error ? e.message : String(e) }
      }
    },
    stop: async (id) => { await supervisor.stop(id); return { success: true } },
    players: async (id) => {
      const h = supervisor.handle(id)
      if (h && provider.players) return provider.players(h, ctx())
      return [...(online.get(id)?.values() || [])]
    },
  }
}
