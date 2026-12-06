// A ServerController for a game whose server the core runs (SupervisedServer): the game
// builds the command line and reads the log, the supervisor does the rest. Games with their
// own lifecycle (CustomServer) bring their own controller.
//
// On top of the supervisor, for games that give an admin API (SupervisedServer.adminApi):
//   - a LaunchSpec stop of 'admin-api' goes through the API's gracefulStop (save, then shut
//     down), and stop() says whether the save was confirmed or the server had to be killed
//   - players are polled while it runs and joins/leaves become events (playerPoller.ts)
// and for games with pre-start checks (SupervisedServer.preStart): start() refuses while an
// 'error' problem is there and hands the problems back; fixes are run here (server stopped)
// and their undo points kept (preStartUndo.ts).

import type { CoreContext, PlayerInfo, PreStartProblem, PreStartUndo, ServerController, ServerEvent, ServerProcessSpec, ServerProfileBase, SupervisedServer, ServerState } from '../../../shared/games/types'
import { ProcessSupervisor, readRunRecords, type SupervisorDeps, type SuperviseOptions } from './supervisor'
import { startPlayerPoller, type PlayerPoller } from './playerPoller'
import { addUndo, dropUndo, listUndos, takeUndo } from './preStartUndo'

export interface SupervisedControllerDeps extends SupervisorDeps {
  // where pre-start fixes keep their undo points (none: fixes can't be undone, so they're refused)
  preStartDir?: string
  // the player poller's timer (tests)
  pollTimer?: (fn: () => void, ms: number) => { clear(): void }
  // something every start waits for first (the startup recovery of half-done mod changes)
  waitBeforeStart?: () => Promise<unknown>
}

export type SupervisedServerController = ServerController & {
  supervisor: ProcessSupervisor
  adoptRunning: () => Promise<string[]>
  labelOf: (id: string) => string | undefined
  // true while servers left running from before are still being looked for (starts wait)
  checkingLeftRunning: () => boolean
}

export function supervisedController<P extends ServerProfileBase>(
  provider: SupervisedServer<P>, ctx: () => CoreContext, deps: SupervisedControllerDeps,
): SupervisedServerController {
  // players as the game's log (or its admin API) says, per server
  const online = new Map<string, Map<string, PlayerInfo>>()
  const profile = async (id: string) => (await provider.profiles(ctx())).find(p => p.id === id)
  // the profile each running server started with, for the game's onState hook
  const started = new Map<string, P>()
  const pollers = new Map<string, PlayerPoller>()
  // what the last admin-api stop said, per server
  const stopReports = new Map<string, { saved: boolean; shutdownAccepted: boolean; message?: string }>()
  // starts in flight (checks, beforeStart, spawn): a second Start of the same server in that
  // time is refused instead of making a second copy
  const starting = new Set<string>()
  // the search for servers an earlier run left running; starts and states wait for it, so a
  // server kept running from before is never started a second time
  let adoption: Promise<unknown> | null = null
  let adopting = false
  const adopted = async () => { if (adoption) await adoption.catch(() => undefined) }

  const onEvent = (id: string, e: ServerEvent) => {
    const list = online.get(id) || new Map()
    online.set(id, list)
    if (e.kind === 'player-joined') list.set(e.id || e.name, { name: e.name, ...(e.id ? { id: e.id } : {}) })
    if (e.kind === 'player-left') list.delete(e.id || e.name)
    deps.onEvent?.(id, e)
  }

  const startPolling = (id: string, p: P) => {
    if (pollers.has(id)) return
    let api
    try { api = provider.adminApi?.(p, ctx()) } catch { api = null }
    if (!api?.players) return
    const fetchPlayers = api.players.bind(api)
    pollers.set(id, startPlayerPoller({ fetch: fetchPlayers, onEvent: e => onEvent(id, e), intervalMs: provider.playerPollMs, ...(deps.pollTimer ? { setTimer: deps.pollTimer } : {}) }))
    void pollers.get(id)!.pollNow()
  }
  const stopPolling = (id: string) => {
    const poller = pollers.get(id)
    if (!poller) return
    pollers.delete(id)
    poller.stop()
  }

  const supervisor = new ProcessSupervisor({
    ...deps,
    onEvent,
    onState: (id: string, s: ServerState, detail?: string) => {
      const p = started.get(id)
      if (s === 'running' && p) startPolling(id, p)
      if (s === 'stopped' || s === 'crashed') { stopPolling(id); online.delete(id) }
      if (p) { try { provider.onState?.(p, s, ctx(), detail) } catch { /* the game's hook never breaks the server */ } }
      if (s === 'stopped' || s === 'crashed') started.delete(id)
      deps.onState?.(id, s, detail)
    },
  })

  const gracefulFor = (p: P, c: CoreContext): SuperviseOptions['gracefulStop'] => {
    if (provider.stop) return h => provider.stop!(h, c)
    if (!provider.adminApi) return undefined
    return async () => {
      stopReports.delete(p.id)
      const api = provider.adminApi!(p, c)
      if (!api) return
      try {
        stopReports.set(p.id, await api.gracefulStop())
      } catch (e) {
        stopReports.set(p.id, { saved: false, shutdownAccepted: false, message: e instanceof Error ? e.message : String(e) })
      }
      const r = stopReports.get(p.id)!
      if (!r.shutdownAccepted) deps.onLine?.(p.id, `The server couldn't be asked to save and stop${r.message ? `: ${r.message}` : ''}. It will be closed after the timeout.`)
    }
  }

  const optionsFor = (p: P, c: CoreContext): SuperviseOptions => {
    const graceful = gracefulFor(p, c)
    return {
      readyPattern: provider.readyPattern,
      crashPatterns: provider.crashPatterns,
      logFiles: provider.logFiles?.(p, c),
      stopTimeoutMs: provider.stopTimeoutMs,
      ...(graceful ? { gracefulStop: graceful } : {}),
      ...(provider.parseLine ? { parseLine: (line: string) => provider.parseLine!(line, p) } : {}),
      ...(provider.cleanLine ? { cleanLine: provider.cleanLine } : {}),
    }
  }

  // one process of a server made of several (SupervisedServer.processes)
  const partOptions = (p: P, c: CoreContext, part: ServerProcessSpec): SuperviseOptions => {
    const base = optionsFor(p, c)
    return {
      ...base,
      readyPattern: part.readyPattern || provider.readyPattern,
      logFiles: part.logFiles || [],
      ...(provider.parseLine ? { parseLine: (line: string) => provider.parseLine!(line, p, part.id) } : {}),
    }
  }

  const checks = async (p: P): Promise<PreStartProblem[]> => {
    if (!provider.preStart) return []
    const list = await provider.preStart.check(p, ctx())
    return Array.isArray(list) ? list : []
  }

  const startOne = async (id: string): Promise<Awaited<ReturnType<ServerController['start']>>> => {
    const p = await profile(id)
    if (!p) return { success: false, message: 'That server is no longer in your list.' }
    // a server found still running from before counts as running
    if (supervisor.isRunning(id)) return { success: false, message: 'That server is already running.' }
    try {
      const c = ctx()
      const problems = await checks(p)
      const blocking = problems.filter(x => x.level === 'error')
      if (blocking.length) return { success: false, message: `${blocking[0].title}. ${blocking[0].message}`, problems }
      const why = await provider.beforeStart?.(p, c)
      if (why) return { success: false, message: why }
      started.set(id, p)
      const parts = provider.processes?.(p, c)
      if (parts) await supervisor.startGroup(id, parts.map(part => ({ id: part.id, label: part.label, spec: part.launch, opts: partOptions(p, c, part) })))
      else await supervisor.start(id, provider.buildLaunch(p, c), optionsFor(p, c))
      return { success: true }
    } catch (e) {
      started.delete(id)
      return { success: false, message: e instanceof Error ? e.message : String(e) }
    }
  }

  return {
    supervisor,
    labelOf: (id) => started.get(id)?.name,
    checkingLeftRunning: () => adopting,
    profiles: () => provider.profiles(ctx()),
    state: async (id) => { await adopted(); return supervisor.state(id) },
    start: async (id) => {
      // taken before the first await: a double click (or Start in two places) can't race
      if (starting.has(id) || supervisor.isRunning(id)) return { success: false, message: 'That server is already starting or running.' }
      starting.add(id)
      try {
        await adopted()
        await deps.waitBeforeStart?.().catch(() => undefined)
        return await startOne(id)
      } finally {
        starting.delete(id)
      }
    },
    stop: async (id) => {
      const wasRunning = supervisor.isRunning(id)
      stopReports.delete(id)
      const { killed } = await supervisor.stop(id)
      const report = stopReports.get(id)
      stopReports.delete(id)
      if (!wasRunning) return { success: true }
      if (!report) return { success: true, killed, ...(killed ? { message: "It didn't stop in time, so it was closed. The last few minutes of play may not be saved." } : {}) }
      if (killed) return { success: true, killed, saved: report.saved, message: report.saved ? "It saved, but didn't close in time, so it was closed." : "It couldn't be asked to save and didn't close in time, so it was closed. The last few minutes of play may not be saved." }
      return { success: true, killed, saved: report.saved, ...(report.saved ? {} : { message: report.message || "The world wasn't confirmed saved before it stopped." }) }
    },
    players: async (id) => {
      const h = supervisor.handle(id)
      if (h && provider.players) return provider.players(h, ctx())
      const poller = pollers.get(id)
      if (poller) return poller.current()
      return [...(online.get(id)?.values() || [])]
    },
    preStartChecks: async (id) => {
      const p = await profile(id)
      if (!p) throw new Error('That server is no longer in your list.')
      return checks(p)
    },
    fixPreStart: async (id, problemId) => {
      const p = await profile(id)
      if (!p) return { success: false, message: 'That server is no longer in your list.' }
      if (!provider.preStart) return { success: false, message: 'Nothing to fix here.' }
      if (supervisor.isRunning(id)) return { success: false, message: 'Stop the server first: it would undo the fix when it saves.' }
      if (!deps.preStartDir) return { success: false, message: "This fix can't be undone here, so it wasn't made." }
      if (!(await checks(p)).some(x => x.id === problemId && x.fix)) return { success: false, message: "That's already sorted out." }
      const r = await provider.preStart.fix(p, problemId, ctx())
      if (!r.success) return { success: false, message: r.message || "The fix didn't work." }
      const undo = r.undo ? addUndo(deps.preStartDir, id, r.undo) : undefined
      return { success: true, ...(r.message ? { message: r.message } : {}), ...(undo ? { undo } : {}) }
    },
    undoPreStartFix: async (id, undoId) => {
      const p = await profile(id)
      if (!p) return { success: false, message: 'That server is no longer in your list.' }
      if (!provider.preStart || !deps.preStartDir) return { success: false, message: 'Nothing to undo.' }
      if (supervisor.isRunning(id)) return { success: false, message: 'Stop the server first.' }
      const u: PreStartUndo | null = takeUndo(deps.preStartDir, id, undoId)
      if (!u) return { success: false, message: 'That was already undone.' }
      const r = await provider.preStart.undo(p, u, ctx())
      if (r.success) dropUndo(deps.preStartDir, id, undoId)
      return r
    },
    preStartUndos: async (id) => (deps.preStartDir ? listUndos(deps.preStartDir, id) : []),
    command: async (id, line, part) => {
      const h = supervisor.handle(id, part)
      return !!h && h.write(line)
    },
    // servers an earlier run of the app left running (the user chose "keep running"):
    // followed again. Returns their profile ids
    adoptRunning: () => {
      const run = adoptAll()
      adopting = true
      adoption = run.finally(() => { adopting = false })
      return run
    },
  }

  async function adoptAll(): Promise<string[]> {
    if (!deps.runDir) return []
    const out: string[] = []
    for (const rec of readRunRecords(deps.runDir)) {
      const p = await profile(rec.profileId)
      if (!p) continue
      const c = ctx()
      started.set(rec.profileId, p)
      if (await supervisor.adopt(rec, optionsFor(p, c))) { out.push(rec.profileId); startPolling(rec.profileId, p) }
      else started.delete(rec.profileId)
    }
    return out
  }
}
