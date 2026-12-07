// Satisfactory's main side (GameMain): servers run by the core's supervisor and driven through
// the game's HTTPS API (claimed by the app, stopped by saving then shutting down), the install
// from the core's SteamCMD template, the API's options and game settings, two ini files,
// per-world snapshots and save upload/download, ficsit.app server mods and share codes. The
// Satisfactory screens talk to it on game:satisfactory:* (registerIpc below).

import { secretSet, storeValues } from '../../../shared/games/secrets'
import { BrowserWindow, dialog, shell } from 'electron'
import { mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'fs'
import { basename, join } from 'path'
import type { CoreContext, GameCoreHooks, GameInstall, GameIpcMain, GameMain, ServerState } from '../../../shared/games/types'
import { satisfactoryGame } from '../module'
import { detectFromDescriptor } from '../../../core/main/steam/detect'
import { installSteamServer, realSteamServerDeps, serverInstallState } from '../../../core/main/steam/steamServer'
import { trackWork } from '../../../core/main/mods/modWork'
import { SATISFACTORY_SERVER_TEMPLATE } from '../shared/serverTemplate'
import { SATISFACTORY_CLIENT_APP_ID, SERVER_BINARY, STARTING_LOCATIONS } from '../shared/constants'
import { adminKeyOf, joinKeyOf, portClash, publicView, serverPorts, tokenKeyOf, type StoredServer } from '../shared/storedServer'
import { cleanApiChanges, SERVER_OPTIONS, ADVANCED_SETTINGS } from '../shared/settings'
import { readSaveHeader } from '../shared/saveHeader'
import { cleanSaveName, type WorldInfo } from '../shared/saves'
import { joinPath } from '../shared/launch'
import { checkedInstallDir } from './installDir'
import { listServers, getServer, createServer, updateServer, deleteServer, saveServer, loadSettings, newServerId, loadModsFile } from './store'
import { defaultInstallDir, serversDir, serversInstallRoot, logFileOf, platformOf, installPaths, saveRootOf } from './paths'
import { satisfactoryServer, liveInfo, launchFor, installedAt, checksFor, trustNewCertificate, afterReady, syncMaxPlayers } from './server'
import { apiFor, joinPasswordOf } from './api'
import { satisfactorySaves, setServerHooks, snapshotList, takeSnapshot, restore, removeSnapshot, worldOfServer, allWorlds, NOTHING_YET } from './saves'
import { satisfactoryConfigs } from './configs'
import { tailLog } from './log'
import { applyMods, clientMods, modInfo, modState, searchMods, undoLastModChange } from './mods'
import { exportBundle, importBundle, previewLines, friendPasswordKey } from './share'
import { compareMods } from '../shared/share'
import { stopSaveName } from '../shared/api'
import { errorText } from '../../../shared/errorText'

const running = new Set<string>()
const isRunning = (id: string) => running.has(id)

let coreHooks: GameCoreHooks | null = null
let ctxRef: CoreContext | null = null
const provider = satisfactoryServer(() => ctxRef!)
const providerOnState = provider.onState!
provider.onState = (p, state: ServerState, ctx, detail) => {
  if (state === 'stopped' || state === 'crashed') running.delete(p.id)
  else running.add(p.id)
  providerOnState(p, state, ctx, detail)
}
// snapshots of a running server ask it to save first
setServerHooks(isRunning, async (id) => {
  if (!ctxRef) return false
  try { await apiFor(ctxRef, id).saveGame(stopSaveName(getServer(ctxRef, id).sessionName)); return true } catch { return false }
})

let ipcOut: GameIpcMain | null = null

// ── server install (the core's SteamCMD template) ──

let installing: string | null = null
async function installServer(ctx: CoreContext, s: StoredServer, validate?: boolean): Promise<{ success: boolean; message?: string; buildId?: string; updated?: boolean }> {
  if (installing) return { success: false, message: 'A server is already being installed or updated.' }
  if (isRunning(s.id)) return { success: false, message: 'Stop the server first: its files are in use.' }
  if (ctx.os === 'darwin') return { success: false, message: 'The Satisfactory server runs on Windows and Linux.' }
  installing = s.id
  try {
    const r = await installSteamServer(SATISFACTORY_SERVER_TEMPLATE, platformOf(ctx), s.installDir, realSteamServerDeps(ctx.steamcmdDir), {
      ...(validate !== undefined ? { validate } : {}), onLine: l => ipcOut?.send('install:line', s.id, l),
    })
    return { success: r.success, ...(r.message ? { message: r.message } : {}), ...(r.buildId ? { buildId: r.buildId } : {}), updated: !!r.previousBuildId && r.previousBuildId !== r.buildId }
  } finally {
    installing = null
  }
}

// ── the game ──

async function detect(ctx: CoreContext): Promise<GameInstall | null> {
  const fromSteam = await detectFromDescriptor(satisfactoryGame, ctx.os).catch(() => null)
  const ours = listServers(ctx).map(s => s.installDir).find(d => installedAt(ctx, d))
  const serverDir = ours || fromSteam?.serverDir
  if (!fromSteam && !serverDir) return null
  return { dir: fromSteam?.dir || serverDir!, ...(fromSteam?.library ? { library: fromSteam.library } : {}), ...(fromSteam?.buildId ? { buildId: fromSteam.buildId } : {}), ...(serverDir ? { serverDir } : {}), ...(!fromSteam || fromSteam.serverOnly ? { serverOnly: true } : {}), ...(fromSteam?.proton ? { proton: fromSteam.proton } : {}) }
}

const worldView = (w: WorldInfo | undefined) => (w ? { session: w.session, saves: w.saves.length, sizeBytes: w.sizeBytes, newestAtMs: w.newestAtMs, playSeconds: w.playSeconds } : null)

function serverView(ctx: CoreContext, id: string) {
  const s = getServer(ctx, id)
  const inst = ctx.os === 'darwin' ? { ok: false, missing: [] } : serverInstallState(SATISFACTORY_SERVER_TEMPLATE, platformOf(ctx), s.installDir, realSteamServerDeps(ctx.steamcmdDir))
  const status = (k: string) => { try { return ctx.secrets?.status?.(k) ?? (ctx.secrets?.get(k) ? 'ok' : 'missing') } catch { return 'unreadable' } }
  return {
    ...publicView(s), running: isRunning(id), installed: inst.ok, buildId: inst.buildId || null, installing: installing === id,
    ports: serverPorts(s), live: liveInfo(id), world: inst.ok ? worldView(worldOfServer(ctx, s)) : null,
    hasJoinPassword: status(joinKeyOf(id)) === 'ok',
    adminPasswordLocked: status(adminKeyOf(id)) === 'unreadable',
    saveRoot: saveRootOf(ctx),
  }
}

const ok = <T extends object>(v: T) => ({ success: true, ...v })
const wrap = (fn: (...a: any[]) => unknown) => async (_e: unknown, ...a: any[]) => {
  try { const r = await fn(...a); return r && typeof r === 'object' && 'success' in (r as object) ? r : ok((r ?? {}) as object) } catch (e) {
    return { success: false, message: errorText(e) }
  }
}

const str = (v: unknown, max: number) => (typeof v === 'string' ? v.replace(/[\r\n\0]/g, '').slice(0, max) : '')

// what the server last said about its options (shown while it's stopped)
const lastOptions = new Map<string, { options: Record<string, string>; advanced: Record<string, string>; creative: boolean }>()

function registerIpc(ipc: GameIpcMain, ctx0: CoreContext, core: GameCoreHooks) {
  ipcOut = ipc
  coreHooks = core
  ctxRef = ctx0
  const ctx = () => ctx0
  const controller = () => { const c = coreHooks?.server(); if (!c) throw new Error('Servers are not available.'); return c }
  const win = () => BrowserWindow.getFocusedWindow() || BrowserWindow.getAllWindows()[0]
  const needRunning = (id: string) => { if (!isRunning(id)) throw new Error('Start the server first: this goes through the running server.') }
  const needStopped = (id: string) => { if (isRunning(id)) throw new Error('Stop the server first.') }

  // servers
  ipc.handle('servers:list', wrap(async () => ({
    servers: listServers(ctx()).map(s => serverView(ctx(), s.id)),
    defaultInstallRoot: serversInstallRoot(ctx()), installing, os: ctx().os,
    secretsProtected: ctx().secrets?.protectedByOs() ?? false, saveRoot: saveRootOf(ctx()),
    startingLocations: STARTING_LOCATIONS,
  })))
  ipc.handle('servers:create', wrap(async (input: unknown) => {
    const i = (input && typeof input === 'object' ? input : {}) as Record<string, unknown>
    if (!ctx().secrets) throw new Error("The app can't keep passwords on this PC, so it can't set up a server.")
    const id = newServerId()
    const dir = typeof i.installDir === 'string' && i.installDir.trim() ? checkedInstallDir(ctx(), i.installDir.trim(), id) : defaultInstallDir(ctx(), id)
    if (listServers(ctx()).some(s => s.installDir === dir)) throw new Error('Another server already uses that folder. Each server needs its own.')
    const name = str(i.name, 64).trim() || 'My Satisfactory server'
    const s = createServer(ctx(), {
      name, installDir: dir,
      ...(typeof i.sessionName === 'string' && i.sessionName.trim() ? { sessionName: i.sessionName } : {}),
      ...(Number.isInteger(i.maxPlayers) ? { maxPlayers: i.maxPlayers as number } : {}),
      newGame: { startingLocation: (STARTING_LOCATIONS as readonly string[]).includes(i.startingLocation as string) ? i.startingLocation as StoredServer['newGame']['startingLocation'] : 'Grass Fields', skipTutorial: i.skipTutorial === true },
    } as Partial<StoredServer>, id)
    // the admin password: the one typed, else one the app makes; kept in the secret store only
    const admin = str(i.adminPassword, 64)
    if (admin) ctx().secrets!.set(adminKeyOf(s.id), admin)
    else ctx().secrets!.getOrCreate(adminKeyOf(s.id), 20)
    const join = str(i.joinPassword, 64)
    if (join) ctx().secrets!.set(joinKeyOf(s.id), join)
    return { server: serverView(ctx(), s.id) }
  }))
  ipc.handle('servers:update', wrap(async (id: unknown, patch: unknown) => {
    const before = getServer(ctx(), id)
    const s = updateServer(ctx(), id, patch)
    const clash = portClash(s, listServers(ctx()))
    if (clash) { saveServer(ctx(), before); throw new Error(clash) }
    if (!isRunning(s.id) && installedAt(ctx(), s.installDir)) syncMaxPlayers(ctx(), s)
    const restartNeeded = isRunning(s.id) && (s.port !== before.port || s.reliablePort !== before.reliablePort || s.maxPlayers !== before.maxPlayers || s.bindAddress !== before.bindAddress)
    if (isRunning(s.id) && s.name !== before.name) { await apiFor(ctx(), s.id).renameServer(s.name).then(() => updateServer(ctx(), s.id, {})).catch(() => undefined) }
    return { server: serverView(ctx(), s.id), ...(restartNeeded ? { note: 'Saved. The server uses it after a restart.' } : {}) }
  }))
  ipc.handle('servers:delete', wrap(async (id: unknown, alsoFiles: unknown) => {
    const s = getServer(ctx(), id)
    needStopped(s.id)
    deleteServer(ctx(), s.id)
    for (const k of [adminKeyOf(s.id), joinKeyOf(s.id), tokenKeyOf(s.id)]) ctx().secrets?.remove(k)
    // the server's program folder only when asked, and only our default one; its world stays in the saves folder
    if (alsoFiles === true && s.installDir === defaultInstallDir(ctx(), s.id)) rmSync(s.installDir, { recursive: true, force: true })
    return {}
  }))
  ipc.handle('servers:setJoinPassword', wrap(async (id: unknown, password: unknown) => {
    const s = getServer(ctx(), id)
    const p = str(password, 64)
    if (p) ctx().secrets?.set(joinKeyOf(s.id), p)
    else ctx().secrets?.remove(joinKeyOf(s.id))
    if (isRunning(s.id) && s.claimed) { await apiFor(ctx(), s.id).setClientPassword(p); return { server: serverView(ctx(), s.id) } }
    if (s.claimed) saveServer(ctx(), { ...s, pending: { ...(s.pending || {}), joinPassword: true } })
    return { server: serverView(ctx(), s.id), note: s.claimed ? 'Saved. The server gets it when it starts.' : 'Saved. The server gets it when it is set up on its first start.' }
  }))
  ipc.handle('servers:setAdminPassword', wrap(async (id: unknown, password: unknown) => {
    // the password the server already has (someone changed it in the game's Server Manager)
    const s = getServer(ctx(), id)
    const p = str(password, 64)
    if (!p) throw new Error('Type the password.')
    ctx().secrets?.set(adminKeyOf(s.id), p)
    ctx().secrets?.remove(tokenKeyOf(s.id))
    if (isRunning(s.id)) await afterReady(ctx(), s.id)
    return { server: serverView(ctx(), s.id) }
  }))
  ipc.handle('servers:trustCertificate', wrap(async (id: unknown) => {
    const s = getServer(ctx(), id)
    needRunning(s.id)
    await trustNewCertificate(ctx(), s.id)
    return { server: serverView(ctx(), s.id) }
  }))
  ipc.handle('servers:retrySignIn', wrap(async (id: unknown) => {
    const s = getServer(ctx(), id)
    needRunning(s.id)
    await afterReady(ctx(), s.id)
    return { server: serverView(ctx(), s.id) }
  }))
  ipc.handle('servers:install', wrap(async (id: unknown, validate: unknown) => installServer(ctx(), getServer(ctx(), id), typeof validate === 'boolean' ? validate : undefined)))
  ipc.handle('servers:start', wrap(async (id: unknown) => controller().start(String(id))))
  ipc.handle('servers:stop', wrap(async (id: unknown) => controller().stop(String(id))))
  ipc.handle('servers:restart', wrap(async (id: unknown) => {
    const st = await controller().stop(String(id))
    const r = await controller().start(String(id))
    return { ...r, ...(st.saved !== undefined ? { saved: st.saved } : {}) }
  }))
  ipc.handle('servers:live', wrap(async (id: unknown) => {
    const s = getServer(ctx(), id)
    const state = await controller().state(s.id)
    return { state, live: liveInfo(s.id), players: isRunning(s.id) ? await controller().players?.(s.id).catch(() => []) ?? [] : [] }
  }))
  ipc.handle('servers:checks', wrap(async (id: unknown) => ({ problems: checksFor(ctx(), getServer(ctx(), id)) })))
  ipc.handle('servers:log', wrap(async (id: unknown, n: unknown) => ({ lines: tailLog(logFileOf(ctx(), getServer(ctx(), id).id), Math.min(2000, Number(n) || 300)) })))
  ipc.handle('servers:commandLine', wrap(async (id: unknown) => {
    const s = getServer(ctx(), id)
    try { const l = launchFor(ctx(), s); return { exe: l.exe, args: l.args } } catch (e) { return { problem: errorText(e) } }
  }))
  ipc.handle('servers:openFolder', wrap(async (id: unknown, which: unknown) => {
    const s = getServer(ctx(), id)
    const p = installPaths(ctx(), s.installDir)
    const saves = saveRootOf(ctx())
    const dir = which === 'saves' && saves ? join(saves, 'server') : which === 'mods' ? p.modsDir : which === 'config' ? p.configDir : s.installDir
    mkdirSync(dir, { recursive: true })
    const err = await shell.openPath(dir)
    return err ? { success: false, message: err } : {}
  }))

  // the server's options and the world's game settings (through the API; queued while stopped)
  ipc.handle('settings:get', wrap(async (id: unknown) => {
    const s = getServer(ctx(), id)
    if (isRunning(s.id) && liveInfo(s.id)?.phase === 'ready') {
      const api = apiFor(ctx(), s.id)
      const [o, a] = await Promise.all([api.getServerOptions(), api.getAdvancedGameSettings()])
      lastOptions.set(s.id, { options: o.serverOptions, advanced: a.advancedGameSettings, creative: a.creativeModeEnabled })
    }
    const last = lastOptions.get(s.id)
    return {
      live: isRunning(s.id) && liveInfo(s.id)?.phase === 'ready',
      options: { ...(last?.options || {}), ...(s.pending?.options || {}) },
      advanced: { ...(last?.advanced || {}), ...(s.pending?.advanced || {}) },
      creative: last?.creative ?? null,
      known: !!last,
      pending: { options: s.pending?.options || {}, advanced: s.pending?.advanced || {} },
    }
  }))
  ipc.handle('settings:apply', wrap(async (id: unknown, kind: unknown, values: unknown) => {
    const s = getServer(ctx(), id)
    const fields = kind === 'advanced' ? ADVANCED_SETTINGS : SERVER_OPTIONS
    const { changes, problems } = cleanApiChanges(fields, (values && typeof values === 'object' ? values : {}) as Record<string, unknown>)
    if (Object.keys(problems).length) return { success: false, message: 'Some settings need fixing first.', problems }
    if (!Object.keys(changes).length) return { applied: false }
    if (isRunning(s.id) && liveInfo(s.id)?.phase === 'ready') {
      const api = apiFor(ctx(), s.id)
      if (kind === 'advanced') {
        // these mark the world as creative for good: a snapshot first
        await takeSnapshot(ctx(), s.id, 'before-settings', { label: 'Before advanced game settings' }).catch(() => null)
        await api.applyAdvancedGameSettings(changes)
      } else await api.applyServerOptions(changes)
      return { applied: true }
    }
    const pending = { ...(s.pending || {}) }
    if (kind === 'advanced') pending.advanced = { ...(pending.advanced || {}), ...changes }
    else pending.options = { ...(pending.options || {}), ...changes }
    saveServer(ctx(), { ...s, pending })
    return { applied: false, note: 'Saved. The server gets these when it starts.' }
  }))

  // saves
  ipc.handle('saves:list', wrap(async (id: unknown) => {
    const s = getServer(ctx(), id)
    const w = worldOfServer(ctx(), s)
    const others = allWorlds(ctx()).filter(x => x.session.toLowerCase() !== s.sessionName.toLowerCase()).map(x => ({ session: x.session, saves: x.saves.length, newestAtMs: x.newestAtMs, playSeconds: x.playSeconds, server: listServers(ctx()).find(o => o.sessionName.toLowerCase() === x.session.toLowerCase())?.name || null }))
    return {
      snapshots: snapshotList(ctx(), s.id), running: isRunning(s.id), ready: liveInfo(s.id)?.phase === 'ready', installed: installedAt(ctx(), s.installDir),
      world: w ? { ...worldView(w), files: w.saves.map(x => ({ saveName: x.saveName, sizeBytes: x.sizeBytes, savedAtMs: x.savedAtMs, autosave: x.autosave })) } : null,
      others, saveRoot: saveRootOf(ctx()),
    }
  }))
  ipc.handle('saves:snapshot', wrap(async (id: unknown, label: unknown) => {
    const m = await takeSnapshot(ctx(), getServer(ctx(), id).id, 'manual', { manual: true, ...(str(label, 80).trim() ? { label: str(label, 80).trim() } : {}) })
    return m ? { id: m.id } : { success: false, message: NOTHING_YET }
  }))
  ipc.handle('saves:restore', wrap(async (id: unknown, snap: unknown) => restore(ctx(), getServer(ctx(), id).id, String(snap))))
  ipc.handle('saves:delete', wrap(async (id: unknown, snap: unknown) => { await removeSnapshot(ctx(), getServer(ctx(), id).id, String(snap)); return {} }))
  ipc.handle('saves:saveNow', wrap(async (id: unknown) => {
    const s = getServer(ctx(), id)
    needRunning(s.id)
    await apiFor(ctx(), s.id).saveGame(stopSaveName(s.sessionName))
    return {}
  }))
  // a save from the server to a file the user picks
  ipc.handle('saves:download', wrap(async (id: unknown, saveName: unknown) => {
    const s = getServer(ctx(), id)
    needRunning(s.id)
    const name = cleanSaveName(saveName)
    if (!name) throw new Error('Pick a save.')
    const r = await dialog.showSaveDialog(win(), { defaultPath: `${name}.sav`, filters: [{ name: 'Satisfactory save', extensions: ['sav'] }] })
    if (r.canceled || !r.filePath) return { canceled: true }
    const bytes = await apiFor(ctx(), s.id, { maxBytes: 1024 * 1024 * 1024, timeoutMs: 120_000 }).downloadSaveGame(name)
    if (!readSaveHeader(bytes)) throw new Error("What the server sent isn't a save the app can read, so it wasn't written.")
    writeFileSync(r.filePath, bytes)
    return { file: basename(r.filePath), sizeBytes: bytes.length }
  }))
  // a save file from this PC onto the server, then loaded: it becomes this server's world
  ipc.handle('saves:upload', wrap(async (id: unknown) => {
    const s = getServer(ctx(), id)
    needRunning(s.id)
    const r = await dialog.showOpenDialog(win(), { properties: ['openFile'], filters: [{ name: 'Satisfactory save', extensions: ['sav'] }] })
    if (r.canceled || !r.filePaths[0]) return { canceled: true }
    const file = r.filePaths[0]
    if (statSync(file).size > 1024 * 1024 * 1024) throw new Error('That file is too big to be a save.')
    const bytes = new Uint8Array(readFileSync(file))
    const h = readSaveHeader(bytes)
    if (!h) throw new Error("That file isn't a Satisfactory save the app can read.")
    const taken = listServers(ctx()).find(o => o.id !== s.id && o.sessionName.toLowerCase() === h.sessionName.toLowerCase())
    if (taken) throw new Error(`That save is of the world "${h.sessionName}", which "${taken.name}" plays. Each server needs its own world.`)
    // listed as running while it uploads, so closing the app asks first
    return trackWork('world', `Bringing in ${h.sessionName}`, async () => {
      // what this server played before stays in its snapshots
      await takeSnapshot(ctx(), s.id, 'before-upload', { label: `Before loading ${basename(file)}` }).catch(() => null)
      const name = cleanSaveName(basename(file)) || h.sessionName
      await apiFor(ctx(), s.id, { timeoutMs: 120_000 }).uploadSaveGame(name, bytes, { load: true })
      saveServer(ctx(), { ...getServer(ctx(), s.id), sessionName: h.sessionName })
      return { session: h.sessionName, saveName: name }
    })
  }))

  // mods (server, from ficsit.app)
  ipc.handle('mods:state', wrap(async (id: unknown) => ({ ...modState(ctx(), getServer(ctx(), id)), running: isRunning(String(id)) })))
  ipc.handle('mods:search', wrap(async (q: unknown, page: unknown) => searchMods(str(q, 100), Number.isInteger(page) ? page as number : 0)))
  ipc.handle('mods:info', wrap(async (ref: unknown) => ({ info: await modInfo(str(ref, 64)) })))
  const changeMods = async (id: unknown, f: (wanted: string[]) => string[], update = false) => {
    const s = getServer(ctx(), id)
    needStopped(s.id)
    if (!installedAt(ctx(), s.installDir)) throw new Error('Install the server first.')
    const wanted = f(loadModsFile(ctx(), s.id).wanted)
    return { result: await applyMods(ctx(), s, wanted, { update, onLine: l => ipcOut?.send('mods:line', s.id, l) }) }
  }
  ipc.handle('mods:add', wrap(async (id: unknown, ref: unknown) => {
    const r = str(ref, 64)
    if (!/^[A-Za-z0-9_]{1,64}$/.test(r)) throw new Error('Pick a mod.')
    return changeMods(id, w => [...new Set([...w, r])])
  }))
  ipc.handle('mods:remove', wrap(async (id: unknown, ref: unknown) => changeMods(id, w => w.filter(x => x !== str(ref, 64)))))
  ipc.handle('mods:update', wrap(async (id: unknown) => changeMods(id, w => w, true)))
  ipc.handle('mods:undo', wrap(async (id: unknown) => {
    const s = getServer(ctx(), id)
    needStopped(s.id)
    await undoLastModChange(ctx(), s)
    return {}
  }))

  // play
  ipc.handle('play:info', wrap(async () => {
    const fromSteam = await detectFromDescriptor(satisfactoryGame, ctx().os).catch(() => null)
    const installed = fromSteam ? clientMods(fromSteam.dir).filter(m => m.version).map(m => ({ reference: m.reference, version: m.version!, ...(m.name ? { name: m.name } : {}) })) : []
    const have = Object.fromEntries(installed.map(m => [m.reference, m.version]))
    const friends = loadSettings(ctx()).friends.map(f => ({ ...f, match: f.mods ? compareMods(f.mods, have) : [] }))
    return { installed: !!fromSteam, proton: !!fromSteam?.proton, appId: SATISFACTORY_CLIENT_APP_ID, clientMods: installed, friends }
  }))
  ipc.handle('play:copyFriendPassword', wrap(async (address: unknown, port: unknown) => {
    if (typeof address !== 'string') throw new Error('Pick a server.')
    const key = friendPasswordKey(address, Number.isInteger(port) ? port as number : undefined)
    if (!ctx().secrets?.get(key)) throw new Error('That code had no password in it.')
    return { key }
  }))
}

// every password the game keeps, all in its secret store: admin and join passwords, the
// server's API token, friends' passwords
function satisfactorySecrets(ctx: CoreContext): string[] {
  return secretSet([...listServers(ctx).map(s => joinPasswordOf(ctx, s.id)), ...storeValues(ctx.secrets)])
}

export const satisfactoryMain: GameMain = {
  id: 'satisfactory',
  detect,
  server: provider,
  configs: satisfactoryConfigs,
  saves: satisfactorySaves,
  share: {
    exportBundle: (opts, ctx) => exportBundle(ctx, opts),
    previewImport: async (b) => previewLines(b),
    importBundle: (b, ctx) => importBundle(ctx, b),
  },
  launch: async () => ({ via: 'steam', url: `steam://run/${SATISFACTORY_CLIENT_APP_ID}`, args: [], warnings: [] }),
  registerIpc,
  allowedFolders: (ctx) => {
    const installs = [...new Set(listServers(ctx).map(s => s.installDir).filter(Boolean))]
    const configs = installs.map(d => installPaths(ctx, d).configDir)
    const saves = saveRootOf(ctx)
    return { config: configs, open: [serversDir(ctx), ...installs, join(ctx.dataDir, 'snapshots'), ...(saves ? [saves] : [])] }
  },
  // per server program: the game port (UDP) and, over TCP, the game port (the HTTPS API the
  // game's Server Manager uses) and the reliable port
  firewallEntries: (ctx) => {
    if (ctx.os !== 'win32') return []
    return listServers(ctx).map(s => ({
      program: joinPath('win32', s.installDir, SERVER_BINARY.win32),
      ports: serverPorts(s).filter(p => p.protocol === 'udp').map(p => p.port),
      tcpPorts: serverPorts(s).filter(p => p.protocol === 'tcp').map(p => p.port),
    }))
  },
  diagnostics: async (ctx) => {
    const servers = listServers(ctx)
    const lines = [`Servers: ${servers.length}`, `Passwords protected by the OS: ${ctx.secrets?.protectedByOs() ? 'yes' : 'no'}`, `Saves folder: ${saveRootOf(ctx) || 'none'}`]
    const secrets = satisfactorySecrets(ctx)
    for (const s of servers) {
      const w = installedAt(ctx, s.installDir) ? worldOfServer(ctx, s) : undefined
      lines.push(`- ${s.name} (${s.id}): port ${s.port}, reliable ${s.reliablePort}, max players ${s.maxPlayers}, world "${s.sessionName}" ${w ? `(${w.saves.length} saves)` : '(none yet)'}, claimed ${s.claimed ? 'yes' : 'no'}, cert pinned ${s.certPin ? 'yes' : 'no'}, installed ${installedAt(ctx, s.installDir) ? 'yes' : 'no'}, running ${isRunning(s.id) ? 'yes' : 'no'}, mods ${modState(ctx, s).installed.map(m => `${m.reference} ${m.version || '?'}`).join(', ') || 'none'}`)
      const live = liveInfo(s.id)
      if (live) lines.push(`  ${live.phase}, players ${live.players}/${live.playerLimit ?? '?'}${live.apiProblem ? `, API: ${live.apiProblem}` : ''}${live.problems.length ? `, problems: ${live.problems.join('; ')}` : ''}`)
    }
    return { lines, secrets }
  },
  secretValues: (ctx) => {
    try { return satisfactorySecrets(ctx) } catch { return [] }
  },
}

