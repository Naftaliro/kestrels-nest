// The games at run time: each registered GameMain with its CoreContext, its namespaced IPC,
// and the generic IPC the core offers for every game (detection, configs, share codes,
// servers, saves). The window only ever names a game by id; anything else (paths, which
// file) is worked out here from the game's own providers.

import { BrowserWindow, ipcMain, clipboard, safeStorage, type IpcMainInvokeEvent } from 'electron'
import { mkdirSync } from 'fs'
import type { CoreContext, GameMain, GameSummary, GameIpcMain, ShareBundle } from '../../shared/games/types'
import { gameChannel } from '../../shared/games/ipc'
import { GAMES, gameById } from '../../games/index'
import { GAME_MAINS } from '../../games/main'
import { HOST_OS } from './platform/index'
import { gameDataDir } from './paths'
import { loadCoreSettings } from './settings'
import { detectFromDescriptor } from './steam/detect'
import { readConfig, writeConfigValues, writeConfigRaw, undoLastConfigSave, configHistory, listConfigFiles, type ConfigDeps } from './configs'
import { encodeShareCode, decodeShareCode, describeBundle } from '../../shared/share/shareCode'
import { sharePreview } from '../../shared/share/preview'
import { recordAppError, type GameSection } from './diagnostics'
import { fixesOn, setFix } from './fixes'
import { findLibraryArt, imageDataUrl } from './steam/art'
import { realFs } from './steam/realFs'
import { supervisedController } from './process/supervisedController'
import type { ProcessSupervisor } from './process/supervisor'
import { processPath } from './process/processPath'
import type { ServerController } from '../../shared/games/types'
import { platform } from './platform/index'
import { join } from 'path'
import { createSecretStore, electronCipher, secretsFile, allSecretValues, leaksSecret, copySecret } from './security/secrets'
import type { GameSecrets } from '../../shared/games/types'
import { isProfileBundle } from '../../shared/mods/profiles'
import { ProfileService } from './mods/profileService'
import { alerts } from './notify/bus'
import { serverAlertTap } from './notify/serverAlerts'
import { recoverInterrupted } from './mods/planExecutor'
import { modRecoveryDone, setModRecovery } from './mods/modWork'
import { forwardToRemote } from './remote/bridge'
import { userDataDir } from './paths'
import { serverScopeLaunch } from './process/systemdScope'
import { rememberServerLine } from './report/recentLines'

const log = (id: string) => ({
  info: (msg: string) => console.log(`[${id}] ${msg}`),
  warn: (msg: string) => console.warn(`[${id}] ${msg}`),
  error: (msg: string, err?: unknown) => { console.error(`[${id}] ${msg}`, err ?? ''); recordAppError(id, err ?? msg) },
})

// each game's own secret store (<game data>/secrets.json, OS-protected where possible)
const secretStores = new Map<string, GameSecrets>()
export function secretsOf(id: string): GameSecrets {
  if (!secretStores.has(id)) secretStores.set(id, createSecretStore(secretsFile(gameDataDir(id)), electronCipher(safeStorage)))
  return secretStores.get(id)!
}

// true when a text holds a secret the app keeps for any game (a file about to go to the window)
export function holdsStoredSecret(text: string): boolean {
  return GAME_MAINS.some(g => { try { return leaksSecret(text, allSecretValues(secretsOf(g.id))) } catch { return false } })
}

export function contextFor(id: string): CoreContext {
  const s = loadCoreSettings()
  const dataDir = gameDataDir(id)
  mkdirSync(dataDir, { recursive: true })
  return {
    os: HOST_OS === 'windows' ? 'win32' : 'linux', dataDir, steamcmdDir: s.steamcmdDir, ...(s.steamApiKey ? { steamApiKey: s.steamApiKey } : {}), log: log(id),
    notify: (alert) => { alerts.publish({ ...alert, gameId: id }) },
    secrets: secretsOf(id),
  }
}

export function mainOf(id: unknown): GameMain {
  const m = GAME_MAINS.find(g => g.id === id)
  if (!m) throw new Error("That game isn't set up in this version yet.")
  return m
}

// each game's server controller: its own (custom), or one the core makes around the
// process supervisor (supervised). Events go to the window on the game's namespace
const controllers = new Map<string, ServerController>()
// told about every supervised server's state change (the update watcher's clean sessions)
export const serverStateListeners: Array<(gameId: string, profileId: string, state: string) => void> = []
const supervisors = new Map<string, { sup: ProcessSupervisor; labelOf: (id: string) => string | undefined }>()
const adopting = new Map<string, Promise<string[]>>()
export function controllerOf(main: GameMain): ServerController | null {
  if (!main.server) return null
  if (main.server.kind === 'custom') return main.server.controller
  if (!controllers.has(main.id)) {
    const ipc = scopedIpc(main.id)
    // every supervised server's starts, stops, crashes, players and saves go to the alert bus
    const tap = serverAlertTap(main.id, e => { alerts.publish(e) }, id => c.labelOf(id))
    const c = supervisedController(main.server, () => contextFor(main.id), {
      killTree: pid => platform.killTree(pid),
      // Linux under a systemd user manager: each server in a systemd scope of its own (review O3)
      wrapLaunch: (name, launch) => serverScopeLaunch(main.id, name, launch),
      onLine: (id, line) => { rememberServerLine(main.id, id, line); ipc.send('server:line', id, line) },
      onState: (id, state, detail) => {
        ipc.send('server:state', id, state, detail)
        tap.onState(id, state, detail)
        for (const l of serverStateListeners) { try { l(main.id, id, state) } catch { /* a listener's problem */ } }
      },
      onEvent: (id, e) => { ipc.send('server:event', id, e); tap.onEvent(id, e) },
      // servers that may outlive the app leave their run records here
      runDir: join(gameDataDir(main.id), 'run'),
      // undo points of pre-start fixes
      preStartDir: join(gameDataDir(main.id), 'prestart'),
      processPath: pid => processPath(pid),
      // a mod change an earlier run left half done is put back before any server starts
      waitBeforeStart: () => modRecoveryDone(),
    })
    controllers.set(main.id, c)
    supervisors.set(main.id, { sup: c.supervisor, labelOf: c.labelOf })
    // servers left running when the app last closed ("keep running") are followed again
    adopting.set(main.id, c.adoptRunning().catch(e => { recordAppError(`${main.id} adopt`, e); return [] }))
  }
  return controllers.get(main.id)!
}

// The supervised servers running right now, for the quit question
export function runningSupervised(): Array<{ gameId: string; gameName: string; profileId: string; detachable: boolean; supervisor: ProcessSupervisor; label?: string }> {
  return [...supervisors.entries()].flatMap(([gameId, { sup, labelOf }]) => sup.runningServers().map(s => ({
    gameId, gameName: gameById(gameId)?.name || gameId, ...s, supervisor: sup, label: labelOf(s.profileId),
  })))
}

function windowOf(): BrowserWindow | undefined {
  return BrowserWindow.getAllWindows().find(w => !w.isDestroyed())
}

function scopedIpc(id: string): GameIpcMain {
  return {
    handle: (channel, fn) => ipcMain.handle(gameChannel(id, channel), fn as (e: IpcMainInvokeEvent, ...a: any[]) => unknown),
    on: (channel, fn) => ipcMain.on(gameChannel(id, channel), fn as (e: Electron.IpcMainEvent, ...a: any[]) => void),
    send: (channel, ...args) => {
      const w = windowOf(); if (w && !w.webContents.isDestroyed()) w.webContents.send(gameChannel(id, channel), ...args)
      // headless mode: the paired browsers get it too (no-op otherwise)
      forwardToRemote(gameChannel(id, channel), ...args)
    },
  }
}

// every game's folders, for the core's allowed-path checks (fs:readFile, shell:openPath)
export function allConfigFolders(): string[] {
  return GAME_MAINS.flatMap(g => { try { return g.allowedFolders?.(contextFor(g.id)).config || [] } catch { return [] } })
}
// one game's folders (servers' installs and data, its SteamCMD), never the app's own data
// folder as a whole: the folders a browser on a headless host may name (remote/channels.ts)
export function gameKnownFolders(gameId: string): string[] {
  const g = GAME_MAINS.find(m => m.id === gameId)
  if (!g?.allowedFolders) return []
  const f = g.allowedFolders(contextFor(g.id))
  const root = userDataDir()
  return [...(f.config || []), ...(f.open || [])].filter(d => typeof d === 'string' && d && d !== root)
}
export function allOpenFolders(): string[] {
  return GAME_MAINS.flatMap(g => { try { return g.allowedFolders?.(contextFor(g.id)).open || [] } catch { return [] } })
}

// every secret value the app keeps for any game (its secret stores, and what a game keeps in
// its own profiles): what the headless server never lets out to a browser
export function knownSecretValues(): string[] {
  return GAME_MAINS.flatMap(g => {
    let kept: string[] = []
    try { kept = allSecretValues(secretsOf(g.id)) } catch { /* no store */ }
    try { kept = kept.concat(g.secretValues?.(contextFor(g.id)) || []) } catch { /* the game couldn't say */ }
    return kept
  })
}

// one game's diagnostics section and the values to scrub (null: the game has none)
export async function diagnosticsOf(id: string): Promise<{ lines: string[]; secrets: string[] } | null> {
  const g = GAME_MAINS.find(m => m.id === id)
  if (!g?.diagnostics) return null
  const r = await g.diagnostics(contextFor(g.id))
  // every secret the app keeps for the game is scrubbed too, whatever the game listed
  let kept: string[] = []
  try { kept = allSecretValues(secretsOf(g.id)) } catch { /* no store */ }
  return { lines: r.lines, secrets: [...r.secrets, ...kept] }
}

export function diagnosticSections(): GameSection[] {
  return GAME_MAINS.filter(g => g.diagnostics).map(g => ({
    title: gameById(g.id)?.name || g.id,
    run: async () => (await diagnosticsOf(g.id)) || { lines: [], secrets: [] },
  }))
}

function configDeps(id: unknown): ConfigDeps {
  const main = mainOf(id)
  const game = gameById(main.id)!
  if (!main.configs) throw new Error(`${game.name} has no config files here yet.`)
  const ctx = contextFor(main.id)
  const ctl = main.server ? controllerOf(main) : null
  return {
    game, provider: main.configs, ctx, allowedFolders: () => main.allowedFolders?.(ctx).config || [],
    ...(ctl ? { serverState: (scopeId: string) => ctl.state(scopeId) } : {}),
  }
}

const detected = new Map<string, GameSummary>()

// what detection found for every game (cached from the library's last look, else looked up
// now), for the problem report
export async function gameDetections(): Promise<GameSummary[]> {
  if (detected.size) return GAMES.map(g => detected.get(g.id) || { id: g.id, installed: false })
  return Promise.all(GAMES.map(g => detectOne(g.id)))
}

async function detectOne(id: string): Promise<GameSummary> {
  const desc = gameById(id)!
  const main = GAME_MAINS.find(g => g.id === id)
  const ctx = contextFor(id)
  try {
    const install = main ? await main.detect(ctx) : await detectFromDescriptor(desc, ctx.os)
    const summary: GameSummary = { id, installed: !!install, ...(install ? { install } : {}) }
    detected.set(id, summary)
    return summary
  } catch (e) {
    return { id, installed: false, error: e instanceof Error ? e.message : String(e) }
  }
}

const wrap = <A extends unknown[], R>(fn: (...args: A) => Promise<R> | R) => async (_e: unknown, ...args: A) => {
  try { return { success: true, ...(await fn(...args)) } } catch (e) {
    return { success: false, message: e instanceof Error ? e.message : String(e) }
  }
}

// Mod changes an earlier run of the app left half done (closed or crashed mid-install) are
// put back, for every game's <game data>/undo (where every game's plans keep their journal).
// Mod changes and server starts wait for it
export function recoverModPlans(dirs = GAME_MAINS.map(g => join(gameDataDir(g.id), 'undo')), recover = recoverInterrupted): Promise<number> {
  const run = (async () => {
    let n = 0
    for (const dir of dirs) {
      try { n += await recover(dir) } catch (e) { recordAppError('mod recovery', e) }
    }
    if (n) console.log(`[mods] put back ${n} unfinished mod change${n === 1 ? '' : 's'}`)
    return n
  })()
  setModRecovery(run)
  return run
}

export function setupGames() {
  // first, before any game's IPC or server: unfinished mod changes are put back
  void recoverModPlans()
  for (const g of GAME_MAINS) {
    try { g.registerIpc?.(scopedIpc(g.id), contextFor(g.id), { server: () => controllerOf(g) }) } catch (e) { recordAppError(`${g.id} setup`, e) }
    // supervised servers: make the controller now, so ones left running are found right away
    if (g.server?.kind === 'supervised') { try { controllerOf(g) } catch (e) { recordAppError(`${g.id} servers`, e) } }
  }

  ipcMain.handle('hub:games:detect', async (_e, id?: unknown) => {
    const ids = typeof id === 'string' && gameById(id) ? [id] : GAMES.map(g => g.id)
    return Promise.all(ids.map(detectOne))
  })
  ipcMain.handle('hub:games:cached', async () => [...detected.values()])
  // Steam's header and capsule pictures for a game, as data: URLs (none: the placeholder)
  const artCache = new Map<string, { header?: string; capsule?: string }>()
  ipcMain.handle('hub:games:art', async (_e, id: unknown) => {
    const game = typeof id === 'string' ? gameById(id) : undefined
    if (!game?.steamAppId) return {}
    if (artCache.has(game.id)) return artCache.get(game.id)
    const files = findLibraryArt(await platform.steamRoots().catch(() => []), game.steamAppId, realFs)
    const art = { header: imageDataUrl(files.header), capsule: imageDataUrl(files.capsule) }
    if (art.header || art.capsule) artCache.set(game.id, art)
    return art
  })

  // ── Configs ──
  ipcMain.handle('hub:configs:scopes', wrap(async (id: unknown) => {
    const d = configDeps(id)
    return { scopes: (await d.provider.scopes?.(d.ctx)) || [] }
  }))
  ipcMain.handle('hub:configs:read', wrap(async (id: unknown, fileId: unknown, scopeId: unknown) => ({ doc: await readConfig(configDeps(id), fileId, scopeId) })))
  ipcMain.handle('hub:configs:writeValues', async (_e, id: unknown, fileId: unknown, scopeId: unknown, values: unknown) => {
    try { return await writeConfigValues(configDeps(id), fileId, scopeId, values) } catch (e) { return { success: false, message: e instanceof Error ? e.message : String(e) } }
  })
  ipcMain.handle('hub:configs:writeRaw', async (_e, id: unknown, fileId: unknown, scopeId: unknown, text: unknown) => {
    try { return await writeConfigRaw(configDeps(id), fileId, scopeId, text) } catch (e) { return { success: false, message: e instanceof Error ? e.message : String(e) } }
  })
  ipcMain.handle('hub:configs:undo', async (_e, id: unknown, fileId: unknown, scopeId: unknown) => {
    try { return await undoLastConfigSave(configDeps(id), fileId, scopeId) } catch (e) { return { success: false, message: e instanceof Error ? e.message : String(e) } }
  })
  ipcMain.handle('hub:configs:history', wrap(async (id: unknown, fileId: unknown, scopeId: unknown) => ({ history: await configHistory(configDeps(id), fileId, scopeId) })))
  // the descriptor's files plus the game's files for this scope right now (one per mod)
  ipcMain.handle('hub:configs:files', wrap(async (id: unknown, scopeId: unknown) => ({ files: await listConfigFiles(configDeps(id), scopeId) })))

  // ── Share codes ──
  ipcMain.handle('hub:share:export', wrap(async (id: unknown, opts: unknown) => {
    const main = mainOf(id)
    if (!main.share) throw new Error('This game has no share codes yet.')
    const o = (opts && typeof opts === 'object' ? opts : {}) as Record<string, unknown>
    const bundle = await main.share.exportBundle({
      ...(typeof o.profileId === 'string' ? { profileId: o.profileId } : {}),
      ...(typeof o.address === 'string' && o.address.trim() ? { address: o.address.trim() } : {}),
      includePassword: o.includePassword === true,
    }, contextFor(main.id))
    // a secret the app keeps (an admin password) never leaves in a share code
    if (leaksSecret(bundle, allSecretValues(secretsOf(main.id)))) throw new Error("The code would have held the server's admin password, so it wasn't made. Please report this.")
    return { code: await encodeShareCode(bundle), summary: describeBundle(bundle, gameById(main.id)!.name) }
  }))
  // what a code would do, before using it: which game, and the game's own preview
  ipcMain.handle('hub:share:preview', wrap(async (code: unknown) => {
    const decoded = await decodeShareCode(String(code ?? ''))
    if (!decoded.ok) throw new Error(decoded.error)
    const bundle: ShareBundle = decoded.bundle
    const game = gameById(bundle.game)
    if (!game) throw new Error("That code is for a game this app doesn't know.")
    const main = GAME_MAINS.find(g => g.id === bundle.game)
    // a mod profile's code (made from the profile switcher): it becomes a new profile
    if (isProfileBundle(bundle) && main?.profiles) {
      const p = await new ProfileService(main.id, main.profiles, contextFor(main.id)).previewCode(String(code ?? ''))
      return { gameId: game.id, gameName: game.name, lines: [`Adds the mod profile "${p.name}" (${p.mods.length} mod${p.mods.length === 1 ? '' : 's'}). Your other profiles stay as they are.`], preview: p.preview }
    }
    if (!main?.share) throw new Error(`${game.name} can't use share codes yet.`)
    const lines = main.share.previewImport ? await main.share.previewImport(bundle, contextFor(main.id)) : describeBundle(bundle, game.name)
    const action = main.share.importLabel?.(bundle)
    const description = main.share.importDescription?.(bundle)
    // every mod and setting, item by item, for the confirm step (not just counts)
    return { gameId: game.id, gameName: game.name, lines, preview: sharePreview(bundle), ...(action ? { action } : {}), ...(description ? { description } : {}) }
  }))
  ipcMain.handle('hub:share:import', async (_e, code: unknown) => {
    try {
      const decoded = await decodeShareCode(String(code ?? ''))
      if (!decoded.ok) return { success: false, message: decoded.error }
      const main = GAME_MAINS.find(g => g.id === decoded.bundle.game)
      if (isProfileBundle(decoded.bundle) && main?.profiles) {
        const r = await new ProfileService(main.id, main.profiles, contextFor(main.id)).importCode(String(code ?? ''))
        return { success: true, gameId: main.id, profileId: r.id, ...(r.notes.length ? { message: r.notes.join(' ') } : {}) }
      }
      if (!main?.share) return { success: false, message: "That code is for a game this app can't use codes for yet." }
      return { ...(await main.share.importBundle(decoded.bundle, contextFor(main.id))), gameId: main.id }
    } catch (e) {
      return { success: false, message: e instanceof Error ? e.message : String(e) }
    }
  })

  // ── Our compatibility fixes (opt-in, per game) ──
  ipcMain.handle('hub:fixes:state', async (_e, id: unknown) => {
    const game = typeof id === 'string' ? gameById(id) : undefined
    return game ? { on: fixesOn(contextFor(game.id)) } : { on: [] }
  })
  ipcMain.handle('hub:fixes:set', async (_e, id: unknown, fixId: unknown, on: unknown) => {
    const game = typeof id === 'string' ? gameById(id) : undefined
    if (!game) return { success: false, message: "That game isn't here.", on: [] }
    return setFix(game, GAME_MAINS.find(g => g.id === game.id), fixId, on, contextFor(game.id))
  })

  // ── Servers and saves, the generic view (the library's "running" dots) ──
  ipcMain.handle('hub:servers:list', wrap(async (id: unknown) => {
    const c = controllerOf(mainOf(id))
    if (!c) return { servers: [] }
    const profiles = await c.profiles()
    return { servers: await Promise.all(profiles.map(async p => ({ ...p, state: await c.state(p.id) }))) }
  }))
  ipcMain.handle('hub:servers:start', async (_e, id: unknown, profileId: unknown) => {
    try {
      const c = controllerOf(mainOf(id))
      if (!c || typeof profileId !== 'string') throw new Error('No server to start.')
      const r = await c.start(profileId)
      if (!r.success) return { success: false, message: r.message || "It didn't start.", ...(r.problems ? { problems: r.problems } : {}) }
      return { success: true }
    } catch (e) { return { success: false, message: e instanceof Error ? e.message : String(e) } }
  })
  ipcMain.handle('hub:servers:stop', wrap(async (id: unknown, profileId: unknown) => {
    const c = controllerOf(mainOf(id))
    if (!c || typeof profileId !== 'string') throw new Error('No server to stop.')
    const r = await c.stop(profileId)
    return { ...(r.saved !== undefined ? { saved: r.saved } : {}), ...(r.killed ? { killed: true } : {}), ...(r.message ? { message: r.message } : {}) }
  }))
  // checks before a start, their one-click fixes and the fixes' undo points
  const ctlFor = (id: unknown, profileId: unknown) => {
    const c = controllerOf(mainOf(id))
    if (!c || typeof profileId !== 'string' || !/^[A-Za-z0-9_-]{1,64}$/.test(profileId)) throw new Error('Pick a server first.')
    return c
  }
  ipcMain.handle('hub:servers:checks', wrap(async (id: unknown, profileId: unknown) => {
    const c = ctlFor(id, profileId)
    return { problems: c.preStartChecks ? await c.preStartChecks(profileId as string) : [], undos: c.preStartUndos ? await c.preStartUndos(profileId as string) : [] }
  }))
  ipcMain.handle('hub:servers:fix', async (_e, id: unknown, profileId: unknown, problemId: unknown) => {
    try {
      const c = ctlFor(id, profileId)
      if (!c.fixPreStart || typeof problemId !== 'string') return { success: false, message: 'Nothing to fix here.' }
      return await c.fixPreStart(profileId as string, problemId)
    } catch (e) { return { success: false, message: e instanceof Error ? e.message : String(e) } }
  })
  ipcMain.handle('hub:servers:undoFix', async (_e, id: unknown, profileId: unknown, undoId: unknown) => {
    try {
      const c = ctlFor(id, profileId)
      if (!c.undoPreStartFix || typeof undoId !== 'string') return { success: false, message: 'Nothing to undo.' }
      return await c.undoPreStartFix(profileId as string, undoId)
    } catch (e) { return { success: false, message: e instanceof Error ? e.message : String(e) } }
  })

  // ── Secrets the app keeps for a game: copied from here, never sent to the window ──
  ipcMain.handle('hub:secrets:copy', wrap(async (id: unknown, key: unknown) => {
    const main = mainOf(id)
    if (typeof key !== 'string') throw new Error('Nothing to copy.')
    const value = secretsOf(main.id).get(key)
    if (!value) throw new Error("There's no such password yet.")
    copySecret(value, { write: t => clipboard.writeText(t), read: () => clipboard.readText() })
    return {}
  }))
  ipcMain.handle('hub:secrets:status', wrap(async (id: unknown) => ({ protectedByOs: secretsOf(mainOf(id).id).protectedByOs() })))
  ipcMain.handle('hub:saves:list', wrap(async (id: unknown) => {
    const main = mainOf(id)
    if (!main.saves) return { saves: [] }
    return { saves: await main.saves.list(contextFor(main.id)) }
  }))
  ipcMain.handle('hub:saves:snapshots', wrap(async (id: unknown, saveId: unknown) => {
    const main = mainOf(id)
    if (!main.saves || typeof saveId !== 'string') return { snapshots: [] }
    return { snapshots: await main.saves.snapshots(saveId, contextFor(main.id)) }
  }))
}

export function gamesReady() {
  for (const g of GAME_MAINS) {
    try { g.onReady?.(contextFor(g.id)) } catch (e) { recordAppError(`${g.id} ready`, e) }
  }
}
