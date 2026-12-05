// Terraria's dedicated servers (vanilla and tModLoader), run by the core's process supervisor
// with their console piped: everything is answered on the command line (world, port, players,
// a new world through -autocreate and a seed code), so the interactive menu never shows; the
// app reads what it prints (ready, joins and leaves, saves) and types into it ("save", "say",
// "kick", "exit"). Stopped with "exit", which saves first; the core kills it only after a
// timeout. Not detachable: the console is the only way to talk to it.

import { chmodSync, closeSync, existsSync, mkdirSync, openSync, readdirSync, readFileSync, readSync, writeFileSync } from 'fs'
import { join } from 'path'
import type { CoreContext, LaunchSpec, PlayerInfo, PreStartProblem, ServerEvent, ServerProfileBase, ServerState, SupervisedServer } from '../../../shared/games/types'
import { buildLaunch } from '../shared/launch'
import { CRASH_PATTERNS, READY_PATTERN, TerrariaLogTracker, keepProgressLine } from '../shared/logParser'
import { layoutOf, portClash, serverPorts, type StoredServer } from '../shared/storedServer'
import { preStartProblems, PROBLEM } from '../shared/preStart'
import { planAutocreate, SIZE_CODE } from '../shared/worldGen'
import { readWorldHeader, type WorldHeader } from '../shared/worldFile'
import { initialServerConfig, MANAGED_KEYS, readServerConfig, upnpOn } from '../shared/configSchema'
import { WORLD_VERSION, type ServerPlatform } from '../shared/constants'
import { parseOsRelease } from '../../../shared/platform'
import { getServer, listServers, patchServer } from './store'
import { logFileOf } from './paths'
import { installState } from './install'
import { takeSnapshot } from './saves'
import { logLine, startLog, flushLog } from './log'

export interface TerrariaProfile extends ServerProfileBase {
  port: number
  variant: StoredServer['variant']
}

export interface LiveInfo {
  ready: boolean
  version?: string
  port?: number
  players: Array<{ name: string; since: number }>
  problems: string[]
  lastConnecting?: string
}

const trackers = new Map<string, TerrariaLogTracker>()
const timers = new Map<string, ReturnType<typeof setInterval>>()
const lastSnap = new Map<string, number>()
const playedSince = new Map<string, boolean>()
const progress = new Map<string, { stage?: string; tenth?: number }>()

export function platformOf(ctx: CoreContext): ServerPlatform {
  if (ctx.os === 'darwin') throw new Error('Terraria servers run on Windows and Linux here.')
  return ctx.os
}

export function toProfile(s: StoredServer): TerrariaProfile {
  return { id: s.id, name: s.name, installDir: s.installDir, port: s.port, variant: s.variant, ports: serverPorts(s) }
}

export function liveInfo(id: string): LiveInfo | null {
  const t = trackers.get(id)
  if (!t) return null
  return { ready: t.ready, version: t.version, port: t.port, players: [...t.players.values()], problems: t.problems.slice(-5), ...(t.lastConnecting ? { lastConnecting: t.lastConnecting } : {}) }
}

export function trackerOf(id: string): TerrariaLogTracker | undefined { return trackers.get(id) }

/** The first bytes of the world file, read (null: no file, or not a world). */
export function worldHeaderOf(path: string): WorldHeader | null {
  if (!existsSync(path)) return null
  let fd: number | null = null
  try {
    fd = openSync(path, 'r')
    const buf = Buffer.alloc(4096)
    const n = readSync(fd, buf, 0, buf.length, 0)
    return readWorldHeader(new Uint8Array(buf.subarray(0, n)))
  } catch { return null } finally { if (fd !== null) closeSync(fd) }
}

export function launchFor(ctx: CoreContext, s: StoredServer): LaunchSpec {
  const platform = platformOf(ctx)
  const l = layoutOf(platform, s)
  const values = existsSync(l.configFile) ? readServerConfig(readFileSync(l.configFile, 'utf-8')) : {}
  const nw = s.newWorld && !existsSync(l.worldPath) ? s.newWorld : undefined
  const plan = nw ? planAutocreate({ ...nw, ...(nw.seedCode ? { seed: nw.seedCode } : {}) }) : null
  const { spec } = buildLaunch({
    platform, variant: s.variant, programDir: l.programDir, dataDir: l.dataDir, configFile: l.configFile, worldFile: l.worldPath,
    port: s.port, players: s.players, banlist: l.banlist,
    ...(plan ? { autocreate: { size: plan.autocreate || SIZE_CODE.small, name: plan.worldName, seed: plan.seed } } : {}),
    ...(s.variant === 'tmodloader' ? { workshopDir: l.workshopDir } : {}),
    ...(s.portable && platform === 'win32' ? { portable: true } : {}),
    ...(s.noIcu && platform === 'linux' ? { noIcu: true } : {}),
    ...(s.stdinEncoding ? { stdinEncoding: s.stdinEncoding } : {}),
    upnp: upnpOn(values),
    language: 'en-US',
    extraArgs: s.extraArgs,
  })
  return { ...spec, needsOwnConsole: false, detachable: false }
}

// Windows: Terraria's own server needs Microsoft XNA Framework 4.0 (Steam installs it with the
// game); it lives in the .NET 4 assembly cache
export function hasXna(env: NodeJS.ProcessEnv = process.env): boolean {
  const win = env.WINDIR || env.windir || env.SystemRoot || 'C:\\Windows'
  return ['GAC_32', 'GAC_MSIL'].some(g => existsSync(join(win, 'Microsoft.NET', 'assembly', g, 'Microsoft.Xna.Framework')))
}

// Linux: .NET (tModLoader) stops at once without ICU (seen on a minimal Ubuntu: "Couldn't
// find a valid ICU package"). It loads libicuuc.so.<version> from the system's library
// folders. Only said to be missing when those folders were readable (libc is there) and no
// ICU is in them, so an unusual layout (NixOS) never blocks a start
const LIB_DIRS = ['/usr/lib/x86_64-linux-gnu', '/lib/x86_64-linux-gnu', '/usr/lib64', '/lib64', '/usr/lib', '/lib', '/usr/local/lib']
export function hasIcu(env: NodeJS.ProcessEnv = process.env, list: (dir: string) => string[] = d => { try { return readdirSync(d) } catch { return [] } }): boolean {
  if (/^(1|true)$/i.test(env.DOTNET_SYSTEM_GLOBALIZATION_INVARIANT || '')) return true
  const dirs = [...(env.LD_LIBRARY_PATH || '').split(':').filter(d => d.startsWith('/')), ...LIB_DIRS]
  let sawLibc = false
  for (const d of dirs) {
    const names = list(d)
    if (names.some(n => /^libicuuc\.so\.\d+/.test(n))) return true
    if (names.includes('libc.so.6')) sawLibc = true
  }
  return !sawLibc
}

function distro() { try { return parseOsRelease(readFileSync('/etc/os-release', 'utf-8')) } catch { return parseOsRelease('') } }

export function checksFor(ctx: CoreContext, s: StoredServer, isRunning: (id: string) => boolean): PreStartProblem[] {
  if (ctx.os === 'darwin') return [{ id: PROBLEM.notInstalled, level: 'error', title: 'Not on this system', message: 'Terraria servers run on Windows and Linux here.' }]
  const platform = ctx.os
  const l = layoutOf(platform, s)
  const inst = installState(platform, s)
  const header = worldHeaderOf(l.worldPath)
  const others = listServers(ctx).filter(o => o.id !== s.id && isRunning(o.id))
  return preStartProblems({
    installed: inst.installed,
    ...(inst.installed ? {} : { installMessage: inst.record ? `Files are missing (${inst.missing.slice(0, 3).join(', ')}). Press "Update" to put them back.` : 'Press "Install the server" first.' }),
    worldExists: existsSync(l.worldPath),
    newWorldPending: !!s.newWorld,
    ...(header ? { worldVersion: header.version } : {}),
    ...(s.variant === 'tmodloader' ? { serverWorldVersion: WORLD_VERSION.tml144 } : {}),
    clash: portClash(s, others),
    needsXna: platform === 'win32' && s.variant === 'vanilla' && !s.portable && inst.installed && !hasXna(),
    ...(platform === 'linux' && s.variant === 'tmodloader' && !s.noIcu && inst.installed && !icuCheck() ? { needsIcu: distro() } : {}),
  })
}

// Before every start: the folders, a serverconfig.txt (made once), and the keys the app passes
// on the command line taken out of it, so the file can't say something else
export function prepare(ctx: CoreContext, s: StoredServer) {
  const platform = platformOf(ctx)
  const l = layoutOf(platform, s)
  mkdirSync(l.worldsDir, { recursive: true })
  if (!existsSync(l.configFile)) writeFileSync(l.configFile, initialServerConfig({ variant: s.variant }))
  else {
    const text = readFileSync(l.configFile, 'utf-8')
    const kept = text.split(/\r?\n/).filter(line => {
      const m = line.match(/^\s*([A-Za-z_]+)\s*=/)
      return !m || !MANAGED_KEYS.includes(m[1].toLowerCase())
    }).join('\n')
    if (kept !== text.replace(/\r\n/g, '\n')) writeFileSync(l.configFile, kept)
  }
  if (!existsSync(l.banlist)) writeFileSync(l.banlist, '')
  if (s.variant === 'tmodloader') mkdirSync(l.modsDir, { recursive: true })
  if (platform === 'linux') {
    for (const f of s.variant === 'tmodloader' ? ['dotnet/dotnet'] : ['TerrariaServer.bin.x86_64', 'TerrariaServer']) {
      const p = join(l.programDir, ...f.split('/'))
      if (existsSync(p)) chmodSync(p, 0o755)
    }
  }
}

export function eventsOf(id: string, line: string, logFile?: string): ServerEvent[] {
  let t = trackers.get(id)
  if (!t) { t = new TerrariaLogTracker(); trackers.set(id, t) }
  if (logFile) {
    let p = progress.get(id)
    if (!p) { p = {}; progress.set(id, p) }
    // world generation's thousands of progress lines: one per step and per 10%
    if (keepProgressLine(line, p) !== false) logLine(logFile, line)
  }
  return t.feed(line)
}

/** Wait until the server prints that it saved (after "save"). */
export async function waitForSave(id: string, before: number, timeoutMs = 60_000): Promise<boolean> {
  const end = Date.now() + timeoutMs
  while (Date.now() < end) {
    const t = trackers.get(id)
    if (!t) return false
    if (t.saves > before) return true
    await new Promise(r => setTimeout(r, 250))
  }
  return false
}

export function terrariaServer(isRunning: (id: string) => boolean, ctxOf: () => CoreContext | null): SupervisedServer<TerrariaProfile> {
  return {
    kind: 'supervised',
    profiles: async (ctx) => listServers(ctx).map(toProfile),
    buildLaunch: (p, ctx) => launchFor(ctx, getServer(ctx, p.id)),
    readyPattern: READY_PATTERN,
    crashPatterns: CRASH_PATTERNS,
    parseLine: (line, p) => {
      const ctx = ctxOf()
      const evs = eventsOf(p.id, line, ctx ? logFileOf(ctx, p.id) : undefined)
      if (evs.some(e => e.kind === 'player-joined')) playedSince.set(p.id, true)
      return evs
    },
    // "exit" saves first: a large world takes a while on a slow disk
    stopTimeoutMs: 120_000,
    dataPaths: (p, ctx) => {
      const s = getServer(ctx, p.id)
      const l = layoutOf(platformOf(ctx), s)
      return [l.worldsDir, l.configFile, l.banlist, ...(s.variant === 'tmodloader' ? [l.modsDir, l.modConfigsDir] : [])]
    },
    players: async (h): Promise<PlayerInfo[]> => [...(trackers.get(h.profileId)?.players.values() || [])].map(p => ({ name: p.name })),
    preStart: {
      check: async (p, ctx) => checksFor(ctx, getServer(ctx, p.id), isRunning),
      fix: async (p, problemId, ctx) => {
        if (problemId === PROBLEM.needsIcu) {
          patchServer(ctx, p.id, { noIcu: true })
          return { success: true, undo: { problemId, label: 'Run with ICU again', data: {} } }
        }
        if (problemId !== PROBLEM.needsXna) return { success: false, message: "There's no one-click fix for that." }
        const s = getServer(ctx, p.id)
        const portable = layoutOf('win32', s).programDir
        if (!existsSync(join(portable, 'portable', 'TerrariaServer.exe'))) return { success: false, message: 'The portable server isn\'t there: press "Update" on the Server tab first.' }
        patchServer(ctx, s.id, { portable: true })
        return { success: true, undo: { problemId, label: 'Use the normal Windows server again', data: {} } }
      },
      undo: async (p, u, ctx) => { patchServer(ctx, p.id, u.problemId === PROBLEM.needsIcu ? { noIcu: undefined } : { portable: undefined }); return { success: true } },
    },
    beforeStart: async (p, ctx) => {
      const s = getServer(ctx, p.id)
      prepare(ctx, s)
      startLog(logFileOf(ctx, s.id))
      trackers.set(s.id, new TerrariaLogTracker())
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
  if (state === 'running') {
    // the new world exists now: from here on it's loaded, not made
    try {
      const s = getServer(ctx, id)
      if (s.newWorld && existsSync(layoutOf(platformOf(ctx), s).worldPath)) patchServer(ctx, id, { newWorld: undefined })
    } catch { /* gone */ }
  }
  if (state === 'stopped' || state === 'crashed') {
    clearInterval(timers.get(id))
    timers.delete(id)
    flushLog(logFileOf(ctx, id))
    trackers.get(id)?.allLeft()
    try {
      const s = getServer(ctx, id)
      if (s.newWorld && existsSync(layoutOf(platformOf(ctx), s).worldPath)) patchServer(ctx, id, { newWorld: undefined })
    } catch { /* gone */ }
    void takeSnapshot(ctx, id, state === 'crashed' ? 'crash' : 'stop')
      .catch(e => ctx.log.warn(`Snapshot after stop failed: ${e instanceof Error ? e.message : e}`))
    playedSince.delete(id)
    lastSnap.delete(id)
  }
}

export async function maybeSnapshot(ctx: CoreContext, id: string, now = Date.now()) {
  let s: StoredServer
  try { s = getServer(ctx, id) } catch { return }
  const every = s.snapshots.everyMinutes
  if (!every || !playedSince.get(id)) return
  if (now - (lastSnap.get(id) || 0) < every * 60_000) return
  lastSnap.set(id, now)
  const t = trackers.get(id)
  playedSince.set(id, (t?.players.size || 0) > 0)
  try {
    await takeSnapshot(ctx, id, 'auto', { extra: { players: t?.players.size || 0 } })
  } catch (e) {
    ctx.log.warn(`Automatic snapshot failed: ${e instanceof Error ? e.message : e}`)
  }
}

// the ICU check the pre-start checks use (tests swap it)
let icuCheck: () => boolean = () => hasIcu()
export function setIcuCheck(f: (() => boolean) | null) { icuCheck = f || (() => hasIcu()) }

// for tests
export const _internals = { trackers, playedSince, lastSnap }
