// The window's side of mod profiles, update warnings and "find the broken mod", for every game
// whose GameMain has a profile adapter (GameMain.profiles). Channels:
//   hub:profiles:*   list, create, rename, duplicate, delete, switch, turn all off / back on,
//                    share codes (export, preview, import)
//   hub:updates:*    warnings, check now, "play anyway", roll back (and undo)
//   hub:diagnose:*   the halving wizard and the log's likely culprits
// Events to the window: hub:mods:changed (gameId) when any of it changed.

import { BrowserWindow, ipcMain, shell } from 'electron'
import { forwardToRemote } from '../remote/bridge'
import { spawn } from 'child_process'
import { readFileSync } from 'fs'
import type { GameInstall, GameMain } from '../../../shared/games/types'
import { VANILLA } from '../../../shared/mods/types'
import { GAME_MAINS } from '../../../games/main'
import { gameById } from '../../../games/index'
import { contextFor, serverStateListeners } from '../games'
import { recordAppError } from '../diagnostics'
import { ProfileService } from './profileService'
import { DiagnoseService } from './diagnose'
import { UpdateWatcher, type WatchedGame } from '../updates/updateWatch'
import { modEvents } from '../updates/events'
import { runningProcessNames } from '../updates/processes'
import { HOST_OS } from '../platform/index'

function withProfiles(): GameMain[] {
  return GAME_MAINS.filter(g => !!g.profiles)
}

function mainFor(gameId: unknown): GameMain {
  const m = GAME_MAINS.find(g => g.id === gameId)
  if (!m?.profiles) throw new Error("This game doesn't have mod profiles yet.")
  return m
}

export function profileServiceFor(gameId: unknown): ProfileService {
  const m = mainFor(gameId)
  return new ProfileService(m.id, m.profiles!, contextFor(m.id))
}

export function diagnoseFor(gameId: unknown): DiagnoseService {
  const m = mainFor(gameId)
  return new DiagnoseService(m.profiles!, contextFor(m.id))
}

// detection is a disk walk; once every few minutes is plenty for the watcher
const installs = new Map<string, { at: number; v: GameInstall | null }>()
async function installOf(m: GameMain): Promise<GameInstall | null> {
  const c = installs.get(m.id)
  if (c && Date.now() - c.at < 5 * 60_000) return c.v
  const v = await m.detect(contextFor(m.id)).catch(() => null)
  installs.set(m.id, { at: Date.now(), v })
  return v
}

function notify(gameId: string) {
  for (const w of BrowserWindow.getAllWindows()) if (!w.isDestroyed()) w.webContents.send('hub:mods:changed', gameId)
  forwardToRemote('hub:mods:changed', gameId)
}

export const updateWatcher = new UpdateWatcher({
  games: (): WatchedGame[] => withProfiles().map(m => {
    const ctx = contextFor(m.id)
    const desc = gameById(m.id)
    return {
      id: m.id, name: desc?.name || m.id, ...(desc?.steamAppId ? { appId: desc.steamAppId } : {}), ctx,
      adapter: m.profiles!, service: new ProfileService(m.id, m.profiles!, ctx), diagnose: new DiagnoseService(m.profiles!, ctx),
      install: () => installOf(m),
    }
  }),
  readText: p => { try { return readFileSync(p, 'utf-8') } catch { return null } },
  emit: e => modEvents.emit(e),
  now: () => new Date(),
  processNames: (wanted) => runningProcessNames(HOST_OS === 'windows' ? 'win32' : 'linux', wanted),
  onChanged: notify,
})

// the halving wizard is on for this game: profile changes would pull the rug from under it
function notDiagnosing(gameId: unknown) {
  if (diagnoseFor(gameId).running) throw new Error('"Find the broken mod" is going on. Finish it or press "Restore my mods" first.')
}

const wrap = <A extends unknown[], R>(fn: (...args: A) => Promise<R> | R) => async (_e: unknown, ...args: A) => {
  try {
    const r = await fn(...args)
    return { success: true, ...(r && typeof r === 'object' ? r : {}) }
  } catch (e) {
    return { success: false, message: e instanceof Error ? e.message : String(e) }
  }
}

// starts the game with a profile through the game's own launch (Valheim: through Steam)
async function launchWith(gameId: string, profileId: string | null): Promise<void> {
  const m = mainFor(gameId)
  if (!m.launch) throw new Error('Start the game the usual way (Steam or its own launcher). The app notices when it quits.')
  const spec = await m.launch({ ...(profileId ? { profileId } : {}) }, contextFor(m.id))
  if (spec.exe) {
    const child = spawn(spec.exe, spec.args, { detached: true, stdio: 'ignore' })
    child.on('error', () => undefined)
    child.unref()
  } else if (spec.url && /^steam:\/\//.test(spec.url)) {
    await shell.openExternal(spec.url)
  } else throw new Error("The game couldn't be started from here.")
  updateWatcher.clientLaunched(gameId, profileId)
}

export function setupModHub() {
  // ── profiles ──
  ipcMain.handle('hub:profiles:games', async () => withProfiles().map(g => g.id))
  ipcMain.handle('hub:profiles:list', wrap(async (gameId: unknown) => {
    const s = profileServiceFor(gameId)
    const view = await s.list()
    return { ...view, diagnosing: diagnoseFor(gameId).running }
  }))
  const changed = (gameId: unknown) => { if (typeof gameId === 'string') notify(gameId) }
  const mutate = <A extends unknown[]>(fn: (s: ProfileService, ...a: A) => Promise<unknown>) => wrap(async (gameId: unknown, ...a: A) => {
    notDiagnosing(gameId)
    const r = await fn(profileServiceFor(gameId), ...a)
    changed(gameId)
    return r && typeof r === 'object' ? r : typeof r === 'string' ? { id: r } : {}
  })
  ipcMain.handle('hub:profiles:create', mutate((s, name: unknown) => s.create(name)))
  ipcMain.handle('hub:profiles:rename', mutate((s, id: unknown, name: unknown) => s.rename(id, name)))
  ipcMain.handle('hub:profiles:duplicate', mutate((s, id: unknown, name?: unknown) => s.duplicate(id, name)))
  ipcMain.handle('hub:profiles:delete', mutate((s, id: unknown) => s.remove(id)))
  ipcMain.handle('hub:profiles:switch', mutate((s, id: unknown) => s.switchTo(id)))
  ipcMain.handle('hub:profiles:turnOff', mutate(s => s.turnOffAll()))
  ipcMain.handle('hub:profiles:turnOn', mutate(s => s.turnBackOn()))
  ipcMain.handle('hub:profiles:export', wrap(async (gameId: unknown, id: unknown) => profileServiceFor(gameId).exportCode(id)))
  ipcMain.handle('hub:profiles:preview', wrap(async (gameId: unknown, code: unknown) => profileServiceFor(gameId).previewCode(code)))
  ipcMain.handle('hub:profiles:import', mutate((s, code: unknown) => s.importCode(code)))

  // ── update warnings ──
  ipcMain.handle('hub:updates:status', wrap(async (gameId: unknown) => ({ warnings: typeof gameId === 'string' && GAME_MAINS.some(g => g.id === gameId && g.profiles) ? await updateWatcher.status(gameId) : [] })))
  ipcMain.handle('hub:updates:check', wrap(async (gameId?: unknown) => { await updateWatcher.check(typeof gameId === 'string' ? gameId : undefined); return {} }))
  // "Play anyway": no warning for this build again, and for the game itself (not a server)
  // start it with the profile that's on. A game the app can't start says so in launchMessage
  ipcMain.handle('hub:updates:ack', wrap(async (gameId: unknown, targetKey: unknown, opts?: unknown) => {
    updateWatcher.ack(String(gameId), String(targetKey))
    if (!(opts && typeof opts === 'object' && (opts as { launch?: unknown }).launch === true) || targetKey !== 'client') return {}
    try {
      const m = mainFor(gameId)
      const active = m.profiles ? await m.profiles.active(contextFor(m.id)) : null
      await launchWith(m.id, active && active !== VANILLA ? active : null)
      return { launched: true }
    } catch (e) {
      return { launched: false, launchMessage: e instanceof Error ? e.message : String(e) }
    }
  }))
  ipcMain.handle('hub:updates:rollback', wrap(async (gameId: unknown, targetKey: unknown) => {
    notDiagnosing(gameId)
    return updateWatcher.rollback(String(gameId), String(targetKey))
  }))
  ipcMain.handle('hub:updates:undoRollback', wrap(async (gameId: unknown, profileId: unknown) => {
    notDiagnosing(gameId)
    if (typeof profileId !== 'string' || profileId === VANILLA) throw new Error('Pick a profile.')
    const r = await profileServiceFor(gameId).undoRollback(profileId)
    changed(gameId)
    return r
  }))

  // ── find the broken mod ──
  const crashOf = async (gameId: unknown, profileId: string | null) => {
    const m = mainFor(gameId)
    return (await m.profiles!.readCrash?.({ key: 'client', profileId }, null, contextFor(m.id)).catch(() => null)) ?? null
  }
  ipcMain.handle('hub:diagnose:view', wrap(async (gameId: unknown) => ({ view: diagnoseFor(gameId).view() })))
  ipcMain.handle('hub:diagnose:suspects', wrap(async (gameId: unknown, profileId?: unknown) => {
    const m = mainFor(gameId)
    const pid = typeof profileId === 'string' && profileId !== VANILLA ? profileId : await m.profiles!.active(contextFor(m.id))
    return { report: await crashOf(gameId, pid) }
  }))
  ipcMain.handle('hub:diagnose:start', wrap(async (gameId: unknown, profileId?: unknown, mode?: unknown) => {
    const m = mainFor(gameId)
    const pid = typeof profileId === 'string' && profileId !== VANILLA ? profileId : await m.profiles!.active(contextFor(m.id))
    const view = await diagnoseFor(gameId).start(pid, await crashOf(gameId, pid), mode === 'quick' ? 'quick' : 'thorough')
    changed(gameId)
    return { view }
  }))
  ipcMain.handle('hub:diagnose:answer', wrap(async (gameId: unknown, broken: unknown) => ({ view: await diagnoseFor(gameId).answer(broken === true) })))
  ipcMain.handle('hub:diagnose:back', wrap(async (gameId: unknown) => ({ view: await diagnoseFor(gameId).back() })))
  ipcMain.handle('hub:diagnose:launch', wrap(async (gameId: unknown) => {
    const d = diagnoseFor(gameId)
    const work = d.workId
    if (!work) throw new Error('Nothing is being checked right now.')
    await launchWith(String(gameId), work)
    d.markLaunched()
    return {}
  }))
  // Back to how it was. disableCulprit: also turn the mod(s) found off in the real profile
  ipcMain.handle('hub:diagnose:restore', wrap(async (gameId: unknown, disableCulprit?: unknown) => {
    const d = diagnoseFor(gameId)
    const v = d.view()
    await d.restore(disableCulprit === true && v.result ? d.idsOf(v.result.mods) : [])
    changed(gameId)
    return {}
  }))

  // servers the core runs report their states; the watcher turns them into sessions
  serverStateListeners.push((gameId, profileId, state) => {
    if (!GAME_MAINS.some(g => g.id === gameId && g.profiles)) return
    void updateWatcher.serverState(gameId, profileId, state).catch(e => recordAppError(`${gameId} session`, e))
  })
}

// after the window is up: the first build check, then the timers
export function startModWatch() {
  try { updateWatcher.start() } catch (e) { recordAppError('update watch', e) }
}
