// Don't Starve Together's main side (GameMain): servers of two worlds run by the core's
// supervisor as one group, the server install from the core's SteamCMD template (one install
// for every DST server), cluster and world settings, Workshop mods, snapshots and share
// codes. The DST screens talk to it on game:dst:* (registerIpc below).

import { secretSet, storeValues } from '../../../shared/games/secrets'
import { shell } from 'electron'
import { existsSync, mkdirSync, readFileSync, rmSync } from 'fs'
import { join } from 'path'
import type { CoreContext, GameCoreHooks, GameInstall, GameIpcMain, GameMain, ServerState } from '../../../shared/games/types'
import { dstGame } from '../module'
import { detectFromDescriptor } from '../../../core/main/steam/detect'
import { installSteamServer, realSteamServerDeps } from '../../../core/main/steam/steamServer'
import { DST_SERVER_TEMPLATE } from '../shared/serverTemplate'
import { CLIENT_DATA, DST_CLIENT_APP_ID, TOKEN_PAGE, type ShardId } from '../shared/constants'
import { clusterFacts } from '../shared/cluster'
import { cleanToken, looksLikeKleiToken, maskToken, tokenKey, tokenProblem, clusterKeyKey } from '../shared/token'
import { readWorldgenOverride, PLAYSTYLES, WORLD_SETTINGS } from '../shared/worldgen'
import { serverPorts, type StoredServer } from '../shared/storedServer'
import { serverExe, shardsOf } from '../shared/launch'
import { parseIni } from '../../../shared/config/formats/ini'
import { listServers, getServer, createServer, updateServer, deleteServer, loadSettings } from './store'
import { defaultInstallDir, logFileOf, serversDir, workshopCacheDir } from './paths'
import { dstServer, liveInfo, checksFor, installCheck, launchesFor } from './server'
import { dstSaves, setServerHooks, snapshotList, takeSnapshot, restore, removeSnapshot, NOTHING_YET } from './saves'
import { dstConfigs } from './configs'
import { clusterPath, createClusterFiles, platformOf, prepareCluster, readClusterIni, shardPath, storedToken, worldExists } from './files'
import { tailLog } from './log'
import { addMods, downloadMods, modState, removeMod, setModEnabled, setModOptions } from './mods'
import { exportBundle, importBundle, previewLines, friendPasswordKey } from './share'

const running = new Set<string>()
const isRunning = (id: string) => running.has(id)

let coreHooks: GameCoreHooks | null = null
let ctxRef: CoreContext | null = null
let ipcOut: GameIpcMain | null = null

const provider = dstServer(isRunning, () => ctxRef, (id, line) => ipcOut?.send('server:note', id, line))
const providerOnState = provider.onState!
provider.onState = (p, state: ServerState, ctx, detail) => {
  if (state === 'stopped' || state === 'crashed') running.delete(p.id)
  else running.add(p.id)
  providerOnState(p, state, ctx, detail)
}

// a snapshot of a running server asks the surface to save first (it saves both worlds), then
// waits a moment for the files
setServerHooks(isRunning, async (id) => {
  const c = coreHooks?.server()
  if (!c?.command) return false
  const ok = await c.command(id, 'c_save()', 'master')
  if (ok) await new Promise(r => setTimeout(r, 4000))
  return ok
})

// ── the server install (one for all DST servers) ──

let installing = false
async function installServer(ctx: CoreContext, validate?: boolean): Promise<{ success: boolean; message?: string; buildId?: string; updated?: boolean }> {
  if (installing) return { success: false, message: 'The server is already being installed or updated.' }
  const dir = defaultInstallDir(ctx)
  if (listServers(ctx).some(s => s.installDir === dir && isRunning(s.id))) return { success: false, message: 'Stop your DST servers first: their program files are in use.' }
  if (ctx.os === 'darwin') return { success: false, message: "The Don't Starve Together server runs on Windows and Linux." }
  installing = true
  try {
    const r = await installSteamServer(DST_SERVER_TEMPLATE, platformOf(ctx), dir, realSteamServerDeps(ctx.steamcmdDir), {
      ...(validate !== undefined ? { validate } : {}), onLine: l => ipcOut?.send('install:line', l),
    })
    return { success: r.success, ...(r.message ? { message: r.message } : {}), ...(r.buildId ? { buildId: r.buildId } : {}), updated: !!r.previousBuildId && r.previousBuildId !== r.buildId }
  } finally {
    installing = false
  }
}

async function detect(ctx: CoreContext): Promise<GameInstall | null> {
  const fromSteam = await detectFromDescriptor(dstGame, ctx.os).catch(() => null)
  const ours = installCheck(ctx, defaultInstallDir(ctx)).ok ? defaultInstallDir(ctx) : undefined
  const serverDir = ours || fromSteam?.serverDir
  if (!fromSteam && !serverDir) return null
  return { dir: fromSteam?.dir || serverDir!, ...(fromSteam?.library ? { library: fromSteam.library } : {}), ...(fromSteam?.buildId ? { buildId: fromSteam.buildId } : {}), ...(serverDir ? { serverDir } : {}), ...(!fromSteam || fromSteam.serverOnly ? { serverOnly: true } : {}) }
}

function serverView(ctx: CoreContext, id: string) {
  const s = getServer(ctx, id)
  const inst = installCheck(ctx, s.installDir)
  const facts = clusterFacts(readClusterIni(ctx, s))
  const tok = storedToken(ctx, s)
  const wgo = join(shardPath(ctx, s, 'master'), 'worldgenoverride.lua')
  const world = readWorldgenOverride(existsSync(wgo) ? readFileSync(wgo, 'utf-8') : '')
  return {
    id: s.id, name: facts.name || s.name, createdAt: s.createdAt, caves: s.caves, access: s.access, localOnly: !!s.localOnly,
    ports: s.ports, portList: serverPorts(s), world: s.world, worldNow: worldExists(ctx, s) ? world.choice : null, worldExists: worldExists(ctx, s),
    maxPlayers: facts.maxPlayers, pvp: facts.pvp, hasPassword: facts.hasPassword,
    running: isRunning(id), installed: inst.ok, buildId: inst.buildId || null, installing,
    token: s.access === 'internet' ? (tok.unreadable ? { state: 'locked' as const } : tok.token ? { state: 'set' as const, masked: maskToken(tok.token) } : { state: 'missing' as const }) : null,
    mods: { count: s.mods.length, clientCount: s.clientMods.length },
    snapshots: s.snapshots, live: liveInfo(id),
  }
}

const ok = <T extends object>(v: T) => ({ success: true, ...v })
const wrap = (fn: (...a: any[]) => unknown) => async (_e: unknown, ...a: any[]) => {
  try { const r = await fn(...a); return r && typeof r === 'object' && 'success' in (r as object) ? r : ok((r ?? {}) as object) } catch (e) {
    return { success: false, message: e instanceof Error ? e.message : String(e) }
  }
}

const stopped = (s: StoredServer, what = 'Stop the server first.') => { if (isRunning(s.id)) throw new Error(what) }
const luaQuote = (t: string) => `"${t.replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/[\r\n]+/g, ' ')}"`

function registerIpc(ipc: GameIpcMain, ctx0: CoreContext, core: GameCoreHooks) {
  ipcOut = ipc
  coreHooks = core
  ctxRef = ctx0
  const ctx = () => ctx0
  const controller = () => { const c = coreHooks?.server(); if (!c) throw new Error('Servers are not available.'); return c }

  // servers
  ipc.handle('servers:list', wrap(async () => {
    const inst = installCheck(ctx(), defaultInstallDir(ctx()))
    return {
      servers: listServers(ctx()).map(s => serverView(ctx(), s.id)),
      install: { dir: defaultInstallDir(ctx()), installed: inst.ok, buildId: inst.buildId || null, installing },
      os: ctx().os, secretsProtected: ctx().secrets?.protectedByOs() ?? false, tokenPage: TOKEN_PAGE,
      playstyles: PLAYSTYLES.map(p => ({ id: p.id, label: p.label, help: p.help })), worldSettings: WORLD_SETTINGS,
    }
  }))
  ipc.handle('servers:create', wrap(async (input: unknown) => {
    const i = (input && typeof input === 'object' ? input : {}) as Record<string, unknown>
    const name = typeof i.name === 'string' && i.name.trim() ? i.name.trim().slice(0, 80) : 'My DST server'
    const access = i.access === 'home' ? 'home' as const : 'internet' as const
    const caves = i.caves !== false
    const playstyle = PLAYSTYLES.find(p => p.id === i.playstyle)?.id || 'survival'
    // localOnly: only this PC can connect (-bind_ip 127.0.0.1), for testing
    const s = createServer(ctx(), { name, caves, access, world: { playstyle, settings: {} }, ...(i.localOnly === true ? { localOnly: true } : {}) })
    const maxPlayers = Number.isInteger(i.maxPlayers) ? Math.max(1, Math.min(64, i.maxPlayers as number)) : 6
    createClusterFiles(ctx(), s, { name, maxPlayers, pvp: i.pvp === true, caves, access, password: typeof i.password === 'string' ? i.password.slice(0, 64) : '', description: typeof i.description === 'string' ? i.description : '' })
    if (typeof i.token === 'string' && i.token.trim()) {
      const t = cleanToken(i.token)
      const why = tokenProblem(t)
      if (!why && ctx().secrets) ctx().secrets!.set(tokenKey(s.id), t)
    }
    return { server: serverView(ctx(), s.id) }
  }))
  ipc.handle('servers:update', wrap(async (id: unknown, patch: unknown) => {
    const before = getServer(ctx(), id)
    stopped(before, 'Stop the server first: both worlds read these when they start.')
    const p = (patch && typeof patch === 'object' ? patch : {}) as Record<string, unknown>
    if (p.world && worldExists(ctx(), before)) throw new Error('The world already exists. World settings only count for a new world: use "Make a new world" for them.')
    const s = updateServer(ctx(), id, patch)
    prepareCluster(ctx(), s)
    return { server: serverView(ctx(), s.id) }
  }))
  ipc.handle('servers:delete', wrap(async (id: unknown) => {
    const s = getServer(ctx(), id)
    stopped(s)
    deleteServer(ctx(), s.id)
    ctx().secrets?.remove(tokenKey(s.id))
    ctx().secrets?.remove(clusterKeyKey(s.id))
    return {}
  }))
  ipc.handle('servers:install', wrap(async (validate: unknown) => installServer(ctx(), typeof validate === 'boolean' ? validate : undefined)))
  ipc.handle('servers:start', wrap(async (id: unknown) => controller().start(String(id))))
  ipc.handle('servers:stop', wrap(async (id: unknown) => controller().stop(String(id))))
  ipc.handle('servers:restart', wrap(async (id: unknown) => {
    const st = await controller().stop(String(id))
    if (!st.success) return st
    return controller().start(String(id))
  }))
  ipc.handle('servers:live', wrap(async (id: unknown) => {
    const s = getServer(ctx(), id)
    return { state: await controller().state(s.id), live: liveInfo(s.id), players: isRunning(s.id) ? await controller().players?.(s.id).catch(() => []) ?? [] : [] }
  }))
  ipc.handle('servers:checks', wrap(async (id: unknown) => ({ problems: await checksFor(ctx(), getServer(ctx(), id), isRunning) })))
  ipc.handle('servers:log', wrap(async (id: unknown, shard: unknown, n: unknown) => {
    const s = getServer(ctx(), id)
    return { lines: tailLog(logFileOf(ctx(), s.id, shard === 'caves' ? 'caves' : 'master'), Math.min(2000, Number(n) || 300)) }
  }))
  ipc.handle('servers:commandLine', wrap(async (id: unknown) => {
    const s = getServer(ctx(), id)
    try { return { lines: launchesFor(ctx(), s).map(l => ({ shard: l.shard, exe: l.launch.exe, args: l.launch.args })) } } catch (e) { return { problem: e instanceof Error ? e.message : String(e) } }
  }))
  ipc.handle('servers:openFolder', wrap(async (id: unknown, which: unknown) => {
    const s = getServer(ctx(), id)
    const dir = which === 'install' ? s.installDir : which === 'mods' ? join(s.installDir, 'mods') : clusterPath(ctx(), s)
    mkdirSync(dir, { recursive: true })
    const err = await shell.openPath(dir)
    return err ? { success: false, message: err } : {}
  }))
  ipc.handle('servers:openTokenPage', wrap(async () => { await shell.openExternal(TOKEN_PAGE); return {} }))
  // the server token (a credential: the app's secret store, never shown back whole)
  ipc.handle('token:set', wrap(async (id: unknown, text: unknown) => {
    const s = getServer(ctx(), id)
    if (!ctx().secrets) throw new Error("The app can't keep secrets on this system.")
    const t = cleanToken(typeof text === 'string' ? text.slice(0, 4000) : '')
    const why = tokenProblem(t)
    if (why) throw new Error(why)
    ctx().secrets!.set(tokenKey(s.id), t)
    return { server: serverView(ctx(), s.id), ...(looksLikeKleiToken(t) ? {} : { note: "Saved. It doesn't look like the tokens Klei usually makes (they start with pds-g^KU_); if the server says the token is wrong, copy it again." }) }
  }))
  ipc.handle('token:remove', wrap(async (id: unknown) => {
    const s = getServer(ctx(), id)
    ctx().secrets?.remove(tokenKey(s.id))
    return { server: serverView(ctx(), s.id) }
  }))
  // the console: save, announce, roll back (the surface does it for both worlds)
  ipc.handle('servers:console', wrap(async (id: unknown, kind: unknown, arg: unknown) => {
    const s = getServer(ctx(), id)
    if (!isRunning(s.id)) throw new Error('The server is stopped.')
    let line: string
    if (kind === 'save') line = 'c_save()'
    else if (kind === 'announce') {
      const m = typeof arg === 'string' ? arg.trim().slice(0, 200) : ''
      if (!m) throw new Error('Type a message first.')
      line = `c_announce(${luaQuote(m)})`
    } else if (kind === 'rollback') {
      const n = Number(arg)
      if (!Number.isInteger(n) || n < 1 || n > 10) throw new Error('Pick how many saves to go back (1 to 10).')
      line = `c_rollback(${n})`
    } else throw new Error('Unknown command.')
    const sent = await controller().command?.(s.id, line, 'master')
    if (!sent) throw new Error("The server's console didn't take it. Is it still starting?")
    return {}
  }))
  // a new world: the old one is kept as a snapshot first
  ipc.handle('world:new', wrap(async (id: unknown) => {
    const s = getServer(ctx(), id)
    stopped(s, 'Stop the server first.')
    const snap = worldExists(ctx(), s) ? await takeSnapshot(ctx(), s.id, 'before-new-world', { manual: true, label: 'The world before "Make a new world"' }) : null
    for (const shard of ['master', 'caves'] as ShardId[]) rmSync(join(shardPath(ctx(), s, shard), 'save'), { recursive: true, force: true })
    prepareCluster(ctx(), s)
    return { server: serverView(ctx(), s.id), ...(snap ? { snapshotId: snap.id } : {}) }
  }))

  // mods
  ipc.handle('mods:state', wrap(async (id: unknown) => ({ ...modState(ctx(), getServer(ctx(), id)), running: isRunning(String(id)) })))
  ipc.handle('mods:add', wrap(async (id: unknown, text: unknown) => ({ result: await addMods(ctx(), getServer(ctx(), id).id, text) })))
  ipc.handle('mods:remove', wrap(async (id: unknown, modId: unknown) => { removeMod(ctx(), getServer(ctx(), id), String(modId)); return {} }))
  ipc.handle('mods:toggle', wrap(async (id: unknown, modId: unknown, on: unknown, replace: unknown) => {
    setModEnabled(ctx(), getServer(ctx(), id), String(modId), on === true, replace === true)
    return isRunning(String(id)) ? { note: 'Saved. The server uses it after a restart.' } : {}
  }))
  ipc.handle('mods:options', wrap(async (id: unknown, modId: unknown, values: unknown) => {
    setModOptions(ctx(), getServer(ctx(), id), String(modId), values)
    return isRunning(String(id)) ? { note: 'Saved. The server uses them after a restart.' } : {}
  }))
  ipc.handle('mods:download', wrap(async (id: unknown, force: unknown) => {
    const s = getServer(ctx(), id)
    stopped(s, 'Stop the server first: it has the mods open.')
    return downloadMods(ctx(), s, { force: force === true, onLine: l => ipc.send('mods:line', s.id, l) })
  }))

  // saves
  ipc.handle('saves:list', wrap(async (id: unknown) => {
    const s = getServer(ctx(), id)
    return { snapshots: snapshotList(ctx(), s.id), running: isRunning(s.id), worldExists: worldExists(ctx(), s) }
  }))
  ipc.handle('saves:snapshot', wrap(async (id: unknown, label: unknown) => {
    const m = await takeSnapshot(ctx(), getServer(ctx(), id).id, 'manual', { manual: true, ...(typeof label === 'string' && label.trim() ? { label: label.trim().slice(0, 80) } : {}) })
    return m ? { id: m.id } : { success: false, message: NOTHING_YET }
  }))
  ipc.handle('saves:restore', wrap(async (id: unknown, snap: unknown) => restore(ctx(), getServer(ctx(), id).id, String(snap))))
  ipc.handle('saves:delete', wrap(async (id: unknown, snap: unknown) => { await removeSnapshot(ctx(), getServer(ctx(), id).id, String(snap)); return {} }))
  ipc.handle('saves:snapshotSettings', wrap(async (id: unknown, patch: unknown) => ({ server: serverView(ctx(), updateServer(ctx(), id, { snapshots: patch }).id) })))

  // play
  ipc.handle('play:info', wrap(async () => {
    const fromSteam = await detectFromDescriptor(dstGame, ctx().os).catch(() => null)
    return { installed: !!fromSteam, appId: DST_CLIENT_APP_ID, friends: loadSettings(ctx()).friends, saveFolder: CLIENT_DATA[ctx().os === 'win32' ? 'win32' : 'linux'].join('/') }
  }))
  ipc.handle('play:copyFriendPassword', wrap(async (title: unknown, address: unknown) => {
    if (typeof title !== 'string') throw new Error('Pick a server.')
    const key = friendPasswordKey(title, typeof address === 'string' ? address : undefined)
    if (!ctx().secrets?.get(key)) throw new Error('That code had no password in it.')
    return { key }
  }))
  ipc.handle('play:openWorkshop', wrap(async (modId: unknown) => {
    const id = String(modId ?? '')
    if (!/^\d{4,20}$/.test(id)) throw new Error('That isn\'t a Workshop id.')
    await shell.openExternal(`steam://url/CommunityFilePage/${id}`)
    return {}
  }))
}

// every secret the game keeps: the cluster token and cluster key (secret store, and the
// files they are written to), each server's join password (cluster.ini), the store's values
function dstSecrets(ctx: CoreContext): string[] {
  const fromFiles = listServers(ctx).flatMap(s => {
    const ini = parseIni(readClusterIni(ctx, s)).values
    return [ini['NETWORK.cluster_password'], ini['SHARD.cluster_key'], storedToken(ctx, s).token]
  })
  return secretSet([...fromFiles.map(v => v?.trim()), ...storeValues(ctx.secrets)])
}

export const dstMain: GameMain = {
  id: 'dst',
  detect,
  server: provider,
  configs: dstConfigs,
  saves: dstSaves,
  share: {
    exportBundle: (opts, ctx) => exportBundle(ctx, opts),
    previewImport: async (b) => previewLines(b),
    importBundle: (b, ctx) => importBundle(ctx, b),
  },
  launch: async (o) => ({ via: 'steam', url: `steam://run/${DST_CLIENT_APP_ID}`, args: [], warnings: o.join ? [`Then join from Browse Games, or press ~ and type c_connect("${o.join.address}"${o.join.port ? `, ${o.join.port}` : ''}).`] : [] }),
  registerIpc,
  allowedFolders: (ctx) => {
    const clusters = listServers(ctx).map(s => clusterPath(ctx, s))
    return { config: clusters, open: [serversDir(ctx), defaultInstallDir(ctx), workshopCacheDir(ctx), join(ctx.dataDir, 'snapshots'), ...clusters] }
  },
  firewallEntries: (ctx) => {
    if (ctx.os !== 'win32') return []
    const byExe = new Map<string, Set<number>>()
    for (const s of listServers(ctx)) {
      const exe = serverExe('win32', s.installDir)
      const set = byExe.get(exe) || new Set<number>()
      for (const p of serverPorts(s)) if (p.public && !p.localOnly && p.protocol === 'udp') set.add(p.port)
      byExe.set(exe, set)
    }
    return [...byExe].map(([program, ports]) => ({ program, ports: [...ports].sort((a, b) => a - b) }))
  },
  diagnostics: async (ctx) => {
    const servers = listServers(ctx)
    const lines = [`Servers: ${servers.length}`, `Server install: ${installCheck(ctx, defaultInstallDir(ctx)).ok ? 'yes' : 'no'}`, `Secrets protected by the OS: ${ctx.secrets?.protectedByOs() ? 'yes' : 'no'}`]
    const secrets = dstSecrets(ctx)
    for (const s of servers) {
      const t = storedToken(ctx, s).token
      lines.push(`- ${s.name} (${s.id}): ${s.access === 'home' ? 'home network' : 'internet'}, caves ${s.caves ? 'on' : 'off'}, ports ${s.ports.master}/${s.ports.caves} shard ${s.ports.shard}, token ${s.access === 'internet' ? (t ? 'set' : 'missing') : 'not needed'}, mods ${s.mods.length}, world ${worldExists(ctx, s) ? 'made' : 'not yet'}, running ${isRunning(s.id) ? 'yes' : 'no'}, shards ${shardsOf(s).join('+')}`)
      const l = liveInfo(s.id)
      if (l) lines.push(`  ready surface ${l.ready.master}, caves ${l.ready.caves}, players ${l.players.length}${l.problems.length ? `, problems: ${l.problems.join('; ')}` : ''}`)
    }
    return { lines, secrets }
  },
  secretValues: (ctx) => {
    try { return dstSecrets(ctx) } catch { return [] }
  },
}

