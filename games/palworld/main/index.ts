// Palworld's main side (GameMain): servers run by the core's supervisor and stopped through
// the game's admin API, the server install from the core's SteamCMD template, settings,
// snapshots, co-op worlds, Windows server mods and share codes. The Palworld screens talk to
// it on game:palworld:* (registerIpc below); the core's generic parts use the providers.

import { secretSet, storeValues } from '../../../shared/games/secrets'
import { shell } from 'electron'
import { existsSync, mkdirSync, readFileSync, rmSync } from 'fs'
import { join } from 'path'
import type { CoreContext, GameCoreHooks, GameInstall, GameIpcMain, GameMain, ServerState } from '../../../shared/games/types'
import { palworldGame } from '../module'
import { detectFromDescriptor } from '../../../core/main/steam/detect'
import { installSteamServer, realSteamServerDeps, serverInstallState } from '../../../core/main/steam/steamServer'
import { checkedInstallDir } from './installDir'
import { PALWORLD_SERVER_TEMPLATE } from '../shared/serverTemplate'
import { PALWORLD_CLIENT_APP_ID } from '../shared/constants'
import { serverPaths } from '../shared/paths'
import { adminKeyOf, publicView, serverPorts, type StoredServer } from '../shared/storedServer'
import { normalizeUserId } from '../shared/restApi'
import { listServers, getServer, createServer, updateServer, deleteServer, loadSettings, newServerId } from './store'
import { defaultInstallDir, serversDir, serversInstallRoot, logFileOf } from './paths'
import { palworldServer, liveInfo, launchFor, installedAt, checksFor, apiFor } from './server'
import { palworldSaves, setServerHooks, snapshotList, takeSnapshot, restore, removeSnapshot, activeWorld, worldsOf, NOTHING_YET } from './saves'
import { palworldConfigs } from './configs'
import { ensureSettings, platformOf, readSettingsValues, adminPasswordLocked, repairAdminPassword } from './settingsFile'
import { tailLog } from './log'
import { modState, setModEnabled, setAllMods, workshopItems, addWorkshopItem, removeServerMod } from './mods'
import { listCoopWorlds, planImport, runImport } from './coop'
import { exportBundle, importBundle, previewLines, friendPasswordKey } from './share'
import { redactArgs } from './redact'
import { palworldConsoleFriends } from '../shared/listing'
import { asVisibility } from '../../../shared/games/listing'

// servers running now (the supervisor's states, as the provider's hook sees them)
const running = new Set<string>()
const isRunning = (id: string) => running.has(id)

let coreHooks: GameCoreHooks | null = null
let ctxRef: CoreContext | null = null
const provider = palworldServer(isRunning, () => ctxRef!)
const providerOnState = provider.onState!
provider.onState = (p, state: ServerState, ctx, detail) => {
  if (state === 'stopped' || state === 'crashed') running.delete(p.id)
  else running.add(p.id)
  providerOnState(p, state, ctx, detail)
}
// snapshots of a running server ask it to save first
setServerHooks(isRunning, async (id) => {
  if (!ctxRef) return false
  try { await apiFor(ctxRef, getServer(ctxRef, id)).save(); return true } catch { return false }
})

let ipcOut: GameIpcMain | null = null

// ── server install (the core's SteamCMD template) ──

let installing: string | null = null
async function installServer(ctx: CoreContext, s: StoredServer, validate?: boolean): Promise<{ success: boolean; message?: string; buildId?: string; updated?: boolean }> {
  if (installing) return { success: false, message: 'A server is already being installed or updated.' }
  if (isRunning(s.id)) return { success: false, message: 'Stop the server first: its files are in use.' }
  if (ctx.os === 'darwin') return { success: false, message: 'The Palworld server runs on Windows and Linux.' }
  installing = s.id
  try {
    const r = await installSteamServer(PALWORLD_SERVER_TEMPLATE, platformOf(ctx), s.installDir, realSteamServerDeps(ctx.steamcmdDir), {
      ...(validate !== undefined ? { validate } : {}), onLine: l => ipcOut?.send('install:line', s.id, l),
    })
    if (r.success) ensureSettings(ctx, getServer(ctx, s.id))
    return { success: r.success, ...(r.message ? { message: r.message } : {}), ...(r.buildId ? { buildId: r.buildId } : {}), updated: !!r.previousBuildId && r.previousBuildId !== r.buildId }
  } finally {
    installing = null
  }
}

// ── the game ──

async function detect(ctx: CoreContext): Promise<GameInstall | null> {
  const fromSteam = await detectFromDescriptor(palworldGame, ctx.os).catch(() => null)
  const ours = listServers(ctx).map(s => s.installDir).find(d => installedAt(ctx, d))
  const serverDir = ours || fromSteam?.serverDir
  if (!fromSteam && !serverDir) return null
  return { dir: fromSteam?.dir || serverDir!, ...(fromSteam?.library ? { library: fromSteam.library } : {}), ...(fromSteam?.buildId ? { buildId: fromSteam.buildId } : {}), ...(serverDir ? { serverDir } : {}), ...(!fromSteam || fromSteam.serverOnly ? { serverOnly: true } : {}), ...(fromSteam?.proton ? { proton: fromSteam.proton } : {}) }
}

function serverView(ctx: CoreContext, id: string) {
  const s = getServer(ctx, id)
  const inst = ctx.os === 'darwin' ? { ok: false, missing: [] } : serverInstallState(PALWORLD_SERVER_TEMPLATE, platformOf(ctx), s.installDir, realSteamServerDeps(ctx.steamcmdDir))
  const w = inst.ok ? activeWorld(ctx, s) : undefined
  const values = readSettingsValues(ctx, s)
  return {
    ...publicView(s), running: isRunning(id), installed: inst.ok, buildId: inst.buildId || null, installing: installing === id,
    ports: serverPorts(s), live: liveInfo(id),
    world: w ? { id: w.id, saved: w.saved, players: w.players.length, sizeBytes: w.sizeBytes, modifiedAtMs: w.modifiedAtMs ?? null, gameBackups: w.backups.length, hasWorldOption: w.hasWorldOption } : null,
    hasJoinPassword: !!values.ServerPassword,
    keepGameBackups: values.bIsUseBackupSaveData === undefined ? true : /^true$/i.test(values.bIsUseBackupSaveData),
    settingsExist: Object.keys(values).length > 0,
    // the stored admin password can't be unlocked right now (a locked keyring): never replaced
    // by itself, the Server tab offers the fix
    adminPasswordLocked: adminPasswordLocked(ctx, id),
  }
}

const ok = <T extends object>(v: T) => ({ success: true, ...v })
const wrap = (fn: (...a: any[]) => unknown) => async (_e: unknown, ...a: any[]) => {
  try { const r = await fn(...a); return r && typeof r === 'object' && 'success' in (r as object) ? r : ok((r ?? {}) as object) } catch (e) {
    return { success: false, message: e instanceof Error ? e.message : String(e) }
  }
}

function adminCall<T>(ctx: CoreContext, id: unknown, f: (api: ReturnType<typeof apiFor>) => Promise<T>): Promise<T> {
  const s = getServer(ctx, id)
  if (!isRunning(s.id)) throw new Error('The server is stopped.')
  return f(apiFor(ctx, s))
}

function readBans(ctx: CoreContext, s: StoredServer): string[] {
  const p = serverPaths(platformOf(ctx), s.installDir).banlist
  if (!existsSync(p)) return []
  return readFileSync(p, 'utf-8').split(/\r?\n/).map(l => l.trim()).filter(Boolean).slice(0, 2000)
}

function registerIpc(ipc: GameIpcMain, ctx0: CoreContext, core: GameCoreHooks) {
  ipcOut = ipc
  coreHooks = core
  ctxRef = ctx0
  const ctx = () => ctx0
  const controller = () => { const c = coreHooks?.server(); if (!c) throw new Error('Servers are not available.'); return c }

  // servers
  ipc.handle('servers:list', wrap(async () => ({
    servers: listServers(ctx()).map(s => serverView(ctx(), s.id)),
    defaultInstallRoot: serversInstallRoot(ctx()), installing, os: ctx().os,
    secretsProtected: ctx().secrets?.protectedByOs() ?? false,
  })))
  ipc.handle('servers:create', wrap(async (input: unknown) => {
    const i = (input && typeof input === 'object' ? input : {}) as Record<string, unknown>
    const id = newServerId()
    const dir = typeof i.installDir === 'string' && i.installDir.trim() ? checkedInstallDir(ctx(), i.installDir.trim(), id) : defaultInstallDir(ctx(), id)
    if (listServers(ctx()).some(s => s.installDir === dir)) throw new Error('Another server already uses that folder. Each server needs its own.')
    const name = typeof i.name === 'string' && i.name.trim() ? i.name.trim().replace(/"/g, '').slice(0, 80) : 'My Palworld server'
    const s = createServer(ctx(), {
      name, installDir: dir,
      ...(Number.isInteger(i.players) ? { players: i.players as number } : {}),
      // "Who can find this server?": only "everyone" makes it a community server (-publiclobby).
      // consoleFriends (the older name for the same thing) still works for old callers
      consoleFriends: typeof i.consoleFriends === 'boolean' && i.visibility === undefined ? i.consoleFriends : palworldConsoleFriends(asVisibility(i.visibility)),
    }, id)
    // the admin password is made now and kept by the app; the join password goes into the settings file
    const password = typeof i.password === 'string' ? i.password.replace(/"/g, '').slice(0, 64) : ''
    ensureSettings(ctx(), s, { ...(password ? { ServerPassword: password } : {}) })
    return { server: serverView(ctx(), s.id) }
  }))
  ipc.handle('servers:update', wrap(async (id: unknown, patch: unknown) => {
    const s = updateServer(ctx(), id, patch)
    if (!isRunning(s.id)) ensureSettings(ctx(), s)
    return { server: serverView(ctx(), s.id), ...(isRunning(s.id) ? { note: 'Saved. The server uses it after a restart.' } : {}) }
  }))
  ipc.handle('servers:delete', wrap(async (id: unknown, alsoFiles: unknown) => {
    const s = getServer(ctx(), id)
    if (isRunning(s.id)) throw new Error('Stop the server first.')
    deleteServer(ctx(), s.id)
    ctx().secrets?.remove(adminKeyOf(s.id))
    // the server's own folder (program and worlds) only when asked, and only our default one
    if (alsoFiles === true && s.installDir === defaultInstallDir(ctx(), s.id)) rmSync(s.installDir, { recursive: true, force: true })
    return {}
  }))
  ipc.handle('servers:fixAdminPassword', wrap(async (id: unknown) => {
    const s = getServer(ctx(), id)
    const r = repairAdminPassword(ctx(), s, isRunning(s.id))
    return { ...r, server: serverView(ctx(), s.id) }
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
    let metrics: unknown = null
    if (isRunning(s.id) && liveInfo(s.id)?.ready) metrics = await apiFor(ctx(), s, 3000).metrics().catch(() => null)
    return { state, live: liveInfo(s.id), metrics, players: isRunning(s.id) ? await controller().players?.(s.id).catch(() => []) ?? [] : [] }
  }))
  ipc.handle('servers:checks', wrap(async (id: unknown) => ({ problems: checksFor(ctx(), getServer(ctx(), id), isRunning) })))
  ipc.handle('servers:log', wrap(async (id: unknown, n: unknown) => ({ lines: tailLog(logFileOf(ctx(), getServer(ctx(), id).id), Math.min(2000, Number(n) || 300)) })))
  ipc.handle('servers:commandLine', wrap(async (id: unknown) => {
    const s = getServer(ctx(), id)
    try { const l = launchFor(ctx(), s); return { exe: l.exe, args: redactArgs(l.args) } } catch (e) { return { problem: e instanceof Error ? e.message : String(e) } }
  }))
  ipc.handle('servers:openFolder', wrap(async (id: unknown, which: unknown) => {
    const s = getServer(ctx(), id)
    const sp = serverPaths(platformOf(ctx()), s.installDir)
    const dir = which === 'world' ? (activeWorld(ctx(), s)?.path || sp.saveRoot) : which === 'mods' ? join(s.installDir, 'Mods') : s.installDir
    mkdirSync(dir, { recursive: true })
    const err = await shell.openPath(dir)
    return err ? { success: false, message: err } : {}
  }))
  // admin: announce, kick, ban (the server's own ban list), unban
  ipc.handle('admin:announce', wrap(async (id: unknown, message: unknown) => {
    const m = typeof message === 'string' ? message.trim().slice(0, 200) : ''
    await adminCall(ctx(), id, api => api.announce(m))
    return {}
  }))
  ipc.handle('admin:kick', wrap(async (id: unknown, userId: unknown) => {
    const u = normalizeUserId(String(userId ?? ''))
    if (!u) throw new Error("That isn't a player id.")
    await adminCall(ctx(), id, api => api.kick(u, 'You were kicked by the host.'))
    return {}
  }))
  ipc.handle('admin:ban', wrap(async (id: unknown, userId: unknown) => {
    const u = normalizeUserId(String(userId ?? ''))
    if (!u) throw new Error("That isn't a player id. Use the id from the player list, or a Steam id (17 digits).")
    await adminCall(ctx(), id, api => api.ban(u, 'You were banned by the host.'))
    return {}
  }))
  ipc.handle('admin:unban', wrap(async (id: unknown, userId: unknown) => {
    const u = normalizeUserId(String(userId ?? ''))
    if (!u) throw new Error("That isn't a player id.")
    await adminCall(ctx(), id, api => api.unban(u))
    return {}
  }))
  ipc.handle('admin:bans', wrap(async (id: unknown) => ({ bans: readBans(ctx(), getServer(ctx(), id)) })))

  // saves
  ipc.handle('saves:list', wrap(async (id: unknown) => {
    const s = getServer(ctx(), id)
    const w = activeWorld(ctx(), s)
    return {
      snapshots: snapshotList(ctx(), s.id), running: isRunning(s.id), installed: installedAt(ctx(), s.installDir),
      world: w ? { id: w.id, saved: w.saved, players: w.players.length, sizeBytes: w.sizeBytes, modifiedAtMs: w.modifiedAtMs ?? null, gameBackups: w.backups.length } : null,
      worlds: installedAt(ctx(), s.installDir) ? worldsOf(ctx(), s).map(x => ({ id: x.id, active: x.active, saved: x.saved })) : [],
    }
  }))
  ipc.handle('saves:snapshot', wrap(async (id: unknown, label: unknown) => {
    const m = await takeSnapshot(ctx(), getServer(ctx(), id).id, 'manual', { manual: true, ...(typeof label === 'string' && label.trim() ? { label: label.trim().slice(0, 80) } : {}) })
    return m ? { id: m.id } : { success: false, message: NOTHING_YET }
  }))
  ipc.handle('saves:restore', wrap(async (id: unknown, snap: unknown) => restore(ctx(), getServer(ctx(), id).id, String(snap))))
  ipc.handle('saves:delete', wrap(async (id: unknown, snap: unknown) => { await removeSnapshot(ctx(), getServer(ctx(), id).id, String(snap)); return {} }))
  // co-op worlds from the game on this PC
  ipc.handle('coop:list', wrap(async () => ({ worlds: await listCoopWorlds(ctx()) })))
  ipc.handle('coop:plan', wrap(async (id: unknown, dir: unknown) => {
    const s = getServer(ctx(), id)
    return { plan: await planImport(ctx(), s, dir, isRunning(s.id), true) }
  }))
  ipc.handle('coop:import', wrap(async (id: unknown, dir: unknown) => {
    const s = getServer(ctx(), id)
    if (isRunning(s.id)) throw new Error('Stop the server first: it would save over the world.')
    return runImport(ctx(), s, dir, false, true)
  }))

  // mods (Windows server)
  ipc.handle('mods:state', wrap(async (id: unknown) => ({ ...modState(ctx(), getServer(ctx(), id)), running: isRunning(String(id)) })))
  ipc.handle('mods:toggle', wrap(async (id: unknown, pkg: unknown, on: unknown) => {
    const s = getServer(ctx(), id)
    if (isRunning(s.id)) throw new Error('Stop the server first: it reads its mods when it starts.')
    await setModEnabled(ctx(), s, String(pkg), on === true)
    return {}
  }))
  ipc.handle('mods:all', wrap(async (id: unknown, on: unknown) => {
    const s = getServer(ctx(), id)
    if (isRunning(s.id)) throw new Error('Stop the server first.')
    await setAllMods(ctx(), s, on === true)
    return {}
  }))
  ipc.handle('mods:workshop', wrap(async () => ({ items: await workshopItems(ctx()) })))
  ipc.handle('mods:add', wrap(async (id: unknown, workshopId: unknown) => {
    const s = getServer(ctx(), id)
    if (isRunning(s.id)) throw new Error('Stop the server first.')
    if (typeof workshopId !== 'string' || !/^\d{1,20}$/.test(workshopId)) throw new Error('Pick a Workshop item.')
    return { result: await addWorkshopItem(ctx(), s, workshopId) }
  }))
  ipc.handle('mods:remove', wrap(async (id: unknown, folder: unknown) => {
    const s = getServer(ctx(), id)
    if (isRunning(s.id)) throw new Error('Stop the server first.')
    return { result: await removeServerMod(ctx(), s, String(folder)) }
  }))
  ipc.handle('mods:startWithout', wrap(async (id: unknown) => {
    updateServer(ctx(), id, { noModsOnce: true })
    return controller().start(String(id))
  }))

  // play
  ipc.handle('play:info', wrap(async () => {
    const fromSteam = await detectFromDescriptor(palworldGame, ctx().os).catch(() => null)
    return { installed: !!fromSteam, proton: !!fromSteam?.proton, appId: PALWORLD_CLIENT_APP_ID, friends: loadSettings(ctx()).friends }
  }))
  ipc.handle('play:copyFriendPassword', wrap(async (address: unknown, port: unknown) => {
    if (typeof address !== 'string') throw new Error('Pick a server.')
    const key = friendPasswordKey(address, Number.isInteger(port) ? port as number : undefined)
    if (!ctx().secrets?.get(key)) throw new Error('That code had no password in it.')
    return { key }
  }))
}

// every password the game keeps: the admin password (secret store, and the settings file it
// is written to), each server's join password (in the settings file) and the store's values
function palworldSecrets(ctx: CoreContext): string[] {
  const fromFiles = listServers(ctx).flatMap(s => { const v = readSettingsValues(ctx, s); return [v.ServerPassword, v.AdminPassword] })
  return secretSet([...fromFiles, ...storeValues(ctx.secrets)])
}

export const palworldMain: GameMain = {
  id: 'palworld',
  detect,
  server: provider,
  configs: palworldConfigs,
  saves: palworldSaves,
  share: {
    exportBundle: (opts, ctx) => exportBundle(ctx, opts),
    previewImport: async (b) => previewLines(b),
    importBundle: (b, ctx) => importBundle(ctx, b),
  },
  launch: async () => ({ via: 'steam', url: `steam://run/${PALWORLD_CLIENT_APP_ID}`, args: [], warnings: [] }),
  registerIpc,
  allowedFolders: (ctx) => {
    const installs = [...new Set(listServers(ctx).map(s => s.installDir).filter(Boolean))]
    const configs = installs.map(d => serverPaths(platformOf(ctx), d).configDir)
    return { config: configs, open: [serversDir(ctx), ...installs, join(ctx.dataDir, 'snapshots')] }
  },
  // the game port (and the Steam query port for console friends) for each server's program;
  // never the admin API port (the core takes local-only ports out too)
  firewallEntries: (ctx) => {
    if (ctx.os !== 'win32') return []
    return listServers(ctx).map(s => ({ program: serverPaths('win32', s.installDir).binary, ports: serverPorts(s).filter(p => p.public && !p.localOnly && p.protocol === 'udp').map(p => p.port) }))
  },
  diagnostics: async (ctx) => {
    const servers = listServers(ctx)
    const lines = [`Servers: ${servers.length}`, `Passwords protected by the OS: ${ctx.secrets?.protectedByOs() ? 'yes' : 'no'}`]
    const secrets = palworldSecrets(ctx)
    for (const s of servers) {
      const w = installedAt(ctx, s.installDir) ? activeWorld(ctx, s) : undefined
      lines.push(`- ${s.name} (${s.id}): port ${s.port}, admin API ${s.restPort}, players ${s.players}, console friends ${s.consoleFriends ? 'on' : 'off'}, installed ${installedAt(ctx, s.installDir) ? 'yes' : 'no'}, running ${isRunning(s.id) ? 'yes' : 'no'}, world ${w ? `${w.id}${w.saved ? '' : ' (not saved yet)'}${w.hasWorldOption ? ' WITH WorldOption.sav' : ''}` : 'none yet'}`)
      const live = liveInfo(s.id)
      if (live) lines.push(`  ready ${live.ready}, version ${live.version || '?'}, players ${live.players.length}${live.apiProblem ? `, admin API: ${live.apiProblem}` : ''}${live.problems.length ? `, problems: ${live.problems.join('; ')}` : ''}`)
    }
    return { lines, secrets }
  },
  secretValues: (ctx) => {
    try { return palworldSecrets(ctx) } catch { return [] }
  },
}

