// Terraria's main side (GameMain): vanilla and tModLoader servers run by the core's supervisor
// (console piped, stopped with "exit"), installs from the official release feeds, worlds and
// snapshots, serverconfig.txt, tModLoader Workshop mods on the server and in the player's
// tModLoader, share codes. The Terraria screens talk to it on game:terraria:* (registerIpc).

import { secretSet, storeValues } from '../../../shared/games/secrets'
import { app, shell } from 'electron'
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'fs'
import { join } from 'path'
import type { CoreContext, GameCoreHooks, GameInstall, GameIpcMain, GameMain, ServerState } from '../../../shared/games/types'
import { terrariaGame } from '../module'
import { detectFromDescriptor } from '../../../core/main/steam/detect'
import { steamLibraries } from '../../../core/main/steam/steamcmd'
import { trackWork } from '../../../core/main/mods/modWork'
import { installDirProblem, insidePickedFolder } from '../../../core/main/security/allowedPaths'
import { userAgentFor } from '../../../shared/brand'
import { layoutOf, serverPorts, type StoredServer } from '../shared/storedServer'
import { checkNewWorld, worldFileName, type NewWorldOptions } from '../shared/worldGen'
import { initialServerConfig } from '../shared/configSchema'
import { redactArgs } from '../shared/launch'
import { DEFAULT_PLAYERS, MAX_PLAYERS, TERRARIA_APP_ID, TMODLOADER_APP_ID, STEAM_FOLDER, type Variant } from '../shared/constants'
import { listServers, getServer, createServer, updateServer, deleteServer, loadSettings, newServerId, patchServer } from './store'
import { defaultInstallDir, downloadsDir, serversDir, serversInstallRoot, logFileOf } from './paths'
import { terrariaServer, liveInfo, launchFor, checksFor, trackerOf, waitForSave, platformOf, prepare } from './server'
import { terrariaSaves, setServerHooks, planNewWorld, snapshotList, takeSnapshot, restore, removeSnapshot, serverWorlds, worldSources, worldsIn, importWorld, useWorld, NOTHING_YET } from './saves'
import { terrariaConfigs, clientOffers, copyFromClient } from './configs'
import { clientFolders } from '../shared/clientPaths'
import { tailLog } from './log'
import { terrariaFirewallEntries } from './firewall'
import { cleanLeftovers, freeBytes, installState, installTml, installVanilla, realInstallDeps } from './install'
import { addWorkshopMods, clientModState, listClientBackups, removeMod, restoreClientEnabled, serverModState, setClientEnabled, setModEnabled, updateWorkshopMods, workshopIdsFrom } from './mods'
import { exportBundle, importBundle, preview, friendPasswordKey } from './share'

const running = new Set<string>()
const isRunning = (id: string) => running.has(id)

let coreHooks: GameCoreHooks | null = null
let ctxRef: CoreContext | null = null
let ipcOut: GameIpcMain | null = null

const controllerOrNull = () => coreHooks?.server() || null
const command = async (id: string, line: string) => (await controllerOrNull()?.command?.(id, line)) ?? false

const provider = terrariaServer(isRunning, () => ctxRef)
const providerOnState = provider.onState!
provider.onState = (p, state: ServerState, ctx, detail) => {
  if (state === 'stopped' || state === 'crashed') running.delete(p.id)
  else running.add(p.id)
  providerOnState(p, state, ctx, detail)
  ipcOut?.send('server:state', p.id, state)
}
const providerParse = provider.parseLine!
provider.parseLine = (line, p) => {
  const evs = providerParse(line, p)
  const list = Array.isArray(evs) ? evs : evs ? [evs] : []
  if (list.length) ipcOut?.send('server:event', p.id, list)
  return evs
}

// snapshots of a running server ask it to save first ("save", then its "saved" line)
async function saveNow(id: string): Promise<boolean> {
  const before = trackerOf(id)?.saves ?? 0
  if (!(await command(id, 'save'))) return false
  return waitForSave(id, before, 60_000)
}
setServerHooks(isRunning, saveNow)

// Electron throws when Windows can't say where Documents is (a broken folder redirect): the
// usual place under the home folder then
const paths = () => {
  const home = app.getPath('home')
  let documents: string
  try { documents = app.getPath('documents') } catch { documents = join(home, 'Documents') }
  return { home, documents }
}

function checkedInstallDir(ctx: CoreContext, dir: string, id?: string): string {
  const known = [...(id ? [defaultInstallDir(ctx, id)] : []), ...listServers(ctx).map(s => s.installDir)]
  if (!known.includes(dir) && !insidePickedFolder(dir) && !dir.startsWith(serversInstallRoot(ctx))) throw new Error('Pick the folder with "Choose another folder" first.')
  const why = installDirProblem(dir)
  if (why) throw new Error(why)
  return dir
}

// ── install ──

let installing: string | null = null
async function installServer(ctx: CoreContext, s: StoredServer, force = false) {
  if (installing) return { success: false, message: 'A server is already being installed or updated.' }
  if (isRunning(s.id)) return { success: false, message: 'Stop the server first: its files are in use.' }
  if (ctx.os === 'darwin') return { success: false, message: 'Terraria servers run on Windows and Linux here.' }
  const free = freeBytes(s.installDir)
  if (free !== null && free < 600 * 1024 * 1024) return { success: false, message: 'There is less than 600 MB free on that drive. Make some room first.' }
  installing = s.id
  const say = (l: string) => ipcOut?.send('install:line', s.id, l)
  try {
    cleanLeftovers(ctx.os, s)
    const deps = realInstallDeps(userAgentFor(app.getVersion()))
    // listed as running while it goes, so closing the app asks first
    const os = ctx.os
    const r = await trackWork('install', s.variant === 'tmodloader' ? 'Downloading the tModLoader server' : 'Downloading the Terraria server', () => s.variant === 'tmodloader'
      ? installTml(os, s, deps, say, downloadsDir(ctx), { force })
      : installVanilla(os, s, deps, say, { force }))
    prepare(ctx, getServer(ctx, s.id))
    say(r.upToDate ? `Already up to date (${r.version}).` : `Installed ${r.version}.`)
    return r
  } catch (e) {
    const m = e instanceof Error ? e.message : String(e)
    say(`Failed: ${m}`)
    return { success: false, message: m }
  } finally {
    installing = null
    rmSync(downloadsDir(ctx), { recursive: true, force: true })
  }
}

// ── the game ──

async function tmodloaderDir(): Promise<string | null> {
  for (const lib of await steamLibraries().catch(() => [])) {
    const d = join(lib, 'steamapps', 'common', STEAM_FOLDER.tmodloader)
    if (existsSync(join(d, 'tModLoader.dll'))) return d
  }
  return null
}

async function detect(ctx: CoreContext): Promise<GameInstall | null> {
  const fromSteam = await detectFromDescriptor(terrariaGame, ctx.os).catch(() => null)
  const ours = ctx.os === 'darwin' ? undefined : listServers(ctx).find(s => installState(ctx.os as 'win32' | 'linux', s).installed)
  const serverDir = ours ? layoutOf(platformOf(ctx), ours).programDir : undefined
  if (!fromSteam && !serverDir) return null
  return { dir: fromSteam?.dir || serverDir!, ...(fromSteam?.library ? { library: fromSteam.library } : {}), ...(fromSteam?.buildId ? { buildId: fromSteam.buildId } : {}), ...(serverDir ? { serverDir } : {}), ...(!fromSteam || fromSteam.serverOnly ? { serverOnly: true } : {}) }
}

function serverView(ctx: CoreContext, id: string) {
  const s = getServer(ctx, id)
  const supported = ctx.os !== 'darwin'
  const inst = supported ? installState(ctx.os as 'win32' | 'linux', s) : { installed: false, missing: [], record: null }
  const worlds = supported ? serverWorlds(ctx, s) : []
  const active = worlds.find(w => w.active)
  return {
    id: s.id, name: s.name, variant: s.variant, installDir: s.installDir, createdAt: s.createdAt, port: s.port, players: s.players,
    worldFile: s.worldFile, newWorld: s.newWorld || null, portable: !!s.portable, noIcu: !!s.noIcu, pinnedVersion: s.pinnedVersion || null, extraArgs: s.extraArgs, snapshots: s.snapshots,
    running: isRunning(id), installed: inst.installed, missing: inst.missing, version: inst.record?.version || null, dotnet: inst.record?.dotnet || null,
    installing: installing === id, ports: serverPorts(s), live: liveInfo(id),
    world: active || null, worlds,
  }
}

const ok = <T extends object>(v: T) => ({ success: true, ...v })
const wrap = (fn: (...a: any[]) => unknown) => async (_e: unknown, ...a: any[]) => {
  try { const r = await fn(...a); return r && typeof r === 'object' && 'success' in (r as object) ? r : ok((r ?? {}) as object) } catch (e) {
    return { success: false, message: e instanceof Error ? e.message : String(e) }
  }
}

function newWorldFrom(i: unknown): NewWorldOptions {
  const w = (i && typeof i === 'object' ? i : {}) as Record<string, unknown>
  const o: NewWorldOptions = {
    name: typeof w.name === 'string' ? w.name.trim() : '',
    size: w.size === 'medium' || w.size === 'large' ? w.size : 'small',
    difficulty: w.difficulty === 'expert' || w.difficulty === 'master' || w.difficulty === 'journey' ? w.difficulty : 'classic',
    evil: w.evil === 'corruption' || w.evil === 'crimson' ? w.evil : 'random',
    ...(typeof w.seed === 'string' && w.seed.trim() ? { seed: w.seed.trim() } : {}),
  }
  const c = checkNewWorld(o)
  if (!c.ok) throw new Error(Object.values(c.problems)[0] || 'Check the world settings.')
  return o
}

function readText(p: string): string {
  try { return readFileSync(p, 'utf-8') } catch { return '' }
}

const SAFE_COMMANDS: Record<string, (arg: string) => string | null> = {
  say: a => (a.trim() ? `say ${a.replace(/[\r\n]/g, ' ').slice(0, 200)}` : null),
  kick: a => (/^[^\r\n]{1,40}$/.test(a.trim()) ? `kick ${a.trim()}` : null),
  ban: a => (/^[^\r\n]{1,40}$/.test(a.trim()) ? `ban ${a.trim()}` : null),
  save: () => 'save',
  playing: () => 'playing',
  dawn: () => 'dawn', noon: () => 'noon', dusk: () => 'dusk', midnight: () => 'midnight',
  settle: () => 'settle',
}

function registerIpc(ipc: GameIpcMain, ctx0: CoreContext, core: GameCoreHooks) {
  ipcOut = ipc
  coreHooks = core
  ctxRef = ctx0
  const ctx = () => ctx0
  const controller = () => { const c = coreHooks?.server(); if (!c) throw new Error('Servers are not available.'); return c }

  ipc.handle('servers:list', wrap(async () => ({
    servers: listServers(ctx()).map(s => serverView(ctx(), s.id)),
    defaultInstallRoot: serversInstallRoot(ctx()), installing, os: ctx().os,
  })))
  ipc.handle('servers:create', wrap(async (input: unknown) => {
    const i = (input && typeof input === 'object' ? input : {}) as Record<string, unknown>
    const variant: Variant = i.variant === 'tmodloader' ? 'tmodloader' : 'vanilla'
    const id = newServerId()
    const dir = typeof i.installDir === 'string' && i.installDir.trim() ? checkedInstallDir(ctx(), i.installDir.trim(), id) : defaultInstallDir(ctx(), id)
    if (listServers(ctx()).some(s => s.installDir === dir)) throw new Error('Another server already uses that folder. Each server needs its own.')
    const name = typeof i.name === 'string' && i.name.trim() ? i.name.trim().replace(/"/g, '').slice(0, 80) : variant === 'tmodloader' ? 'Our modded Terraria' : 'Our Terraria'
    const players = Number.isInteger(i.players) && (i.players as number) >= 1 && (i.players as number) <= MAX_PLAYERS ? i.players as number : DEFAULT_PLAYERS
    // the world: a new one (made on the first start) or one from the player's game
    const worldIn = (i.world && typeof i.world === 'object' ? i.world : {}) as Record<string, unknown>
    const fresh = worldIn.mode === 'existing' ? null : newWorldFrom(worldIn)
    let s = createServer(ctx(), { name, variant, installDir: dir, players, worldFile: fresh ? worldFileName(fresh.name) : 'World.wld' }, id)
    const password = typeof i.password === 'string' ? i.password.replace(/[\r\n]/g, '').slice(0, 64) : ''
    const motd = typeof i.motd === 'string' ? i.motd.replace(/[\r\n]/g, ' ').slice(0, 200) : ''
    const l = layoutOf(platformOf(ctx()), s)
    mkdirSync(l.worldsDir, { recursive: true })
    writeFileSync(l.configFile, initialServerConfig({ variant, motd, password }))
    if (fresh) s = planNewWorld(ctx(), s, fresh)
    else {
      const r = await importWorld(ctx(), s, worldSources(ctx(), paths().home, paths().documents), Number(worldIn.source), String(worldIn.file || ''))
      if (!r.success) { deleteServer(ctx(), s.id); rmSync(s.installDir, { recursive: true, force: true }); throw new Error(r.message || "That world couldn't be brought in.") }
    }
    return { server: serverView(ctx(), s.id) }
  }))
  ipc.handle('servers:update', wrap(async (id: unknown, patch: unknown) => {
    const s = updateServer(ctx(), id, patch)
    return { server: serverView(ctx(), s.id), ...(isRunning(s.id) ? { note: 'Saved. The server uses it after a restart.' } : {}) }
  }))
  ipc.handle('servers:delete', wrap(async (id: unknown, alsoFiles: unknown) => {
    const s = getServer(ctx(), id)
    if (isRunning(s.id)) throw new Error('Stop the server first.')
    deleteServer(ctx(), s.id)
    if (alsoFiles === true && s.installDir === defaultInstallDir(ctx(), s.id)) rmSync(s.installDir, { recursive: true, force: true })
    return {}
  }))
  ipc.handle('servers:install', wrap(async (id: unknown, force: unknown) => installServer(ctx(), getServer(ctx(), id), force === true)))
  ipc.handle('servers:start', wrap(async (id: unknown) => controller().start(String(id))))
  ipc.handle('servers:stop', wrap(async (id: unknown) => controller().stop(String(id))))
  ipc.handle('servers:restart', wrap(async (id: unknown) => {
    const st = await controller().stop(String(id))
    const r = await controller().start(String(id))
    return { ...r, ...(st.saved !== undefined ? { saved: st.saved } : {}) }
  }))
  ipc.handle('servers:live', wrap(async (id: unknown) => {
    const s = getServer(ctx(), id)
    return { state: await controller().state(s.id), live: liveInfo(s.id) }
  }))
  ipc.handle('servers:checks', wrap(async (id: unknown) => ({ problems: checksFor(ctx(), getServer(ctx(), id), isRunning) })))
  ipc.handle('servers:log', wrap(async (id: unknown, n: unknown) => ({ lines: tailLog(logFileOf(ctx(), getServer(ctx(), id).id), Math.min(2000, Number(n) || 300)) })))
  ipc.handle('servers:commandLine', wrap(async (id: unknown) => {
    const s = getServer(ctx(), id)
    try { const l = launchFor(ctx(), s); return { exe: l.exe, args: redactArgs(l.args) } } catch (e) { return { problem: e instanceof Error ? e.message : String(e) } }
  }))
  ipc.handle('servers:command', wrap(async (id: unknown, cmd: unknown, arg: unknown) => {
    const s = getServer(ctx(), id)
    if (!isRunning(s.id)) throw new Error('The server is stopped.')
    const make = typeof cmd === 'string' ? SAFE_COMMANDS[cmd] : undefined
    const line = make?.(typeof arg === 'string' ? arg : '')
    if (!line) throw new Error("That isn't something the app can send.")
    if (cmd === 'save') return { saved: await saveNow(s.id) }
    if (!(await command(s.id, line))) throw new Error("The server's console isn't connected.")
    return {}
  }))
  ipc.handle('servers:openFolder', wrap(async (id: unknown, which: unknown) => {
    const s = getServer(ctx(), id)
    const l = layoutOf(platformOf(ctx()), s)
    const dir = which === 'worlds' ? l.worldsDir : which === 'mods' ? l.modsDir : which === 'modconfigs' ? l.modConfigsDir : s.installDir
    mkdirSync(dir, { recursive: true })
    const err = await shell.openPath(dir)
    return err ? { success: false, message: err } : {}
  }))

  // worlds
  ipc.handle('worlds:sources', wrap(async (id: unknown) => {
    const variant = typeof id === 'string' && id ? getServer(ctx(), id).variant : undefined
    const sources = worldSources(ctx(), paths().home, paths().documents)
    return { sources: sources.map((src, index) => ({ index, from: src.from, label: src.label, serverId: src.serverId || null, worlds: worldsIn(src.dir, variant) })) }
  }))
  ipc.handle('worlds:import', wrap(async (id: unknown, source: unknown, file: unknown) => {
    const s = getServer(ctx(), id)
    return importWorld(ctx(), s, worldSources(ctx(), paths().home, paths().documents), Number(source), String(file || ''))
  }))
  ipc.handle('worlds:use', wrap(async (id: unknown, file: unknown) => { useWorld(ctx(), getServer(ctx(), id), String(file || '')); return {} }))
  ipc.handle('worlds:new', wrap(async (id: unknown, w: unknown) => {
    const s = getServer(ctx(), id)
    if (isRunning(s.id)) throw new Error('Stop the server first.')
    planNewWorld(ctx(), s, newWorldFrom(w))
    return { server: serverView(ctx(), s.id) }
  }))

  // saves
  ipc.handle('saves:list', wrap(async (id: unknown) => {
    const s = getServer(ctx(), id)
    return { snapshots: snapshotList(ctx(), s.id), running: isRunning(s.id), worlds: serverWorlds(ctx(), s) }
  }))
  ipc.handle('saves:snapshot', wrap(async (id: unknown, label: unknown) => {
    const m = await takeSnapshot(ctx(), getServer(ctx(), id).id, 'manual', { manual: true, ...(typeof label === 'string' && label.trim() ? { label: label.trim().slice(0, 80) } : {}) })
    return m ? { id: m.id } : { success: false, message: NOTHING_YET }
  }))
  ipc.handle('saves:restore', wrap(async (id: unknown, snap: unknown) => restore(ctx(), getServer(ctx(), id).id, String(snap))))
  ipc.handle('saves:delete', wrap(async (id: unknown, snap: unknown) => { await removeSnapshot(ctx(), getServer(ctx(), id).id, String(snap)); return {} }))

  // mods
  const stopped = (id: unknown) => { const s = getServer(ctx(), id); if (isRunning(s.id)) throw new Error('Stop the server first: it reads its mods when it starts.'); return s }
  ipc.handle('mods:state', wrap(async (id: unknown) => ({ ...serverModState(ctx(), getServer(ctx(), id)), running: isRunning(String(id)) })))
  ipc.handle('mods:add', wrap(async (id: unknown, text: unknown) => {
    const s = stopped(id)
    return addWorkshopMods(ctx(), s, workshopIdsFrom(String(text ?? '')), l => ipcOut?.send('install:line', s.id, l))
  }))
  ipc.handle('mods:update', wrap(async (id: unknown) => {
    const s = stopped(id)
    return updateWorkshopMods(ctx(), s, l => ipcOut?.send('install:line', s.id, l))
  }))
  ipc.handle('mods:toggle', wrap(async (id: unknown, name: unknown, on: unknown) => { setModEnabled(ctx(), stopped(id), String(name), on === true); return {} }))
  ipc.handle('mods:remove', wrap(async (id: unknown, key: unknown) => {
    const k = (key && typeof key === 'object' ? key : {}) as Record<string, unknown>
    removeMod(ctx(), stopped(id), { ...(typeof k.workshopId === 'string' ? { workshopId: k.workshopId } : {}), ...(typeof k.name === 'string' ? { name: k.name } : {}) })
    return {}
  }))
  ipc.handle('mods:client', wrap(async () => ({ client: await clientModState(ctx(), paths().home, paths().documents) })))
  ipc.handle('mods:matchClient', wrap(async (id: unknown) => {
    const s = getServer(ctx(), id)
    const client = await clientModState(ctx(), paths().home, paths().documents)
    if (!client.found) throw new Error("tModLoader isn't set up on this PC yet: get it on Steam (free) and start it once.")
    const names = serverModState(ctx(), s).mods.filter(m => m.enabled).map(m => m.name)
    const r = setClientEnabled(ctx(), client.enabledFile, names)
    return { count: names.length, ...(r.backup ? { backup: r.backup } : {}) }
  }))
  // mod settings from the player's own game (Configs > Mod settings)
  const clientModConfigs = () => clientFolders(ctx().os, paths().home, { documents: paths().documents, ...(process.env.XDG_DATA_HOME ? { xdgDataHome: process.env.XDG_DATA_HOME } : {}) }).tmlModConfigs
  ipc.handle('modconfigs:fromClient', wrap(async (id: unknown) => {
    const dir = clientModConfigs()
    return { found: existsSync(dir), offers: clientOffers(ctx(), getServer(ctx(), id), dir) }
  }))
  ipc.handle('modconfigs:copyFromClient', wrap(async (id: unknown, names: unknown) => copyFromClient(ctx(), getServer(ctx(), id), clientModConfigs(), names)))
  ipc.handle('mods:clientRestore', wrap(async (backup: unknown) => {
    const client = await clientModState(ctx(), paths().home, paths().documents)
    const b = typeof backup === 'string' && backup ? backup : listClientBackups(ctx())[0]
    if (!b) throw new Error('There is no saved list to put back.')
    restoreClientEnabled(ctx(), client.enabledFile, b)
    return {}
  }))

  // play
  ipc.handle('play:info', wrap(async () => {
    const fromSteam = await detectFromDescriptor(terrariaGame, ctx().os).catch(() => null)
    return { terraria: !!fromSteam, tmodloader: !!(await tmodloaderDir()), appIds: { terraria: TERRARIA_APP_ID, tmodloader: TMODLOADER_APP_ID }, friends: loadSettings(ctx()).friends }
  }))
  ipc.handle('play:launch', wrap(async (which: unknown) => {
    const appId = which === 'tmodloader' ? TMODLOADER_APP_ID : TERRARIA_APP_ID
    await shell.openExternal(`steam://run/${appId}`)
    return {}
  }))
  ipc.handle('play:copyFriendPassword', wrap(async (address: unknown, port: unknown) => {
    if (typeof address !== 'string') throw new Error('Pick a server.')
    const key = friendPasswordKey(address, Number.isInteger(port) ? port as number : undefined)
    if (!ctx().secrets?.get(key)) throw new Error('That code had no password in it.')
    return { key }
  }))
}

async function setNoIcuAll(ctx: CoreContext, on: boolean) {
  if (ctx.os !== 'linux') return { success: false, message: 'This fix is for Linux only.' }
  const modded = listServers(ctx).filter(s => s.variant === 'tmodloader')
  if (!modded.length) return { success: false, message: 'Make a modded (tModLoader) server first.' }
  for (const s of modded) patchServer(ctx, s.id, { noIcu: on ? true : undefined })
  return { success: true, message: on ? 'Modded servers start without ICU from their next start.' : 'Modded servers start the normal way (with ICU) from their next start.' }
}

async function setPortableAll(ctx: CoreContext, on: boolean) {
  if (ctx.os !== 'win32') return { success: false, message: 'This fix is for Windows only.' }
  const vanilla = listServers(ctx).filter(s => s.variant === 'vanilla')
  if (!vanilla.length) return { success: false, message: 'Make a vanilla server first.' }
  let changed = 0
  for (const s of vanilla) {
    if (on && !existsSync(join(layoutOf('win32', s).programDir, 'portable', 'TerrariaServer.exe'))) continue
    patchServer(ctx, s.id, { portable: on ? true : undefined })
    changed++
  }
  if (on && !changed) return { success: false, message: 'Install the server first (the portable build comes in the same download).' }
  return { success: true, message: on ? 'Vanilla servers use the portable build from their next start.' : 'Vanilla servers use the normal Windows server from their next start.' }
}

// every password the game keeps: each server's join password (serverconfig.txt) and the
// secret store (friends' passwords from share codes)
function terrariaSecrets(ctx: CoreContext): string[] {
  const os = ctx.os
  const fromFiles = os === 'darwin' ? [] : listServers(ctx).map(s => readText(layoutOf(os, s).configFile).match(/^password=(.+)$/m)?.[1]?.trim())
  return secretSet([...fromFiles, ...storeValues(ctx.secrets)])
}

export const terrariaMain: GameMain = {
  id: 'terraria',
  detect,
  server: provider,
  configs: terrariaConfigs,
  saves: terrariaSaves,
  share: {
    exportBundle: (opts, ctx) => exportBundle(ctx, opts),
    previewImport: async (b, ctx) => preview(ctx, b, paths()),
    importBundle: (b, ctx) => importBundle(ctx, b, paths()),
  },
  launch: async (opts) => {
    const friends = ctxRef ? loadSettings(ctxRef).friends : []
    const f = opts.join ? friends.find(x => x.address === opts.join!.address) : undefined
    const appId = f?.variant === 'tmodloader' ? TMODLOADER_APP_ID : TERRARIA_APP_ID
    return { via: 'steam', url: `steam://run/${appId}`, args: [], warnings: opts.join ? ['Terraria has no join-on-start option: in the game, Multiplayer, Join via IP.'] : [] }
  },
  registerIpc,
  compatFixes: {
    apply: async (fixId, ctx) => (fixId === 'portable-server' ? setPortableAll(ctx, true) : fixId === 'no-icu' ? setNoIcuAll(ctx, true) : { success: false, message: 'Unknown fix.' }),
    undo: async (fixId, ctx) => (fixId === 'portable-server' ? setPortableAll(ctx, false) : fixId === 'no-icu' ? setNoIcuAll(ctx, false) : { success: false, message: 'Unknown fix.' }),
  },
  allowedFolders: (ctx) => {
    const installs = [...new Set(listServers(ctx).map(s => s.installDir).filter(Boolean))]
    return { config: installs, open: [serversDir(ctx), ...installs, join(ctx.dataDir, 'snapshots')] }
  },
  // each installed server's program with its TCP port (the core's rule opens TCP too now)
  firewallEntries: (ctx) => terrariaFirewallEntries(ctx, listServers(ctx), s => launchFor(ctx, s).exe, s => installState(ctx.os as 'win32' | 'linux', s).installed),
  diagnostics: async (ctx) => {
    const servers = listServers(ctx)
    const lines = [`Servers: ${servers.length}`]
    if (ctx.os === 'darwin') return { lines, secrets: [] }
    const secrets = terrariaSecrets(ctx)
    for (const s of servers) {
      const inst = installState(ctx.os, s)
      lines.push(`- ${s.name} (${s.id}): ${s.variant}, port ${s.port}, players ${s.players}, installed ${inst.installed ? `yes (${inst.record?.version || '?'}${inst.record?.dotnet ? `, .NET ${inst.record.dotnet}` : ''})` : `no${inst.missing.length ? ` (missing ${inst.missing.join(', ')})` : ''}`}, running ${isRunning(s.id) ? 'yes' : 'no'}, world ${s.worldFile}${s.newWorld ? ' (to be made)' : ''}${s.portable ? ', portable build' : ''}${s.noIcu ? ', without ICU (our fix)' : ''}`)
      const live = liveInfo(s.id)
      if (live) lines.push(`  ready ${live.ready}, version ${live.version || '?'}, players ${live.players.length}${live.problems.length ? `, problems: ${live.problems.join('; ')}` : ''}`)
    }
    try { lines.push(`Data folder entries: ${readdirSync(ctx.dataDir).length}`) } catch { /* none */ }
    return { lines, secrets }
  },
  secretValues: (ctx) => {
    try { return terrariaSecrets(ctx) } catch { return [] }
  },
}
