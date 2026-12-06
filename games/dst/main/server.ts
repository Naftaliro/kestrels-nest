// Don't Starve Together servers, run by the core's supervisor as a group of processes: the
// surface ("Master") and, when caves are on, the caves ("Caves"), each its own copy of the
// dedicated server (Klei's design). The group is running when both have loaded; when one
// stops by itself the core saves and stops the other. Each shard gets Klei's own
// c_shutdown(true) on its console to save and stop (checked on the real server: both save and
// exit within seconds). Players and saves come from the surface's log.
//
// Before every start: the cluster files are put right (files.ts), the mods that are on are
// downloaded if missing or out of date (mods.ts), and an online server gets its token file
// (removed again once it stops). An online server without a token is stopped before it starts:
// the real server prints "Your Server Will Not Start" and then hangs, so that line counts as a
// crash as well.

import type { CoreContext, LaunchSpec, PlayerInfo, PreStartProblem, ServerEvent, ServerProcessSpec, ServerProfileBase, ServerState, SupervisedServer } from '../../../shared/games/types'
import { checkServerInstall } from '../../../shared/steam/serverTemplate'
import { CAVES_READY, CRASH_PATTERNS, MASTER_READY, newShardState, parseShardLine, type ShardLogState } from '../shared/logParser'
import { shardLaunch, shardsOf } from '../shared/launch'
import { portClash, serverPorts, type StoredServer } from '../shared/storedServer'
import { DST_SERVER_TEMPLATE } from '../shared/serverTemplate'
import { TOKEN_PAGE, type ShardId } from '../shared/constants'
import { snapshotPaths } from '../shared/saves'
import { LIBS_PROBLEM_ID } from '../shared/linuxLibs'
import { getServer, listServers } from './store'
import { logFileOf } from './paths'
import { platformOf, prepareCluster, removeTokenFile, storedToken, writeTokenFile, worldExists } from './files'
import { downloadMods, writeSetupFile } from './mods'
import { takeSnapshot } from './saves'
import { flushLog, logLine, startLog } from './log'
import { realProbe } from './fsProbe'
import { serverLibsProblem, type LibDeps } from './linuxLibs'
import { errorText } from '../../../shared/errorText'

export interface DstProfile extends ServerProfileBase { caves: boolean }

export const PART_LABEL: Record<ShardId, string> = { master: 'Surface', caves: 'Caves' }

export interface LiveInfo {
  ready: { master: boolean; caves: boolean | null }
  linked: boolean
  players: PlayerInfo[]
  lastSaveAt?: string
  problems: string[]
  // what happened before the shards started (mod downloads)
  notes: string[]
}

interface Live { master: ShardLogState; caves: ShardLogState; players: Map<string, PlayerInfo>; notes: string[]; caveOn: boolean }
const live = new Map<string, Live>()
const timers = new Map<string, ReturnType<typeof setInterval>>()
const lastSnap = new Map<string, number>()
const playedSince = new Map<string, boolean>()

const newLive = (caveOn: boolean): Live => ({ master: newShardState(), caves: newShardState(), players: new Map(), notes: [], caveOn })

export function toProfile(s: StoredServer): DstProfile {
  return { id: s.id, name: s.name, installDir: s.installDir, caves: s.caves, ports: serverPorts(s) }
}

export function liveInfo(id: string): LiveInfo | null {
  const l = live.get(id)
  if (!l) return null
  return {
    ready: { master: l.master.ready, caves: l.caveOn ? l.caves.ready : null },
    linked: l.master.linked || l.caves.linked,
    players: [...l.players.values()],
    ...(l.master.lastSaveAt ? { lastSaveAt: new Date(l.master.lastSaveAt).toISOString() } : {}),
    problems: [...l.master.problems, ...l.caves.problems].slice(-6),
    notes: l.notes.slice(-6),
  }
}

export function installCheck(ctx: CoreContext, dir: string) {
  if (ctx.os === 'darwin') return { ok: false, missing: [], message: "The Don't Starve Together server runs on Windows and Linux." }
  return checkServerInstall(DST_SERVER_TEMPLATE, platformOf(ctx), dir, realProbe)
}

export function launchesFor(ctx: CoreContext, s: StoredServer): Array<{ shard: ShardId; launch: LaunchSpec }> {
  if (ctx.os === 'darwin') throw new Error("The Don't Starve Together server runs on Windows and Linux.")
  return shardsOf(s).map(shard => ({ shard, launch: shardLaunch(platformOf(ctx), s, shard, process.pid) }))
}

export const PROBLEM = { install: 'not-installed', token: 'no-token', tokenLocked: 'token-locked', clash: 'port-clash', libs: LIBS_PROBLEM_ID }

export async function checksFor(ctx: CoreContext, s: StoredServer, isRunning: (id: string) => boolean, libs?: LibDeps): Promise<PreStartProblem[]> {
  const out: PreStartProblem[] = []
  const inst = installCheck(ctx, s.installDir)
  if (!inst.ok) out.push({ id: PROBLEM.install, level: 'error', title: "The server isn't installed yet", message: inst.message || 'Install it on the Server tab first (one download for all your DST servers).' })
  // Linux: a system library the server needs (libcurl-gnutls) would make it exit at once
  else {
    const missing = await serverLibsProblem(ctx, s.installDir, libs)
    if (missing) out.push(missing)
  }
  if (s.access === 'internet') {
    const t = storedToken(ctx, s)
    if (t.unreadable) out.push({ id: PROBLEM.tokenLocked, level: 'error', title: "The server token can't be read right now", message: "Your system's keyring is locked. Unlock it (sign in again), or paste the token again on the Server tab." })
    else if (!t.token) out.push({ id: PROBLEM.token, level: 'error', title: 'The server needs its token from Klei', message: `Servers friends join over the internet need a free token from your Klei account: open ${TOKEN_PAGE}, add a server, copy its token and paste it on the Server tab. Or switch "Who can join" to "Only my home network", which needs none.` })
  }
  const others = listServers(ctx).filter(o => o.id !== s.id && isRunning(o.id))
  const clash = portClash(s, others)
  if (clash) out.push({ id: PROBLEM.clash, level: 'error', title: 'Another server uses the same ports', message: clash })
  return out
}

function eventsOf(ctx: CoreContext | null, id: string, line: string, shard: ShardId): ServerEvent[] {
  let l = live.get(id)
  if (!l) { l = newLive(true); live.set(id, l) }
  if (ctx) logLine(logFileOf(ctx, id, shard), line)
  const evs = parseShardLine(line, shard, l[shard])
  for (const e of evs) {
    if (e.kind === 'player-joined') { l.players.set(e.name, { name: e.name, ...(e.id ? { id: e.id } : {}) }); playedSince.set(id, true) }
    if (e.kind === 'player-left') l.players.delete(e.name)
  }
  return evs
}

export function dstServer(isRunning: (id: string) => boolean, ctxOf: () => CoreContext | null, onNote?: (id: string, line: string) => void): SupervisedServer<DstProfile> {
  return {
    kind: 'supervised',
    profiles: async (ctx) => listServers(ctx).map(toProfile),
    // the surface's command line (what screens show); the core starts processes() instead
    buildLaunch: (p, ctx) => launchesFor(ctx, getServer(ctx, p.id))[0].launch,
    processes: (p, ctx): ServerProcessSpec[] => launchesFor(ctx, getServer(ctx, p.id)).map(({ shard, launch }) => ({
      id: shard, label: PART_LABEL[shard], launch, readyPattern: shard === 'master' ? MASTER_READY : CAVES_READY,
    })),
    readyPattern: MASTER_READY,
    crashPatterns: CRASH_PATTERNS,
    parseLine: (line, p, part) => eventsOf(ctxOf(), p.id, line, part === 'caves' ? 'caves' : 'master'),
    // a big world takes a while to save; the shards save in parallel
    stopTimeoutMs: 90_000,
    dataPaths: (p, ctx) => snapshotPaths(platformOf(ctx), getServer(ctx, p.id)),
    players: async (h) => [...(live.get(h.profileId)?.players.values() || [])],
    preStart: {
      check: async (p, ctx) => checksFor(ctx, getServer(ctx, p.id), isRunning),
      fix: async () => ({ success: false, message: "There's no one-click fix for that." }),
      undo: async () => ({ success: false, message: 'Nothing to undo.' }),
    },
    beforeStart: async (p, ctx) => {
      const s = getServer(ctx, p.id)
      const l = newLive(s.caves)
      live.set(s.id, l)
      const note = (m: string) => { l.notes.push(m); onNote?.(s.id, m) }
      for (const shard of ['master', 'caves'] as ShardId[]) startLog(logFileOf(ctx, s.id, shard))
      const changed = prepareCluster(ctx, s)
      if (changed.length) note(`Put back the app's settings: ${changed.join(', ')}.`)
      try {
        const r = await downloadMods(ctx, s, { onLine: note })
        if (!r.success && r.message) note(r.message)
      } catch (e) {
        note(`The mods couldn't be checked: ${errorText(e)}`)
      }
      writeSetupFile(ctx, s.installDir)
      writeTokenFile(ctx, s)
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
    for (const shard of ['master', 'caves'] as ShardId[]) flushLog(logFileOf(ctx, id, shard))
    let s: StoredServer | null = null
    try { s = getServer(ctx, id) } catch { /* removed */ }
    if (s) {
      removeTokenFile(ctx, s)
      if (worldExists(ctx, s)) {
        void takeSnapshot(ctx, id, state === 'crashed' ? 'crash' : 'stop')
          .catch(e => ctx.log.warn(`Backup after stop failed: ${e instanceof Error ? e.message : e}`))
      }
    }
    const l = live.get(id)
    if (l) l.players.clear()
    playedSince.delete(id)
    lastSnap.delete(id)
  }
}

// Every N minutes while players are on (the surface saves first: c_save)
export async function maybeSnapshot(ctx: CoreContext, id: string, now = Date.now()) {
  let s: StoredServer
  try { s = getServer(ctx, id) } catch { return }
  const every = s.snapshots.everyMinutes
  if (!every || !playedSince.get(id)) return
  if (now - (lastSnap.get(id) || 0) < every * 60_000) return
  lastSnap.set(id, now)
  playedSince.set(id, (live.get(id)?.players.size || 0) > 0)
  try {
    await takeSnapshot(ctx, id, 'auto', { extra: { players: live.get(id)?.players.size || 0 } })
  } catch (e) {
    ctx.log.warn(`Automatic backup failed: ${e instanceof Error ? e.message : e}`)
  }
}

// for tests
export const _internals = { live, playedSince, lastSnap, eventsOf }
