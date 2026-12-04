// Valheim's dedicated servers, run by the core's process supervisor: this builds the command
// line from the stored server, reads the log (ready, joinable, join code, players, saves), and
// takes snapshots of the world while players are on and whenever the server stops.

import { existsSync, mkdirSync, renameSync, rmSync } from 'fs'
import { join } from 'path'
import type { CoreContext, LaunchSpec, PlayerInfo, ServerEvent, ServerProfileBase, ServerState, SupervisedServer } from '../../../shared/games/types'
import { buildLaunch, validateServerProfile, hasErrors, serverPorts } from '../shared/serverArgs'
import { toValheimProfile, type StoredServer } from '../shared/storedServer'
import { READY_PATTERN, ServerStateTracker, parseLogLine, type ServerState as LogState } from '../shared/logParser'
import { checkServerInstall } from '../shared/platform'
import { detectLoader } from '../shared/bepinexPlanner'
import { getServer, listServers } from './store'
import { logFileOf, saveDirOf, serverModsDir } from './paths'
import { takeSnapshot } from './saves'

// Linux: crossplay's library (valheim_server_Data/Plugins/libparty.so) needs the PulseAudio
// client library, which a server or minimal desktop often lacks; the server then runs Steam-only
// and never gets a join code (seen on Ubuntu 26.04: libpulse0 alone isn't enough, it also needs
// libpulse-mainloop-glib.so.0, a separate package on Debian/Ubuntu and Fedora; join code came with both)
export const CROSSPLAY_LIBS_MISSING = "Crossplay couldn't start, so this server won't get a join code: this computer is missing the sound libraries Valheim's crossplay needs (libpulse). Install them (Ubuntu/Debian: sudo apt install libpulse0 libpulse-mainloop-glib0, Fedora: sudo dnf install pulseaudio-libs pulseaudio-libs-glib2, Arch: sudo pacman -S libpulse) and restart the server, or turn crossplay off so friends join by address."

export interface ValheimServerProfile extends ServerProfileBase {
  world: string
  crossplay: boolean
  port: number
  modded: boolean
}

// What the window shows about a running server, beyond its state
export interface LiveInfo {
  ready: boolean
  joinable: boolean
  joinCode?: string
  publicAddress?: string
  version?: string
  players: Array<{ id: string; name?: string; connectedAt: number }>
  playerCount: number
  lastSaveAt?: number
  modded?: boolean
  plugins: Array<{ name: string; version: string }>
  errors: string[]
}

const trackers = new Map<string, ServerStateTracker>()
const timers = new Map<string, ReturnType<typeof setInterval>>()
// when a server last had a snapshot, and whether players were on since
const lastSnap = new Map<string, number>()
const playedSince = new Map<string, boolean>()

export function liveInfo(id: string): LiveInfo | null {
  const t = trackers.get(id)
  if (!t) return null
  const s: LogState = t.state
  return {
    ready: s.ready, joinable: s.joinable, joinCode: s.joinCode, publicAddress: s.publicAddress, version: s.version,
    players: s.players.map(p => ({ id: p.id, name: p.name, connectedAt: p.connectedAt })), playerCount: t.playerCount,
    lastSaveAt: s.lastSaveAt, modded: s.modded, plugins: s.plugins, errors: s.errors,
  }
}

function trackerOf(id: string): ServerStateTracker {
  let t = trackers.get(id)
  if (!t) { t = new ServerStateTracker(); trackers.set(id, t) }
  return t
}

// One log line as the core's events. Players: Valheim logs the platform id on connect and the
// character name on spawn, the tracker pairs them
export function eventsOf(id: string, line: string): ServerEvent[] {
  const t = trackerOf(id)
  const before = t.state.players.map(p => ({ ...p }))
  const hadCode = t.state.joinCode
  const wasJoinable = t.state.joinable
  const ev = t.feedLine(line)
  if (!ev) return []
  const out: ServerEvent[] = []
  switch (ev.type) {
    case 'ready': out.push({ kind: 'ready' }); break
    case 'listening': case 'worldLoaded': if (!wasJoinable) out.push({ kind: 'joinable' }); break
    case 'joinCode': if (ev.code !== hadCode) out.push({ kind: 'joinable', joinCode: ev.code }); break
    case 'playerSpawned': {
      if (before.some(p => p.name === ev.name)) break
      const p = t.state.players.find(x => x.name === ev.name)
      out.push({ kind: 'player-joined', name: ev.name, ...(p && !p.id.startsWith('name:') ? { id: p.id } : {}) })
      playedSince.set(id, true)
      break
    }
    case 'playerDisconnected': {
      const p = before.find(x => x.id === ev.id)
      if (p) out.push({ kind: 'player-left', name: p.name || ev.id, id: p.name ? undefined : ev.id })
      break
    }
    case 'worldSaved': out.push({ kind: 'saved' }); break
    case 'worldLoadError': out.push({ kind: 'problem', message: ev.message }); break
    case 'badPassword': out.push({ kind: 'problem', message: `The password was refused: ${ev.message}`, fatal: true }); break
    case 'crossplayUnavailable': out.push({ kind: 'problem', message: CROSSPLAY_LIBS_MISSING }); break
    case 'incompatibleVersion': out.push({ kind: 'problem', message: `A player couldn't join: their game version is different (${ev.detail}).` }); break
    case 'wrongPassword': out.push({ kind: 'problem', message: 'A player typed the wrong password.' }); break
    case 'notPermitted': out.push({ kind: 'problem', message: "A player who isn't on the allow list tried to join." }); break
  }
  // players on since the last snapshot (handshakes count: someone is playing)
  if (t.state.players.length) playedSince.set(id, true)
  return out
}

export const toProfile = (s: StoredServer): ValheimServerProfile => ({
  id: s.id, name: s.name, installDir: s.installDir, world: s.world, crossplay: s.crossplay, port: s.port, modded: s.modded,
  ports: serverPorts(s).map(p => ({ port: p.port, protocol: 'udp' as const, purpose: p.purpose, public: p.forwardNeeded })),
})

export function launchFor(ctx: CoreContext, s: StoredServer, env: Record<string, string | undefined> = process.env): LaunchSpec {
  if (ctx.os === 'darwin') throw new Error('The Valheim server runs on Windows and Linux.')
  const spec = buildLaunch(toValheimProfile(s, { saveDir: saveDirOf(ctx, s), logFile: logFileOf(ctx, s.id) }), {
    platform: ctx.os, serverDir: s.installDir, modded: s.modded, baseEnv: env,
    ...(s.modded ? { profileDir: serverModsDir(ctx, s.id) } : {}),
  })
  return {
    exe: spec.exe, args: spec.args, cwd: spec.cwd, env: spec.env,
    stop: spec.stop.method === 'ctrl-c' ? { method: 'ctrl-c' } : { method: 'sigint' },
    needsOwnConsole: spec.needsOwnConsole,
    // a server keeps running when the app closes, if the user wants that
    detachable: true,
  }
}

// What stops a server from starting, in words; null when it can
export function startProblem(ctx: CoreContext, s: StoredServer, running: string[]): string | null {
  if (ctx.os === 'darwin') return 'The Valheim server runs on Windows and Linux.'
  if (!s.installDir || !checkServerInstall(ctx.os, rel => existsSync(join(s.installDir, rel))).ok) {
    return 'The Valheim server isn\'t installed yet. Install it first (Server tab, "Install server").'
  }
  const issues = validateServerProfile(toValheimProfile(s, { saveDir: saveDirOf(ctx, s), logFile: logFileOf(ctx, s.id) }))
  if (hasErrors(issues)) return issues.filter(i => i.level === 'error').map(i => i.message).join(' ')
  if (s.modded) {
    const profile = serverModsDir(ctx, s.id)
    if (!existsSync(join(profile, 'BepInEx', 'core', 'BepInEx.Preloader.dll'))) return 'This server is set to use mods, but its mod loader isn\'t installed. Mods tab: "Install mod loader".'
    const inServer = detectLoader(rel => existsSync(join(s.installDir, rel)), ctx.os)
    const proxy = ctx.os === 'win32' ? ['winhttp.dll'] : ['doorstop_libs']
    if (inServer.missing.some(m => proxy.includes(m))) return 'The mod loader\'s starter files are missing from the server folder. Mods tab: "Repair mod loader".'
  }
  for (const other of listServers(ctx)) {
    if (other.id === s.id || !running.includes(other.id)) continue
    if (Math.abs(other.port - s.port) <= 1) return `"${other.name}" is running on port ${other.port}. Give this server another port (Configs tab).`
    if (other.installDir === s.installDir && (s.saveDir || other.saveDir) && saveDirOf(ctx, other) === saveDirOf(ctx, s)) return `"${other.name}" uses the same world folder and is running.`
  }
  return null
}

export function valheimServer(isRunning: (id: string) => boolean): SupervisedServer<ValheimServerProfile> {
  return {
    kind: 'supervised',
    profiles: async (ctx) => listServers(ctx).map(toProfile),
    buildLaunch: (p, ctx) => launchFor(ctx, getServer(ctx, p.id)),
    readyPattern: READY_PATTERN,
    crashPatterns: [/Failed to load world/i],
    parseLine: (line, p) => eventsOf(p.id, line),
    logFiles: (p, ctx) => [logFileOf(ctx, p.id)],
    // a big world can take a while to save
    stopTimeoutMs: 90_000,
    dataPaths: (p, ctx) => [saveDirOf(ctx, getServer(ctx, p.id))],
    players: async (h): Promise<PlayerInfo[]> => (trackers.get(h.profileId)?.state.players || []).map(x => ({ name: x.name || 'Joining...', id: x.id })),
    beforeStart: async (p, ctx) => {
      const s = getServer(ctx, p.id)
      const running = listServers(ctx).map(x => x.id).filter(isRunning)
      const why = startProblem(ctx, s, running)
      if (why) return why
      mkdirSync(saveDirOf(ctx, s), { recursive: true })
      // Unity truncates -logFile when it starts: keep the last run's log, and start the tail
      // on an empty file (so it doesn't read the old run's "Game server connected")
      const log = logFileOf(ctx, s.id)
      mkdirSync(join(log, '..'), { recursive: true })
      if (existsSync(log)) {
        rmSync(`${log.slice(0, -4)}.prev.log`, { force: true })
        try { renameSync(log, `${log.slice(0, -4)}.prev.log`) } catch { /* in use: it's truncated anyway */ }
      }
      trackers.set(s.id, new ServerStateTracker())
      playedSince.set(s.id, false)
      lastSnap.set(s.id, Date.now())
    },
    onState: (p, state, ctx) => onServerState(p.id, state, ctx),
  }
}

function onServerState(id: string, state: ServerState, ctx: CoreContext) {
  if (state === 'running' && !timers.has(id)) {
    if (!lastSnap.has(id)) lastSnap.set(id, Date.now())
    const timer = setInterval(() => { void maybeSnapshot(ctx, id) }, 60_000)
    timer.unref?.()
    timers.set(id, timer)
  }
  if (state === 'stopped' || state === 'crashed') {
    clearInterval(timers.get(id))
    timers.delete(id)
    const t = trackers.get(id)
    // a snapshot of what the server saved as it stopped (or what's there after a crash)
    void takeSnapshot(ctx, id, state === 'crashed' ? 'crash' : 'stop', { extra: { world: worldOf(ctx, id), saved: !!t?.state.stopped } })
      .catch(e => ctx.log.warn(`Snapshot after stop failed: ${e instanceof Error ? e.message : e}`))
    playedSince.delete(id)
    lastSnap.delete(id)
  }
}

function worldOf(ctx: CoreContext, id: string): string | undefined {
  try { return getServer(ctx, id).world } catch { return undefined }
}

// Every N minutes while players are on (the first check after a save the server made, when
// there is one, so the files are a finished save)
export async function maybeSnapshot(ctx: CoreContext, id: string, now = Date.now()) {
  let s: StoredServer
  try { s = getServer(ctx, id) } catch { return }
  const every = s.snapshots.everyMinutes
  if (!every) return
  if (!playedSince.get(id)) return
  if (now - (lastSnap.get(id) || 0) < every * 60_000) return
  lastSnap.set(id, now)
  playedSince.set(id, (trackers.get(id)?.state.players.length || 0) > 0)
  try {
    await takeSnapshot(ctx, id, 'auto', { tolerateVanishing: true, extra: { world: s.world, players: trackers.get(id)?.playerCount || 0 } })
  } catch (e) {
    ctx.log.warn(`Automatic snapshot failed: ${e instanceof Error ? e.message : e}`)
  }
}

// for tests
export const _internals = { trackers, playedSince, lastSnap, timers, parseLogLine }
