// 7 Days to Die servers, run by the core's process supervisor: the server program started
// directly (so the PID is the server's) with its own serverconfig.xml and data folder, its log
// file followed, ready on "StartGame done", stopped through its admin console (telnet on this
// PC): a warning in game, saveworld (the save is confirmed by "World saved"), then shutdown,
// which saves again and quits in a few seconds. Players are listed with the console's `lp`.

import { existsSync, mkdirSync, renameSync, rmSync, chmodSync } from 'fs'
import { dirname } from 'path'
import type { AdminApiProvider, CoreContext, LaunchSpec, PlayerInfo, PreStartProblem, ServerProfileBase, ServerState, SupervisedServer } from '../../../shared/games/types'
import { checkServerInstall } from '../../../shared/steam/serverTemplate'
import { buildLaunch } from '../shared/launch'
import { READY_PATTERN, SevenDaysLogTracker } from '../shared/logParser'
import { portClash, serverPorts, type StoredServer } from '../shared/storedServer'
import { SEVENDAYS_SERVER_TEMPLATE } from '../shared/serverTemplate'
import { SERVER_BINARY, type ServerPlatform } from '../shared/constants'
import { parseSandboxOptions, type SandboxOptionLine } from '../shared/sandbox'
import { COMMANDS, playerArg, type TelnetPlayer } from '../shared/telnet'
import { getServer, listServers, saveServer } from './store'
import { logFileOf } from './paths'
import { configPathOf, ensureConfig, readConfigValues, telnetPasswordOf } from './serverConfig'
import { listPlayers, saveWorld, say, shutdown, run, waitForConsole, TelnetError, type TelnetTarget } from './telnet'
import { realProbe } from './fsProbe'
import { activeSave, takeSnapshot } from './saves'
import { modProblemsFor } from './mods'

export interface SevenDaysProfile extends ServerProfileBase {
  port: number
  telnetPort: number
}

export interface LiveInfo {
  ready: boolean
  joinable: boolean
  version?: string
  /** why the app can't talk to the admin console, in words */
  consoleProblem?: string
  players: Array<{ name: string; id?: string; level?: number; ping?: number }>
  mods: Array<{ name: string; version?: string }>
  problems: string[]
  /** the game rules the running server reports (getsandboxoptions) */
  sandbox?: { code?: string; options: SandboxOptionLine[] }
}

const trackers = new Map<string, SevenDaysLogTracker>()
// started by this app and the world not loaded yet (no "StartGame done" in the log)
const loading = new Set<string>()
const live = new Map<string, { consoleProblem?: string; sandbox?: LiveInfo['sandbox'] }>()
const lastPlayers = new Map<string, TelnetPlayer[]>()
const timers = new Map<string, ReturnType<typeof setInterval>>()
const lastSnap = new Map<string, number>()
const playedSince = new Map<string, boolean>()

export const platformOf = (ctx: CoreContext): ServerPlatform => (ctx.os === 'win32' ? 'win32' : 'linux')

export function toProfile(s: StoredServer): SevenDaysProfile {
  return { id: s.id, name: s.name, installDir: s.installDir, port: s.port, telnetPort: s.telnetPort, ports: serverPorts(s) }
}

export function telnetFor(ctx: CoreContext, s: StoredServer, timeoutMs?: number): TelnetTarget {
  const password = telnetPasswordOf(ctx, s)
  return { port: s.telnetPort, ...(password ? { password } : {}), ...(timeoutMs ? { timeoutMs } : {}) }
}

export function liveInfo(id: string): LiveInfo | null {
  const t = trackers.get(id)
  if (!t) return null
  const l = live.get(id) || {}
  return {
    ready: t.ready, joinable: t.joinable, ...(t.version ? { version: t.version } : {}), ...(l.consoleProblem ? { consoleProblem: l.consoleProblem } : {}),
    players: (lastPlayers.get(id) || []).map(p => ({ name: p.name, id: p.platformId || String(p.entityId), ...(p.level !== undefined ? { level: p.level } : {}), ...(p.ping !== undefined ? { ping: p.ping } : {}) })),
    mods: t.mods.slice(0, 200), problems: t.problems.slice(-5), ...(l.sandbox ? { sandbox: l.sandbox } : {}),
  }
}

export function installedAt(ctx: CoreContext, dir: string): boolean {
  return ctx.os !== 'darwin' && !!dir && checkServerInstall(SEVENDAYS_SERVER_TEMPLATE, platformOf(ctx), dir, realProbe).ok
}

export function launchFor(ctx: CoreContext, s: StoredServer): LaunchSpec {
  if (ctx.os === 'darwin') throw new Error('The 7 Days to Die server runs on Windows and Linux.')
  const spec = buildLaunch({ platform: platformOf(ctx), installDir: s.installDir, configFile: configPathOf(s), logFile: logFileOf(ctx, s.id) })
  return { ...spec, stop: { method: 'admin-api' }, needsOwnConsole: false, detachable: true }
}

/** The checks before a start (also shown on the Server tab before anyone presses Start). */
export function checksFor(ctx: CoreContext, s: StoredServer, isRunning: (id: string) => boolean): PreStartProblem[] {
  const out: PreStartProblem[] = []
  const inst = ctx.os === 'darwin' ? { ok: false, message: 'The 7 Days to Die server runs on Windows and Linux.' } : checkServerInstall(SEVENDAYS_SERVER_TEMPLATE, platformOf(ctx), s.installDir, realProbe)
  if (!inst.ok) out.push({ id: 'not-installed', level: 'error', title: "The 7 Days to Die server isn't installed yet", message: inst.message || 'Install it first (Server tab, "Install the server").' })
  const others = listServers(ctx).filter(o => o.id !== s.id && isRunning(o.id))
  const clash = portClash(s, others)
  if (clash) out.push({ id: 'port-clash', level: 'error', title: 'Another server is in the way', message: clash })
  if (installing.has(s.installDir)) out.push({ id: 'updating', level: 'error', title: 'The server program is being updated', message: 'Wait for the update to finish.' })
  if (inst.ok) out.push(...modProblemsFor(ctx, s))
  return out
}

/** Servers whose program is being installed or updated right now (by install folder). */
export const installing = new Set<string>()

function rotateLog(file: string) {
  mkdirSync(dirname(file), { recursive: true })
  if (!existsSync(file)) return
  const prev = `${file.slice(0, -4)}.prev.log`
  rmSync(prev, { force: true })
  try { renameSync(file, prev) } catch { /* still open somewhere: the server starts it over anyway */ }
}

export function eventsOf(id: string, line: string) {
  let t = trackers.get(id)
  if (!t) { t = new SevenDaysLogTracker(); trackers.set(id, t) }
  const events = t.feed(line)
  if (t.ready) loading.delete(id)
  return events
}

/** How long a stop waits for a world that still loads (under the 120 s stop timeout); tests shorten it. */
export const stopWaits = { consoleMs: 100_000 }

/** Save, then stop: warning in game, saveworld, shutdown. */
export async function gracefulStop(ctx: CoreContext, s: StoredServer, o: { waitSeconds?: number; message?: string } = {}) {
  const t = telnetFor(ctx, s)
  const wait = o.waitSeconds ?? s.shutdownWaitS
  let saved = false
  try {
    // Stop pressed while the world still loads (half a minute or more): the console is up after a
    // few seconds but runs no commands until the world is there; a saveworld sent earlier is never
    // answered. So the stop waits for the world, then saves and shuts down as usual (it used to
    // give up, and the server was closed by force when the stop timed out)
    const end = Date.now() + stopWaits.consoleMs
    while (loading.has(s.id) && Date.now() < end) await new Promise(r => setTimeout(r, 250))
    if (wait > 0 && (lastPlayers.get(s.id)?.length ?? 1) > 0) {
      await say(t, o.message || `The server is stopping in ${wait} seconds. The world is saved first.`).catch(() => undefined)
      await new Promise(r => setTimeout(r, wait * 1000))
    }
    saved = await saveWorld(t).catch(async (e: unknown) => {
      if (!(e instanceof TelnetError) || e.kind !== 'unreachable') return false
      // the console isn't up yet (pressed in the first seconds, or a server the app didn't
      // start): wait for it, then save
      await waitForConsole(t, { timeoutMs: stopWaits.consoleMs })
      return saveWorld(t).catch(() => false)
    })
    await shutdown(t)
    return { saved, shutdownAccepted: true }
  } catch (e) {
    return { saved, shutdownAccepted: false, message: e instanceof Error ? e.message : String(e) }
  }
}

function checkedPlayer(id: string): string {
  const p = playerArg(id)
  if (!p) throw new Error("That isn't a player.")
  return p
}

export function sevenDaysServer(isRunning: (id: string) => boolean): SupervisedServer<SevenDaysProfile> {
  return {
    kind: 'supervised',
    profiles: async (ctx) => listServers(ctx).map(toProfile),
    buildLaunch: (p, ctx) => launchFor(ctx, getServer(ctx, p.id)),
    readyPattern: READY_PATTERN,
    parseLine: (line, p) => {
      const evs = eventsOf(p.id, line)
      if (evs.some(e => e.kind === 'player-joined')) playedSince.set(p.id, true)
      return evs
    },
    logFiles: (p, ctx) => [logFileOf(ctx, p.id)],
    stopTimeoutMs: SEVENDAYS_SERVER_TEMPLATE.stop.stopTimeoutMs,
    dataPaths: (p, ctx) => {
      const s = getServer(ctx, p.id)
      return [s.dataDir]
    },
    adminApi: (p, ctx): AdminApiProvider | null => {
      let s: StoredServer
      try { s = getServer(ctx, p.id) } catch { return null }
      const t = () => telnetFor(ctx, s)
      return {
        waitUntilUp: async (signal) => { await waitForConsole(t(), { timeoutMs: 120_000, ...(signal ? { signal } : {}) }) },
        gracefulStop: (o) => gracefulStop(ctx, s, o),
        save: async () => { if (!(await saveWorld(t()))) throw new Error("The server didn't say it saved.") },
        announce: (m) => say(t(), m),
        players: async (): Promise<PlayerInfo[]> => {
          // the console only comes up with the world: until then, nobody is on
          if (!trackers.get(p.id)?.ready) return []
          const list = await listPlayers(t())
          lastPlayers.set(p.id, list)
          if (list.length) playedSince.set(p.id, true)
          return list.map(x => ({ name: x.name, id: x.platformId || String(x.entityId), info: { ...(x.level !== undefined ? { level: x.level } : {}), ...(x.ping !== undefined ? { ping: x.ping } : {}) } }))
        },
        kick: async (id, m) => { await run(t(), COMMANDS.kick(checkedPlayer(id), m || 'Kicked by the host.')) },
        ban: async (id, m) => { await run(t(), COMMANDS.ban(checkedPlayer(id), m || 'Banned by the host.')) },
        unban: async (id) => { await run(t(), COMMANDS.unban(checkedPlayer(id))) },
      }
    },
    playerPollMs: 10_000,
    preStart: {
      check: async (p, ctx) => checksFor(ctx, getServer(ctx, p.id), isRunning),
      fix: async () => ({ success: false, message: "There's no one-click fix for that." }),
      undo: async () => ({ success: false, message: 'Nothing to undo.' }),
    },
    beforeStart: async (p, ctx) => {
      const s = getServer(ctx, p.id)
      if (installing.has(s.installDir)) return 'The server program is being installed or updated. Wait for it to finish.'
      ensureConfig(ctx, s)
      mkdirSync(s.dataDir, { recursive: true })
      if (ctx.os === 'linux') {
        const exe = `${s.installDir}/${SERVER_BINARY.linux}`
        if (existsSync(exe)) chmodSync(exe, 0o755)
      }
      rotateLog(logFileOf(ctx, s.id))
      trackers.set(s.id, new SevenDaysLogTracker())
      loading.add(s.id)
      live.set(s.id, {})
      lastPlayers.delete(s.id)
      playedSince.set(s.id, false)
      lastSnap.set(s.id, Date.now())
    },
    onState: (p, state, ctx) => onServerState(p.id, state, ctx),
  }
}

function onServerState(id: string, state: ServerState, ctx: CoreContext) {
  if (state === 'running' && !timers.has(id)) {
    if (!lastSnap.has(id)) lastSnap.set(id, Date.now())
    if (!trackers.has(id)) trackers.set(id, new SevenDaysLogTracker())
    const timer = setInterval(() => { void maybeSnapshot(ctx, id) }, 60_000)
    timer.unref?.()
    timers.set(id, timer)
    void checkConsole(ctx, id)
  }
  if (state === 'running' || state === 'stopped' || state === 'crashed') loading.delete(id)
  if (state === 'stopped' || state === 'crashed') {
    clearInterval(timers.get(id))
    timers.delete(id)
    lastPlayers.delete(id)
    void takeSnapshot(ctx, id, state === 'crashed' ? 'crash' : 'stop')
      .catch(e => ctx.log.warn(`Snapshot after stop failed: ${e instanceof Error ? e.message : e}`))
    playedSince.delete(id)
    lastSnap.delete(id)
  }
}

// Once it's up: can the app reach the admin console? And which game rules is it running with?
async function checkConsole(ctx: CoreContext, id: string) {
  let s: StoredServer
  try { s = getServer(ctx, id) } catch { return }
  try {
    await waitForConsole(telnetFor(ctx, s), { timeoutMs: 120_000 })
    const lines = await run(telnetFor(ctx, s), 'getsandboxoptions')
    const sandbox = parseSandboxOptions(lines)
    live.set(id, { sandbox })
    // remembered for when it's stopped (the Configs and Server tabs explain the code)
    if (sandbox.code !== undefined) saveServer(ctx, { ...getServer(ctx, id), sandboxSeen: { code: sandbox.code, options: sandbox.options.filter(o => o.step !== o.defaultStep).slice(0, 200) } })
  } catch (e) {
    live.set(id, { ...(live.get(id) || {}), consoleProblem: e instanceof Error ? e.message : String(e) })
  }
}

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
    ctx.log.warn(`Automatic snapshot failed: ${e instanceof Error ? e.message : e}`)
  }
}

export function worldOf(ctx: CoreContext, s: StoredServer) {
  return activeSave(s, readConfigValues(s))
}

// for tests
export const _internals = { trackers, loading, live, lastPlayers, playedSince, lastSnap }
