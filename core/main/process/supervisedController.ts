// A ServerController for a game whose server the core runs (SupervisedServer): the game
// builds the command line and reads the log, the supervisor does the rest. Games with their
// own lifecycle (CustomServer) bring their own controller.

import type { CoreContext, ServerController, ServerEvent, ServerProfileBase, SupervisedServer, ServerState } from '../../../shared/games/types'
import { ProcessSupervisor, readRunRecords, type SupervisorDeps, type SuperviseOptions } from './supervisor'

export function supervisedController<P extends ServerProfileBase>(
  provider: SupervisedServer<P>, ctx: () => CoreContext, deps: SupervisorDeps,
): ServerController & { supervisor: ProcessSupervisor; adoptRunning: () => Promise<string[]>; labelOf: (id: string) => string | undefined } {
  // players as the game's log says, per server
  const online = new Map<string, Map<string, { name: string; id?: string }>>()
  const profile = async (id: string) => (await provider.profiles(ctx())).find(p => p.id === id)
  // the profile each running server started with, for the game's onState hook
  const started = new Map<string, P>()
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
      const p = started.get(id)
      if (p) { try { provider.onState?.(p, s, ctx(), detail) } catch { /* the game's hook never breaks the server */ } }
      if (s === 'stopped' || s === 'crashed') started.delete(id)
      deps.onState?.(id, s, detail)
    },
  })
  const optionsFor = (p: P, c: CoreContext): SuperviseOptions => ({
    readyPattern: provider.readyPattern,
    crashPatterns: provider.crashPatterns,
    logFiles: provider.logFiles?.(p, c),
    stopTimeoutMs: provider.stopTimeoutMs,
    ...(provider.stop ? { gracefulStop: h => provider.stop!(h, c) } : {}),
    ...(provider.parseLine ? { parseLine: (line: string) => provider.parseLine!(line, p) } : {}),
  })
  return {
    supervisor,
    labelOf: (id) => started.get(id)?.name,
    profiles: () => provider.profiles(ctx()),
    state: async (id) => supervisor.state(id),
    start: async (id) => {
      const p = await profile(id)
      if (!p) return { success: false, message: 'That server is no longer in your list.' }
      if (supervisor.isRunning(id)) return { success: false, message: 'That server is already running.' }
      try {
        const c = ctx()
        const why = await provider.beforeStart?.(p, c)
        if (why) return { success: false, message: why }
        started.set(id, p)
        await supervisor.start(id, provider.buildLaunch(p, c), optionsFor(p, c))
        return { success: true }
      } catch (e) {
        started.delete(id)
        return { success: false, message: e instanceof Error ? e.message : String(e) }
      }
    },
    stop: async (id) => { await supervisor.stop(id); return { success: true } },
    players: async (id) => {
      const h = supervisor.handle(id)
      if (h && provider.players) return provider.players(h, ctx())
      return [...(online.get(id)?.values() || [])]
    },
    // servers an earlier run of the app left running (the user chose "keep running"):
    // followed again. Returns their profile ids
    adoptRunning: async () => {
      if (!deps.runDir) return []
      const out: string[] = []
      for (const rec of readRunRecords(deps.runDir)) {
        const p = await profile(rec.profileId)
        if (!p) continue
        const c = ctx()
        started.set(rec.profileId, p)
        if (await supervisor.adopt(rec, optionsFor(p, c))) out.push(rec.profileId)
        else started.delete(rec.profileId)
      }
      return out
    },
  }
}
