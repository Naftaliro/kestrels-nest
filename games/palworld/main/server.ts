// Palworld's dedicated servers, run by the core's process supervisor: the real server binary
// started directly (so the PID is the server's) with -stdout -FullStdOutLogOutput (or nothing
// arrives until it exits), ready when it prints "Running Palworld dedicated server on :<port>",
// stopped through its REST admin API (save, then shutdown with an in-game countdown; the core
// kills it only after a timeout), players polled from the API. Before every start: the app's
// own values go back into PalWorldSettings.ini, and the pre-start checks catch a WorldOption.sav
// that would make the server ignore those settings.

import { chmodSync, copyFileSync, existsSync, renameSync } from 'fs'
import type { AdminApiProvider, CoreContext, LaunchSpec, PlayerInfo, PreStartProblem, ServerEvent, ServerProfileBase, ServerState, SupervisedServer } from '../../../shared/games/types'
import { buildLaunch } from '../shared/launch'
import { PalLogTracker, READY_PATTERN, repairLine } from '../shared/logParser'
import { createPalworldApi, gracefulStop, waitForApi, type PalPlayer, type PalworldApi } from '../shared/restApi'
import { launchProfile, portClash, serverPorts, type StoredServer } from '../shared/storedServer'
import { preStartProblems, PROBLEM, disabledWorldOptionName } from '../shared/preStart'
import { LINUX_STEAMCLIENT, WORLD_OPTION_FILE } from '../shared/constants'
import { joinPath, serverPaths } from '../shared/paths'
import { PALWORLD_SERVER_TEMPLATE } from '../shared/serverTemplate'
import { checkServerInstall } from '../../../shared/steam/serverTemplate'
import { getServer, listServers, saveServer } from './store'
import { logFileOf } from './paths'
import { ensureSettings, apiPasswordOf, platformOf } from './settingsFile'
import { activeWorld, takeSnapshot } from './saves'
import { realProbe } from './fsProbe'
import { logLine, startLog, flushLog } from './log'
import { errorText } from '../../../shared/errorText'

export interface PalworldProfile extends ServerProfileBase {
  port: number
  restPort: number
}

// What the window shows about a running server, beyond its state
export interface LiveInfo {
  ready: boolean
  version?: string
  worldId?: string
  serverName?: string
  // the app can't control it (a wrong or missing admin password): why, in words
  apiProblem?: string
  players: Array<PlayerInfo & { level?: number; ping?: number }>
  problems: string[]
}

const trackers = new Map<string, PalLogTracker>()
const live = new Map<string, { version?: string; worldId?: string; serverName?: string; apiProblem?: string }>()
const timers = new Map<string, ReturnType<typeof setInterval>>()
const lastSnap = new Map<string, number>()
const playedSince = new Map<string, boolean>()
const lastPlayers = new Map<string, PalPlayer[]>()

// fetch for the admin API (tests swap it)
let fetchImpl: typeof globalThis.fetch = (...a) => globalThis.fetch(...a)
export function setFetch(f: typeof globalThis.fetch) { fetchImpl = f }

export function toProfile(s: StoredServer): PalworldProfile {
  return { id: s.id, name: s.name, installDir: s.installDir, port: s.port, restPort: s.restPort, ports: serverPorts(s) }
}

export function apiFor(ctx: CoreContext, s: StoredServer, timeoutMs = 5000): PalworldApi {
  return createPalworldApi({ port: s.restPort, adminPassword: apiPasswordOf(ctx, s), fetch: fetchImpl as never, timeoutMs })
}

export function liveInfo(id: string): LiveInfo | null {
  const t = trackers.get(id)
  if (!t) return null
  const l = live.get(id) || {}
  return {
    ready: t.ready, version: l.version || t.version, worldId: l.worldId, serverName: l.serverName, apiProblem: l.apiProblem,
    players: (lastPlayers.get(id) || []).map(p => ({ name: p.name, id: p.userId, level: p.level, ping: Math.round(p.ping) })),
    problems: t.problems.slice(-5),
  }
}

export function launchFor(ctx: CoreContext, s: StoredServer): LaunchSpec {
  if (ctx.os === 'darwin') throw new Error('The Palworld server runs on Windows and Linux.')
  const { spec } = buildLaunch(launchProfile(s), { platform: platformOf(ctx), serverDir: s.installDir, shutdownWaitS: s.shutdownWaitS })
  return { ...spec, stop: { method: 'admin-api' }, needsOwnConsole: false, detachable: true }
}

export function installedAt(ctx: CoreContext, dir: string): boolean {
  return ctx.os !== 'darwin' && !!dir && checkServerInstall(PALWORLD_SERVER_TEMPLATE, platformOf(ctx), dir, realProbe).ok
}

// The checks before a start (also shown on the Server tab before anyone presses Start)
export function checksFor(ctx: CoreContext, s: StoredServer, isRunning: (id: string) => boolean): PreStartProblem[] {
  const inst = ctx.os === 'darwin' ? { ok: false, message: 'The Palworld server runs on Windows and Linux.' } : checkServerInstall(PALWORLD_SERVER_TEMPLATE, platformOf(ctx), s.installDir, realProbe)
  const others = listServers(ctx).filter(o => o.id !== s.id && isRunning(o.id))
  return preStartProblems({ installed: inst.ok, installMessage: inst.message, activeWorld: inst.ok ? activeWorld(ctx, s) : undefined, clash: portClash(s, others) })
}

// "Use my settings": the WorldOption.sav of the world the server loads is renamed (never
// deleted); undo renames it back if nothing took its place
function setAsideWorldOption(ctx: CoreContext, s: StoredServer, now = new Date()) {
  const w = activeWorld(ctx, s)
  if (!w?.hasWorldOption) return { success: false, message: "That's already sorted out." }
  const plat = platformOf(ctx)
  const from = joinPath(plat, w.path, WORLD_OPTION_FILE)
  const name = disabledWorldOptionName(now)
  renameSync(from, joinPath(plat, w.path, name))
  return { success: true, undo: { problemId: PROBLEM.worldOption, label: "Put the world's own settings file back", data: { world: w.id, file: name } } }
}

function putBackWorldOption(ctx: CoreContext, s: StoredServer, data: Record<string, string> | undefined) {
  const plat = platformOf(ctx)
  const world = data?.world || ''
  const file = data?.file || ''
  if (!/^[0-9A-F]{32}$/i.test(world) || !file.startsWith(`${WORLD_OPTION_FILE}.disabled-by-kestrels-nest-`) || /[\\/]/.test(file)) return { success: false, message: 'That undo point is broken.' }
  const dir = joinPath(plat, serverPaths(plat, s.installDir).saveRoot, world)
  const from = joinPath(plat, dir, file)
  const to = joinPath(plat, dir, WORLD_OPTION_FILE)
  if (!existsSync(from)) return { success: false, message: 'The file that was set aside is gone.' }
  if (existsSync(to)) return { success: false, message: 'The world already has a new settings file of its own; nothing was changed.' }
  renameSync(from, to)
  return { success: true }
}

// Linux: what PalServer.sh does before every start (the server binary needs steamclient.so
// next to it), kept inside the install folder
function prepareLinux(s: StoredServer) {
  const from = joinPath('linux', s.installDir, LINUX_STEAMCLIENT.from)
  const to = joinPath('linux', s.installDir, LINUX_STEAMCLIENT.to)
  if (existsSync(from)) copyFileSync(from, to)
  const exe = serverPaths('linux', s.installDir).binary
  if (existsSync(exe)) chmodSync(exe, 0o755)
}

export function eventsOf(id: string, line: string, logFile?: string): ServerEvent[] {
  let t = trackers.get(id)
  if (!t) { t = new PalLogTracker(); trackers.set(id, t) }
  if (logFile) logLine(logFile, line)
  return t.feed(line)
}

export function palworldServer(isRunning: (id: string) => boolean, ctxOf?: () => CoreContext): SupervisedServer<PalworldProfile> {
  const provider: SupervisedServer<PalworldProfile> = {
    kind: 'supervised',
    profiles: async (ctx) => listServers(ctx).map(toProfile),
    buildLaunch: (p, ctx) => {
      const s = getServer(ctx, p.id)
      const spec = launchFor(ctx, s)
      // "Start without mods" counts once
      if (s.noModsOnce) saveServer(ctx, { ...s, noModsOnce: undefined })
      return spec
    },
    readyPattern: READY_PATTERN,
    // the "Game version is" line comes out as ASCII read as UTF-16 (CJK-looking text glued to
    // the next line); the console shows what it really says
    cleanLine: repairLine,
    parseLine: (line, p) => {
      const evs = eventsOf(p.id, line, ctxOf ? logFileOf(ctxOf(), p.id) : undefined)
      if (evs.some(e => e.kind === 'player-joined')) playedSince.set(p.id, true)
      return evs
    },
    // the countdown (up to 30 s) plus the save and the engine shutting down (about 6 s)
    stopTimeoutMs: 75_000,
    dataPaths: (p, ctx) => {
      const s = getServer(ctx, p.id)
      const plat = platformOf(ctx)
      const sp = serverPaths(plat, s.installDir)
      return [sp.saveRoot, sp.settings, sp.gameUserSettings, sp.banlist]
    },
    adminApi: (p, ctx): AdminApiProvider | null => {
      let s: StoredServer
      try { s = getServer(ctx, p.id) } catch { return null }
      const api = apiFor(ctx, s)
      return {
        waitUntilUp: async (signal) => { await waitForApi(api, { timeoutMs: 60_000, signal }) },
        gracefulStop: async (o) => gracefulStop(api, { waitSeconds: o?.waitSeconds ?? s.shutdownWaitS, ...(o?.message ? { message: o.message } : {}) }),
        save: () => api.save(),
        announce: (m) => api.announce(m),
        players: async () => {
          const list = await api.players()
          lastPlayers.set(p.id, list)
          if (list.length) playedSince.set(p.id, true)
          return list.map(x => ({ name: x.name || x.accountName || 'Player', id: x.userId || undefined, info: { level: x.level, ping: Math.round(x.ping) } }))
        },
        kick: (uid, m) => api.kick(uid, m),
        ban: (uid, m) => api.ban(uid, m),
        unban: (uid) => api.unban(uid),
      }
    },
    playerPollMs: 10_000,
    preStart: {
      check: async (p, ctx) => checksFor(ctx, getServer(ctx, p.id), isRunning),
      fix: async (p, problemId, ctx) => {
        if (problemId !== PROBLEM.worldOption) return { success: false, message: "There's no one-click fix for that." }
        return setAsideWorldOption(ctx, getServer(ctx, p.id))
      },
      undo: async (p, u, ctx) => putBackWorldOption(ctx, getServer(ctx, p.id), u.data),
    },
    beforeStart: async (p, ctx) => {
      const s = getServer(ctx, p.id)
      ensureSettings(ctx, s)
      if (ctx.os === 'linux') prepareLinux(s)
      startLog(logFileOf(ctx, s.id))
      trackers.set(s.id, new PalLogTracker())
      live.set(s.id, {})
      lastPlayers.delete(s.id)
      playedSince.set(s.id, false)
      lastSnap.set(s.id, Date.now())
    },
    onState: (p, state, ctx) => onServerState(p.id, state, ctx),
  }
  return provider
}

function onServerState(id: string, state: ServerState, ctx: CoreContext) {
  if (state === 'running' && !timers.has(id)) {
    if (!lastSnap.has(id)) lastSnap.set(id, Date.now())
    const timer = setInterval(() => { void maybeSnapshot(ctx, id) }, 60_000)
    timer.unref?.()
    timers.set(id, timer)
    void checkApi(ctx, id)
  }
  if (state === 'stopped' || state === 'crashed') {
    clearInterval(timers.get(id))
    timers.delete(id)
    flushLog(logFileOf(ctx, id))
    lastPlayers.delete(id)
    // what the server saved as it stopped (or what's there after a crash); a world that was
    // never saved has nothing to keep
    void takeSnapshot(ctx, id, state === 'crashed' ? 'crash' : 'stop')
      .catch(e => ctx.log.warn(`Backup after stop failed: ${e instanceof Error ? e.message : e}`))
    playedSince.delete(id)
    lastSnap.delete(id)
  }
}

// Once it's up: can the app talk to it? (a WorldOption.sav without an admin password locks
// the API: "Unauthorized (AdminPassword is empty)")
async function checkApi(ctx: CoreContext, id: string) {
  let s: StoredServer
  try { s = getServer(ctx, id) } catch { return }
  try {
    const info = await waitForApi(apiFor(ctx, s), { timeoutMs: 60_000 })
    live.set(id, { version: info.version, worldId: info.worldguid, serverName: info.servername })
  } catch (e) {
    live.set(id, { ...(live.get(id) || {}), apiProblem: errorText(e) })
  }
}

// Every N minutes while players are on
export async function maybeSnapshot(ctx: CoreContext, id: string, now = Date.now()) {
  let s: StoredServer
  try { s = getServer(ctx, id) } catch { return }
  const every = s.snapshots.everyMinutes
  if (!every || !playedSince.get(id)) return
  if (now - (lastSnap.get(id) || 0) < every * 60_000) return
  lastSnap.set(id, now)
  playedSince.set(id, (lastPlayers.get(id)?.length || 0) > 0)
  try {
    await takeSnapshot(ctx, id, 'auto', { extra: { players: lastPlayers.get(id)?.length || 0 } })
  } catch (e) {
    ctx.log.warn(`Automatic backup failed: ${e instanceof Error ? e.message : e}`)
  }
}

export function serverLogFile(ctx: CoreContext, id: string) { return logFileOf(ctx, id) }

// for tests
export const _internals = { trackers, live, lastPlayers, playedSince, lastSnap, setAsideWorldOption, putBackWorldOption }
