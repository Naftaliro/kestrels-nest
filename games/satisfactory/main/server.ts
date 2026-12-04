// Satisfactory dedicated servers, run by the core's process supervisor:
//   - the real server program started directly (FactoryServer-*-Shipping[-Cmd]), so the PID is
//     the server's own; its stdout and its own log file are both read
//   - "running" when its HTTPS API is up ("Server API listening on"); then the app signs in
//     (claiming the server the first time: the in-game Server Manager step, done for the user),
//     loads this server's world or makes it, and applies changes made while it was stopped
//   - stopped through the API: save the world, then Shutdown (the core kills it only after a
//     timeout); players counted through the API
// Before every start: the ports and the world name don't clash with another server of ours, and
// Game.ini's MaxPlayers is the app's value.

import { chmodSync, existsSync, readFileSync } from 'fs'
import type { AdminApiProvider, CoreContext, LaunchSpec, PlayerInfo, PreStartProblem, ServerEvent, ServerProfileBase, ServerState, SupervisedServer } from '../../../shared/games/types'
import { checkServerInstall } from '../../../shared/steam/serverTemplate'
import { buildLaunch, joinPath } from '../shared/launch'
import { READY_PATTERN, SatisfactoryLogTracker } from '../shared/logParser'
import { gracefulStop, parseSaveDateTime, SfApiError, stopSaveName, waitForHealth, type ServerGameState } from '../shared/api'
import { joinKeyOf, portClash, serverPorts, type StoredServer } from '../shared/storedServer'
import { SATISFACTORY_SERVER_TEMPLATE } from '../shared/serverTemplate'
import { MAP_NAME, SERVER_BINARY } from '../shared/constants'
import { MAX_PLAYERS_KEY } from '../shared/settings'
import { readUeIni, writeUeIni } from '../shared/ueIni'
import { getServer, listServers, saveServer } from './store'
import { installPaths, logFileOf, platformOf, saveRootOf } from './paths'
import { apiFor, connectAdmin, logFingerprints } from './api'
import { takeSnapshot, worldOfServer } from './saves'
import { realProbe } from './fsProbe'
import { logLine, startLog, flushLog } from './log'
import { writeFileAtomic } from './files'

export interface SatisfactoryProfile extends ServerProfileBase { port: number }

/** What the window shows about a running server, beyond its state. */
export interface LiveInfo {
  /** what the app is doing with it now */
  phase: 'starting' | 'signing-in' | 'making-world' | 'loading-world' | 'ready' | 'problem'
  session?: string
  players: number
  playerLimit?: number
  techTier?: number
  tickRate?: number
  paused?: boolean
  claimedNow?: boolean
  /** the app can't control it: why, in words */
  apiProblem?: string
  /** the certificate changed (the "trust it" button) */
  certProblem?: boolean
  problems: string[]
}

const trackers = new Map<string, SatisfactoryLogTracker>()
const live = new Map<string, LiveInfo>()
const timers = new Map<string, ReturnType<typeof setInterval>>()
const lastSnap = new Map<string, number>()
const playedSince = new Map<string, boolean>()
const lastState = new Map<string, ServerGameState>()

export function toProfile(s: StoredServer): SatisfactoryProfile {
  return { id: s.id, name: s.name, installDir: s.installDir, port: s.port, ports: serverPorts(s) }
}

export function liveInfo(id: string): LiveInfo | null {
  const l = live.get(id)
  if (!l) return null
  return { ...l, problems: [...(trackers.get(id)?.problems || []), ...l.problems].slice(-5) }
}

function setLive(id: string, patch: Partial<LiveInfo>) {
  live.set(id, { ...(live.get(id) || { phase: 'starting', players: 0, problems: [] }), ...patch })
}

export function launchFor(ctx: CoreContext, s: StoredServer): LaunchSpec {
  if (ctx.os === 'darwin') throw new Error('The Satisfactory server runs on Windows and Linux.')
  const l = buildLaunch({ platform: platformOf(ctx), serverDir: s.installDir, port: s.port, reliablePort: s.reliablePort, ...(s.bindAddress ? { bindAddress: s.bindAddress } : {}), seasonalEvents: s.seasonalEvents, extraArgs: s.extraArgs })
  return { ...l, stop: { method: 'admin-api' }, needsOwnConsole: false, detachable: true }
}

export function installedAt(ctx: CoreContext, dir: string): boolean {
  return ctx.os !== 'darwin' && !!dir && checkServerInstall(SATISFACTORY_SERVER_TEMPLATE, platformOf(ctx), dir, realProbe).ok
}

/** The checks before a start (also shown on the Server tab before anyone presses Start). */
export function checksFor(ctx: CoreContext, s: StoredServer): PreStartProblem[] {
  const out: PreStartProblem[] = []
  const inst = ctx.os === 'darwin' ? { ok: false, message: 'The Satisfactory server runs on Windows and Linux.' } : checkServerInstall(SATISFACTORY_SERVER_TEMPLATE, platformOf(ctx), s.installDir, realProbe)
  if (!inst.ok) out.push({ id: 'not-installed', level: 'error', title: 'The server isn\'t installed yet', message: inst.message || 'Install it first (Server tab).' })
  const clash = portClash(s, listServers(ctx))
  if (clash) out.push({ id: 'clash', level: 'error', title: 'Clashes with another server', message: clash })
  if (!saveRootOf(ctx)) out.push({ id: 'no-home', level: 'error', title: 'No saves folder', message: "The server saves into your user folder, and the app couldn't find it." })
  return out
}

/** Game.ini's MaxPlayers is the app's value (the editor on the Configs tab changes both). */
export function syncMaxPlayers(ctx: CoreContext, s: StoredServer) {
  const p = installPaths(ctx, s.installDir).gameIni
  const text = existsSync(p) ? readFileSync(p, 'utf-8') : ''
  if (readUeIni(text)[MAX_PLAYERS_KEY] === String(s.maxPlayers)) return
  // the game's default is 4 with no file at all: no file is made just for that
  if (!text && s.maxPlayers === 4) return
  writeFileAtomic(p, writeUeIni(text, { [MAX_PLAYERS_KEY]: String(s.maxPlayers) }))
}

export function eventsOf(ctx: CoreContext | null, id: string, line: string): ServerEvent[] {
  let t = trackers.get(id)
  if (!t) { t = new SatisfactoryLogTracker(); trackers.set(id, t) }
  // stdout goes into the app's log; the server's own log file (timestamped lines) is only read
  if (ctx && !/^﻿?\[\d{4}\./.test(line)) logLine(logFileOf(ctx, id), line)
  const evs = t.feed(line)
  if (t.fingerprint && logFingerprints.get(id) !== t.fingerprint) logFingerprints.set(id, t.fingerprint)
  return evs
}

/** Players: the API's count, with names from the log where it has them. */
async function playersOf(ctx: CoreContext, id: string): Promise<PlayerInfo[]> {
  const st = await apiFor(ctx, id, { timeoutMs: 5000 }).queryServerState()
  lastState.set(id, st)
  setLive(id, { players: st.numConnectedPlayers, playerLimit: st.playerLimit, techTier: st.techTier, tickRate: Math.round(st.averageTickRate), paused: st.isGamePaused, session: st.activeSessionName })
  if (st.numConnectedPlayers > 0) playedSince.set(id, true)
  const t = trackers.get(id)
  t?.trimPlayers(st.numConnectedPlayers)
  const names = [...(t?.players || [])]
  for (let i = names.length; i < st.numConnectedPlayers; i++) names.push(`Player ${i + 1}`)
  return names.map(name => ({ name }))
}

export function satisfactoryServer(ctxOf: () => CoreContext): SupervisedServer<SatisfactoryProfile> {
  return {
    kind: 'supervised',
    profiles: async (ctx) => listServers(ctx).map(toProfile),
    buildLaunch: (p, ctx) => launchFor(ctx, getServer(ctx, p.id)),
    readyPattern: READY_PATTERN,
    parseLine: (line, p) => eventsOf(ctxOf(), p.id, line),
    logFiles: (p, ctx) => [installPaths(ctx, getServer(ctx, p.id).installDir).serverLog],
    // a save and the engine shutting down: about 5 s on a new world, longer on a big one
    stopTimeoutMs: 90_000,
    dataPaths: (p, ctx) => {
      const s = getServer(ctx, p.id)
      const root = saveRootOf(ctx)
      const w = worldOfServer(ctx, s)
      return root && w ? w.saves.map(x => joinPath(platformOf(ctx), root, 'server', x.file)) : []
    },
    adminApi: (p, ctx): AdminApiProvider | null => {
      try { getServer(ctx, p.id) } catch { return null }
      const id = p.id
      return {
        waitUntilUp: async (signal) => { await waitForHealth(apiFor(ctx, id, { token: null, timeoutMs: 3000 }), { timeoutMs: 120_000, ...(signal ? { signal } : {}) }) },
        gracefulStop: async () => {
          let api
          try { api = (await connectAdmin(ctx, id)).api } catch (e) {
            return { saved: false, shutdownAccepted: false, message: e instanceof Error ? e.message : String(e) }
          }
          return gracefulStop(api, getServer(ctx, id).sessionName)
        },
        save: async () => { await apiFor(ctx, id).saveGame(stopSaveName(getServer(ctx, id).sessionName)) },
        players: () => playersOf(ctx, id),
      }
    },
    playerPollMs: 15_000,
    preStart: {
      check: async (p, ctx) => checksFor(ctx, getServer(ctx, p.id)),
      fix: async () => ({ success: false, message: "There's no one-click fix for that." }),
      undo: async () => ({ success: false, message: 'Nothing to undo.' }),
    },
    beforeStart: async (p, ctx) => {
      const s = getServer(ctx, p.id)
      if (!ctx.secrets) return "The app can't keep passwords on this PC, so it can't set up the server."
      syncMaxPlayers(ctx, s)
      if (ctx.os === 'linux') {
        const exe = joinPath('linux', s.installDir, SERVER_BINARY.linux)
        if (existsSync(exe)) chmodSync(exe, 0o755)
      }
      startLog(logFileOf(ctx, s.id))
      trackers.set(s.id, new SatisfactoryLogTracker())
      logFingerprints.delete(s.id)
      live.set(s.id, { phase: 'starting', players: 0, problems: [] })
      lastState.delete(s.id)
      playedSince.set(s.id, false)
      lastSnap.set(s.id, Date.now())
    },
    onState: (p, state, ctx) => onServerState(p.id, state, ctx),
  }
}

function onServerState(id: string, state: ServerState, ctx: CoreContext) {
  if (state === 'running' && !timers.has(id)) {
    if (!lastSnap.has(id)) lastSnap.set(id, Date.now())
    if (!live.has(id)) live.set(id, { phase: 'starting', players: 0, problems: [] })
    const timer = setInterval(() => { void maybeSnapshot(ctx, id) }, 60_000)
    timer.unref?.()
    timers.set(id, timer)
    void afterReady(ctx, id)
  }
  if (state === 'stopped' || state === 'crashed') {
    clearInterval(timers.get(id))
    timers.delete(id)
    flushLog(logFileOf(ctx, id))
    live.delete(id)
    lastState.delete(id)
    logFingerprints.delete(id)
    void takeSnapshot(ctx, id, state === 'crashed' ? 'crash' : 'stop')
      .catch(e => ctx.log.warn(`Snapshot after stop failed: ${e instanceof Error ? e.message : e}`))
    playedSince.delete(id)
    lastSnap.delete(id)
  }
}

const sleep = (ms: number) => new Promise<void>(r => setTimeout(r, ms))

/**
 * Once the API is up: sign in (claim the first time), make sure this server's world is the one
 * running, apply what was changed while it was stopped.
 */
export async function afterReady(ctx: CoreContext, id: string): Promise<void> {
  try {
    setLive(id, { phase: 'signing-in' })
    await waitForHealth(apiFor(ctx, id, { token: null, timeoutMs: 3000 }), { timeoutMs: 60_000 })
    const { api, claimedNow } = await connectAdmin(ctx, id)
    setLive(id, { ...(claimedNow ? { claimedNow: true } : {}) })
    let s = getServer(ctx, id)
    let st = await api.queryServerState()
    if (!st.isGameRunning) {
      const { sessions } = await api.enumerateSessions()
      const mine = sessions.find(x => x.sessionName.toLowerCase() === s.sessionName.toLowerCase())
      const newest = mine?.saveHeaders.slice().sort((a, b) => (parseSaveDateTime(b.saveDateTime) || 0) - (parseSaveDateTime(a.saveDateTime) || 0))[0]
      if (newest) {
        setLive(id, { phase: 'loading-world' })
        await api.loadGame(newest.saveName)
      } else {
        setLive(id, { phase: 'making-world' })
        await api.createNewGame({ sessionName: s.sessionName, mapName: MAP_NAME, startingLocation: s.newGame.startingLocation, skipOnboarding: s.newGame.skipTutorial })
      }
      for (let i = 0; i < 60; i++) {
        await sleep(1000)
        st = await api.queryServerState().catch(() => st)
        if (st.isGameRunning) break
      }
    }
    // what was changed while it was stopped
    s = getServer(ctx, id)
    const p = s.pending || {}
    if (p.rename) await api.renameServer(s.name)
    if (p.joinPassword) {
      const join = (() => { try { return ctx.secrets?.get(joinKeyOf(id)) || '' } catch { return '' } })()
      await api.setClientPassword(join)
    }
    if (p.options && Object.keys(p.options).length) await api.applyServerOptions(p.options)
    if (p.advanced && Object.keys(p.advanced).length) await api.applyAdvancedGameSettings(p.advanced)
    if (s.pending) saveServer(ctx, { ...getServer(ctx, id), pending: undefined } as StoredServer)
    setLive(id, { phase: 'ready', session: st.activeSessionName, players: st.numConnectedPlayers, playerLimit: st.playerLimit, techTier: st.techTier, apiProblem: undefined, certProblem: false })
  } catch (e) {
    const cert = e instanceof SfApiError && e.kind === 'certificate'
    setLive(id, { phase: 'problem', apiProblem: e instanceof Error ? e.message : String(e), certProblem: cert })
    ctx.log.warn(`Satisfactory server ${id}: ${e instanceof Error ? e.message : e}`)
  }
}

/** "Trust the server's new certificate": forget the stored pin, then sign in again. */
export async function trustNewCertificate(ctx: CoreContext, id: string) {
  const s = getServer(ctx, id)
  saveServer(ctx, { ...s, certPin: undefined } as StoredServer)
  await afterReady(ctx, id)
}

// Every N minutes while players are on
export async function maybeSnapshot(ctx: CoreContext, id: string, now = Date.now()) {
  let s: StoredServer
  try { s = getServer(ctx, id) } catch { return }
  const every = s.snapshots.everyMinutes
  if (!every || !playedSince.get(id)) return
  if (now - (lastSnap.get(id) || 0) < every * 60_000) return
  lastSnap.set(id, now)
  playedSince.set(id, (lastState.get(id)?.numConnectedPlayers || 0) > 0)
  try {
    await takeSnapshot(ctx, id, 'auto', { extra: { players: lastState.get(id)?.numConnectedPlayers || 0 } })
  } catch (e) {
    ctx.log.warn(`Automatic snapshot failed: ${e instanceof Error ? e.message : e}`)
  }
}

// for tests
export const _internals = { trackers, live, lastState, playedSince, lastSnap, setLive }
