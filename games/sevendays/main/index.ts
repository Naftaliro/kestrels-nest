// 7 Days to Die's main side (GameMain): dedicated servers run by the core's supervisor and
// stopped through the server's admin console (telnet on this PC), the server program from the
// core's SteamCMD template (one install per Steam branch, shared by the servers on it), each
// server's own data folder (settings, worlds, mods), snapshots, modlets for the server and for
// the player's own game, and share codes. The screens talk to it on game:sevendays:*.

import { secretSet, storeValues } from '../../../shared/games/secrets'
import { BrowserWindow, dialog, shell } from 'electron'
import { existsSync, mkdirSync, rmSync, statSync } from 'fs'
import { join } from 'path'
import { randomBytes } from 'crypto'
import type { CoreContext, GameCoreHooks, GameInstall, GameIpcMain, GameMain, ServerState } from '../../../shared/games/types'
import { entryFromPorts } from '../../../shared/net/ports'
import { sevenDaysGame } from '../module'
import { detectFromDescriptor } from '../../../core/main/steam/detect'
import { installSteamServer, realSteamServerDeps, serverInstallState } from '../../../core/main/steam/steamServer'
import { SEVENDAYS_SERVER_TEMPLATE } from '../shared/serverTemplate'
import { BUILTIN_WORLDS, MAX_PLAYERS, MODS_DIR, PUBLIC_BRANCH, SERVER_BINARY, SEVENDAYS_CLIENT_APP_ID } from '../shared/constants'
import { cleanName, isBranchName, serverPorts, telnetKeyOf, type StoredServer } from '../shared/storedServer'
import { DEFAULT_SANDBOX_CODE, describeOptions, presetForCode, sandboxCodeProblem } from '../shared/sandbox'
import { COMMANDS, playerArg } from '../shared/telnet'
import { eacLine } from '../shared/mods'
import { listServers, getServer, createServer, updateServer, deleteServer, loadSettings, newServerId } from './store'
import { defaultDataDir, defaultInstallDir, logFileOf, serversDir, serversInstallRoot, undoDir } from './paths'
import { sevenDaysServer, liveInfo, launchFor, installedAt, checksFor, platformOf, telnetFor, installing, gracefulStop } from './server'
import { sevenDaysSaves, setServerHooks, snapshotList, takeSnapshot, restore, removeSnapshot, worldView, savesOf, NOTHING_YET } from './saves'
import { sevenDaysConfigs } from './configs'
import { configPathOf, ensureConfig, readConfigValues, setConfigValues } from './serverConfig'
import { tailLog } from './log'
import { builtInMods, clientUserDir, inspectFolder, inspectZip, installMods, listModsIn, removeMod, serverMods, setModEnabled, undoModChange } from './mods'
import { exportBundle, importBundle, previewLines, friendPasswordKey } from './share'
import { checkedDir } from './installDir'
import { run, saveWorld } from './telnet'
import { parseSandboxOptions } from '../shared/sandbox'
import { sevenDaysVisibilityValue } from '../shared/listing'
import { asVisibility } from '../../../shared/games/listing'

// servers running now (the supervisor's states, as the provider's hook sees them)
const running = new Set<string>()
const isRunning = (id: string) => running.has(id)

let coreHooks: GameCoreHooks | null = null
let ctxRef: CoreContext | null = null
const provider = sevenDaysServer(isRunning)
const providerOnState = provider.onState!
provider.onState = (p, state: ServerState, ctx, detail) => {
  if (state === 'stopped' || state === 'crashed') running.delete(p.id)
  else running.add(p.id)
  providerOnState(p, state, ctx, detail)
}
// snapshots of a running server ask it to save first
setServerHooks(isRunning, async (id) => {
  if (!ctxRef) return false
  try { return await saveWorld(telnetFor(ctxRef, getServer(ctxRef, id))) } catch { return false }
})

let ipcOut: GameIpcMain | null = null

// ── server install (the core's SteamCMD template, one folder per branch) ──

async function installServer(ctx: CoreContext, s: StoredServer, validate?: boolean): Promise<{ success: boolean; message?: string; buildId?: string; updated?: boolean }> {
  if (installing.size) return { success: false, message: 'The server program is already being installed or updated.' }
  const users = listServers(ctx).filter(o => o.installDir === s.installDir && isRunning(o.id))
  if (users.length) return { success: false, message: `Stop ${users.map(u => `"${u.name}"`).join(' and ')} first: ${users.length === 1 ? 'it uses' : 'they use'} the server program.` }
  if (ctx.os === 'darwin') return { success: false, message: 'The 7 Days to Die server runs on Windows and Linux.' }
  installing.add(s.installDir)
  try {
    const r = await installSteamServer(SEVENDAYS_SERVER_TEMPLATE, platformOf(ctx), s.installDir, realSteamServerDeps(ctx.steamcmdDir), {
      ...(validate !== undefined ? { validate } : {}),
      ...(s.branch !== PUBLIC_BRANCH ? { branchArgs: ['-beta', s.branch] } : {}),
      onLine: l => ipcOut?.send('install:line', s.id, l),
    })
    // the first config is made from the one the program ships, comments and all
    if (r.success) for (const o of listServers(ctx).filter(o => o.installDir === s.installDir)) ensureConfig(ctx, o)
    return { success: r.success, ...(r.message ? { message: r.message } : {}), ...(r.buildId ? { buildId: r.buildId } : {}), updated: !!r.previousBuildId && r.previousBuildId !== r.buildId }
  } finally {
    installing.delete(s.installDir)
  }
}

// ── the game ──

async function detect(ctx: CoreContext): Promise<GameInstall | null> {
  const fromSteam = await detectFromDescriptor(sevenDaysGame, ctx.os).catch(() => null)
  const ours = listServers(ctx).map(s => s.installDir).find(d => installedAt(ctx, d))
  const serverDir = ours || fromSteam?.serverDir
  if (!fromSteam && !serverDir) return null
  return { dir: fromSteam?.dir || serverDir!, ...(fromSteam?.library ? { library: fromSteam.library } : {}), ...(fromSteam?.buildId ? { buildId: fromSteam.buildId } : {}), ...(serverDir ? { serverDir } : {}), ...(!fromSteam || fromSteam.serverOnly ? { serverOnly: true } : {}), ...(fromSteam?.proton ? { proton: fromSteam.proton } : {}) }
}

function serverView(ctx: CoreContext, id: string) {
  const s = getServer(ctx, id)
  const inst = ctx.os === 'darwin' ? { ok: false, missing: [] as string[] } : serverInstallState(SEVENDAYS_SERVER_TEMPLATE, platformOf(ctx), s.installDir, realSteamServerDeps(ctx.steamcmdDir))
  const v = readConfigValues(s)
  const code = v.SandboxCode ?? ''
  const preset = presetForCode(code)
  const mods = serverMods(s)
  const eacOn = !/^false$/i.test(v.EACEnabled ?? 'true')
  const seen = s.sandboxSeen && s.sandboxSeen.code === code ? s.sandboxSeen : undefined
  return {
    id: s.id, name: s.name, installDir: s.installDir, dataDir: s.dataDir, createdAt: s.createdAt, branch: s.branch,
    port: s.port, telnetPort: s.telnetPort, webPort: s.webPort, remoteAdmin: s.remoteAdmin, webDashboard: s.webDashboard,
    shutdownWaitS: s.shutdownWaitS, snapshots: s.snapshots,
    running: isRunning(id), installed: inst.ok, buildId: inst.buildId || null, installing: installing.has(s.installDir),
    sharedWith: listServers(ctx).filter(o => o.id !== s.id && o.installDir === s.installDir).map(o => o.name),
    ports: serverPorts(s), live: liveInfo(id),
    settings: {
      world: v.GameWorld || 'Navezgane', game: v.GameName || 'MyGame', maxPlayers: Number(v.ServerMaxPlayerCount) || 8,
      hasPassword: !!v.ServerPassword, visibility: v.ServerVisibility ?? '2', eacOn, crossplay: /^true$/i.test(v.ServerAllowCrossplay ?? 'false'),
      sandboxCode: code, preset: preset?.id ?? (code ? 'custom' : null),
      rules: seen ? describeOptions(seen.options.map(o => ({ ...o }))) : [],
    },
    world: inst.ok ? worldView(s) : null,
    mods: { total: mods.filter(m => m.enabled).length, playersNeed: mods.filter(m => m.enabled && m.verdict.playersNeedIt).length, eac: eacLine({ eacOn, dllMods: mods.filter(m => m.enabled && m.verdict.needsEacOff).map(m => m.info?.displayName || m.folder) }) },
    configExists: existsSync(configPathOf(s)),
  }
}

const ok = <T extends object>(v: T) => ({ success: true, ...v })
const wrap = (fn: (...a: any[]) => unknown) => async (_e: unknown, ...a: any[]) => {
  try { const r = await fn(...a); return r && typeof r === 'object' && 'success' in (r as object) ? r : ok((r ?? {}) as object) } catch (e) {
    return { success: false, message: e instanceof Error ? e.message : String(e) }
  }
}

const str = (v: unknown, max: number) => (typeof v === 'string' ? v.trim().slice(0, max) : '')

/** What "New server" and the Server tab may set in serverconfig.xml, checked. */
function gameValues(i: Record<string, unknown>): Record<string, string> {
  const out: Record<string, string> = {}
  const name = str(i.serverName ?? i.name, 80)
  if (name) out.ServerName = cleanName(name)
  if (typeof i.world === 'string') {
    if (![...BUILTIN_WORLDS, 'RWG'].includes(i.world as never)) throw new Error('Pick a world from the list.')
    out.GameWorld = i.world
  }
  if (typeof i.seed === 'string' && i.seed.trim()) {
    if (!/^[A-Za-z0-9 _-]{1,40}$/.test(i.seed.trim())) throw new Error('A seed is letters, digits, spaces, _ and - only.')
    out.WorldGenSeed = i.seed.trim()
  }
  if (typeof i.worldSize === 'string' && ['6144', '8192', '10240'].includes(i.worldSize)) out.WorldGenSize = i.worldSize
  if (typeof i.saveName === 'string' && i.saveName.trim()) {
    if (!/^[A-Za-z0-9_\-. ]{1,64}$/.test(i.saveName.trim())) throw new Error('A save name is letters, digits, spaces and _ - . only.')
    out.GameName = i.saveName.trim()
  }
  if (typeof i.sandboxCode === 'string') {
    const code = i.sandboxCode.trim()
    const why = sandboxCodeProblem(code)
    if (why) throw new Error(why)
    out.SandboxCode = code.toUpperCase()
  }
  if (typeof i.password === 'string') {
    const p = i.password.trim()
    if (/[\s<>"&]/.test(p) || p.length > 64) throw new Error('The join password: no spaces, quotes, < > or &, at most 64 characters.')
    out.ServerPassword = p
  }
  if (i.maxPlayers !== undefined) {
    const n = Number(i.maxPlayers)
    if (!Number.isInteger(n) || n < 1 || n > MAX_PLAYERS) throw new Error(`Max players is 1 to ${MAX_PLAYERS}.`)
    out.ServerMaxPlayerCount = String(n)
  }
  // "Who can find this server?" as the window asks it, or the game's own value
  if (i.visibility === 'friends' || i.visibility === 'everyone') out.ServerVisibility = sevenDaysVisibilityValue(i.visibility)
  else if (typeof i.visibility === 'string' && ['0', '1', '2'].includes(i.visibility)) out.ServerVisibility = i.visibility
  if (typeof i.eac === 'boolean') out.EACEnabled = i.eac ? 'true' : 'false'
  return out
}

// zips and folders picked in a dialog: the window gets a token, never sends a path
const picked = new Map<string, { kind: 'zip' | 'folder'; path: string }>()
function appWindow() { return BrowserWindow.getFocusedWindow() ?? BrowserWindow.getAllWindows()[0] }

function modsRoot(ctx: CoreContext, target: unknown): { root: string; serverId?: string } {
  if (target === 'client') {
    const dir = clientUserDir(ctx)
    if (!dir) throw new Error("The app can't tell where your game keeps its mods on this PC.")
    return { root: dir }
  }
  const s = getServer(ctx, target)
  if (!s.dataDir) throw new Error('This server has no data folder.')
  return { root: s.dataDir, serverId: s.id }
}

function stoppedFor(id: string | undefined) {
  if (id && isRunning(id)) throw new Error('Stop the server first: it reads its mods when it starts.')
}

function registerIpc(ipc: GameIpcMain, ctx0: CoreContext, core: GameCoreHooks) {
  ipcOut = ipc
  coreHooks = core
  ctxRef = ctx0
  const ctx = () => ctx0
  const controller = () => { const c = coreHooks?.server(); if (!c) throw new Error('Servers are not available.'); return c }
  const adminTarget = (id: unknown) => {
    const s = getServer(ctx(), id)
    if (!isRunning(s.id)) throw new Error('The server is stopped.')
    return telnetFor(ctx(), s)
  }

  // servers
  ipc.handle('servers:list', wrap(async () => ({
    servers: listServers(ctx()).map(s => serverView(ctx(), s.id)),
    defaultInstallRoot: serversInstallRoot(ctx()), installing: [...installing], os: ctx().os,
    secretsProtected: ctx().secrets?.protectedByOs() ?? false,
  })))
  ipc.handle('servers:create', wrap(async (input: unknown) => {
    const i = (input && typeof input === 'object' ? input : {}) as Record<string, unknown>
    // a new server is never listed unless "Everyone" was picked (the shipped file says 2, public)
    const visibility = typeof i.visibility === 'string' && ['0', '1', '2'].includes(i.visibility) ? i.visibility : asVisibility(i.visibility)
    const values = gameValues({ ...i, visibility, ...(i.sandboxCode === undefined ? { sandboxCode: DEFAULT_SANDBOX_CODE } : {}) })
    const id = newServerId()
    const branch = isBranchName(i.branch) ? i.branch : PUBLIC_BRANCH
    const installDir = typeof i.installDir === 'string' && i.installDir.trim() ? checkedDir(ctx(), i.installDir.trim()) : defaultInstallDir(ctx(), branch)
    const dataDir = typeof i.dataDir === 'string' && i.dataDir.trim() ? checkedDir(ctx(), i.dataDir.trim()) : defaultDataDir(ctx(), id)
    if (listServers(ctx()).some(s => s.dataDir === dataDir)) throw new Error('Another server already keeps its worlds there. Each server needs its own folder.')
    if (listServers(ctx()).some(s => s.installDir === installDir && s.branch !== branch)) throw new Error('A server on another game version uses that program folder. Pick another one.')
    const s = createServer(ctx(), { name: values.ServerName || 'My 7 Days server', installDir, dataDir, branch }, id)
    ensureConfig(ctx(), s, values)
    return { server: serverView(ctx(), s.id) }
  }))
  ipc.handle('servers:update', wrap(async (id: unknown, patch: unknown) => {
    const before = getServer(ctx(), id)
    const s = updateServer(ctx(), id, patch)
    if (!s.remoteAdmin && before.remoteAdmin) ctx().secrets?.remove(telnetKeyOf(s.id))
    if (!isRunning(s.id)) ensureConfig(ctx(), s)
    if (s.name !== before.name) setConfigValues(ctx(), s, { ServerName: s.name })
    return { server: serverView(ctx(), s.id), ...(isRunning(s.id) ? { note: 'Saved. The server uses it after a restart.' } : {}) }
  }))
  ipc.handle('servers:setGame', wrap(async (id: unknown, input: unknown) => {
    const s = getServer(ctx(), id)
    const values = gameValues((input && typeof input === 'object' ? input : {}) as Record<string, unknown>)
    setConfigValues(ctx(), s, values)
    if (values.ServerName && values.ServerName !== s.name) updateServer(ctx(), s.id, { name: values.ServerName })
    return { server: serverView(ctx(), s.id), ...(isRunning(s.id) ? { note: 'Saved. It takes effect when the server starts again.' } : {}) }
  }))
  ipc.handle('servers:delete', wrap(async (id: unknown, alsoFiles: unknown) => {
    const s = getServer(ctx(), id)
    if (isRunning(s.id)) throw new Error('Stop the server first.')
    deleteServer(ctx(), s.id)
    ctx().secrets?.remove(telnetKeyOf(s.id))
    // the server's worlds only when asked, and only our default folder; the shared program stays
    if (alsoFiles === true && s.dataDir === defaultDataDir(ctx(), s.id)) rmSync(s.dataDir, { recursive: true, force: true })
    return {}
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
  ipc.handle('servers:checks', wrap(async (id: unknown) => ({ problems: checksFor(ctx(), getServer(ctx(), id), isRunning) })))
  ipc.handle('servers:log', wrap(async (id: unknown, n: unknown) => ({ lines: tailLog(logFileOf(ctx(), getServer(ctx(), id).id), Math.min(2000, Number(n) || 300)) })))
  ipc.handle('servers:commandLine', wrap(async (id: unknown) => {
    const s = getServer(ctx(), id)
    try { const l = launchFor(ctx(), s); return { exe: l.exe, args: l.args } } catch (e) { return { problem: e instanceof Error ? e.message : String(e) } }
  }))
  ipc.handle('servers:openFolder', wrap(async (id: unknown, which: unknown) => {
    const s = getServer(ctx(), id)
    const w = worldView(s)
    const dir = which === 'program' ? s.installDir
      : which === 'world' && w ? join(s.dataDir, 'Saves', w.world, w.game)
        : which === 'mods' ? join(s.dataDir, MODS_DIR)
          : which === 'logs' ? join(serversDir(ctx()), s.id, 'logs')
            : s.dataDir
    mkdirSync(dir, { recursive: true })
    const err = await shell.openPath(dir)
    return err ? { success: false, message: err } : {}
  }))

  // admin (the server's console, on this PC)
  ipc.handle('admin:say', wrap(async (id: unknown, message: unknown) => {
    const m = str(message, 200)
    if (!m) throw new Error('Type a message.')
    await run(adminTarget(id), COMMANDS.say(m))
    return {}
  }))
  ipc.handle('admin:kick', wrap(async (id: unknown, player: unknown) => {
    const p = playerArg(String(player ?? ''))
    if (!p) throw new Error("That isn't a player.")
    await run(adminTarget(id), COMMANDS.kick(p, 'Kicked by the host.'))
    return {}
  }))
  ipc.handle('admin:ban', wrap(async (id: unknown, player: unknown) => {
    const p = playerArg(String(player ?? ''))
    if (!p) throw new Error("That isn't a player.")
    await run(adminTarget(id), COMMANDS.ban(p, 'Banned by the host.'))
    return {}
  }))
  ipc.handle('admin:save', wrap(async (id: unknown) => ({ saved: await saveWorld(adminTarget(id)) })))
  ipc.handle('sandbox:read', wrap(async (id: unknown) => {
    const lines = await run(adminTarget(id), 'getsandboxoptions')
    const r = parseSandboxOptions(lines)
    return { code: r.code ?? null, rules: describeOptions(r.options) }
  }))

  // saves
  ipc.handle('saves:list', wrap(async (id: unknown) => {
    const s = getServer(ctx(), id)
    return { snapshots: snapshotList(ctx(), s.id), running: isRunning(s.id), installed: installedAt(ctx(), s.installDir), world: worldView(s), saves: savesOf(s) }
  }))
  ipc.handle('saves:snapshot', wrap(async (id: unknown, label: unknown) => {
    const m = await takeSnapshot(ctx(), getServer(ctx(), id).id, 'manual', { manual: true, ...(str(label, 80) ? { label: str(label, 80) } : {}) })
    return m ? { id: m.id } : { success: false, message: NOTHING_YET }
  }))
  ipc.handle('saves:restore', wrap(async (id: unknown, snap: unknown) => restore(ctx(), getServer(ctx(), id).id, String(snap))))
  ipc.handle('saves:delete', wrap(async (id: unknown, snap: unknown) => { await removeSnapshot(ctx(), getServer(ctx(), id).id, String(snap)); return {} }))

  // mods: target is a server id, or 'client' for the player's own game
  ipc.handle('mods:list', wrap(async (target: unknown) => {
    if (target === 'client') {
      const dir = clientUserDir(ctx())
      return { root: dir, mods: dir ? listModsIn(dir) : [], builtIn: [] }
    }
    const s = getServer(ctx(), target)
    const v = readConfigValues(s)
    return { root: s.dataDir, mods: serverMods(s), builtIn: builtInMods(s.installDir).map(m => m.info?.displayName || m.folder), running: isRunning(s.id), eacOn: !/^false$/i.test(v.EACEnabled ?? 'true') }
  }))
  ipc.handle('mods:pick', wrap(async (kind: unknown) => {
    const isZip = kind !== 'folder'
    const r = await dialog.showOpenDialog(appWindow(), isZip
      ? { title: 'Pick a mod (.zip)', filters: [{ name: 'Mod zip', extensions: ['zip'] }], properties: ['openFile'] }
      : { title: 'Pick a mod folder (the one with ModInfo.xml, or one with several mods in it)', properties: ['openDirectory'] })
    const path = r.canceled ? null : r.filePaths[0]
    if (!path) return { cancelled: true }
    if (isZip && statSync(path).size > 4 * 1024 ** 3) throw new Error('That zip is too big (over 4 GB).')
    const token = randomBytes(12).toString('hex')
    picked.set(token, { kind: isZip ? 'zip' : 'folder', path })
    const look = isZip ? inspectZip(path) : inspectFolder(path)
    return {
      token, name: path.split(/[\\/]/).pop(),
      found: look.found.map(f => ({ name: f.info.displayName, id: f.info.name, version: f.info.version, author: f.info.author, verdict: f.verdict, files: f.files.length })),
      skipped: look.skipped,
    }
  }))
  ipc.handle('mods:install', wrap(async (target: unknown, token: unknown) => {
    const p = typeof token === 'string' ? picked.get(token) : undefined
    if (!p) throw new Error('Pick the mod again.')
    const { root, serverId } = modsRoot(ctx(), target)
    stoppedFor(serverId)
    const r = await installMods(root, p.kind === 'zip' ? { zip: p.path } : { folder: p.path }, undoDir(ctx()), `Install ${p.path.split(/[\\/]/).pop()}`)
    picked.delete(token as string)
    if (!r.installed.length) throw new Error(r.skipped.length ? `No mod the game can load in there: ${r.skipped[0]}` : "There's no mod in there (no ModInfo.xml).")
    return { result: r }
  }))
  ipc.handle('mods:toggle', wrap(async (target: unknown, folder: unknown, on: unknown) => {
    const { root, serverId } = modsRoot(ctx(), target)
    stoppedFor(serverId)
    await setModEnabled(root, folder, on === true, undoDir(ctx()))
    return {}
  }))
  ipc.handle('mods:remove', wrap(async (target: unknown, folder: unknown) => {
    const { root, serverId } = modsRoot(ctx(), target)
    stoppedFor(serverId)
    return { undoId: await removeMod(root, folder, undoDir(ctx())) }
  }))
  ipc.handle('mods:undo', wrap(async (target: unknown, undoId: unknown) => {
    const { serverId } = modsRoot(ctx(), target)
    stoppedFor(serverId)
    await undoModChange(ctx(), undoId)
    return {}
  }))
  ipc.handle('mods:setEac', wrap(async (id: unknown, on: unknown) => {
    const s = getServer(ctx(), id)
    setConfigValues(ctx(), s, { EACEnabled: on === true ? 'true' : 'false', ...(on === true ? {} : { ServerAllowCrossplay: 'false' }) })
    return { ...(isRunning(s.id) ? { note: 'Saved. It takes effect when the server starts again.' } : {}) }
  }))
  ipc.handle('mods:openClientFolder', wrap(async () => {
    const dir = clientUserDir(ctx())
    if (!dir) throw new Error("The app can't tell where your game keeps its mods on this PC.")
    mkdirSync(join(dir, MODS_DIR), { recursive: true })
    const err = await shell.openPath(join(dir, MODS_DIR))
    return err ? { success: false, message: err } : {}
  }))

  // play
  ipc.handle('play:info', wrap(async () => {
    const fromSteam = await detectFromDescriptor(sevenDaysGame, ctx().os).catch(() => null)
    const dir = clientUserDir(ctx())
    const mine = dir ? listModsIn(dir).filter(m => m.enabled && m.info).map(m => m.info!.name) : []
    return { installed: !!fromSteam, proton: !!fromSteam?.proton, appId: SEVENDAYS_CLIENT_APP_ID, friends: loadSettings(ctx()).friends, clientModsDir: dir ? join(dir, MODS_DIR) : null, myMods: mine }
  }))
  ipc.handle('play:copyFriendPassword', wrap(async (address: unknown, port: unknown) => {
    if (typeof address !== 'string') throw new Error('Pick a server.')
    const key = friendPasswordKey(address, Number.isInteger(port) ? port as number : undefined)
    if (!ctx().secrets?.get(key)) throw new Error('That code had no password in it.')
    return { key }
  }))
}

// every password the game keeps: each server's join and telnet passwords (serverconfig.xml)
// and the secret store (the telnet password the app makes, friends' passwords)
function sevenDaysSecrets(ctx: CoreContext): string[] {
  const fromFiles = listServers(ctx).flatMap(s => { const v = readConfigValues(s); return [v.ServerPassword, v.TelnetPassword] })
  return secretSet([...fromFiles, ...storeValues(ctx.secrets)])
}

export const sevenDaysMain: GameMain = {
  id: 'sevendays',
  detect,
  server: provider,
  configs: sevenDaysConfigs(isRunning),
  saves: sevenDaysSaves,
  share: {
    exportBundle: (opts, ctx) => exportBundle(ctx, opts),
    previewImport: async (b) => previewLines(b),
    importBundle: (b, ctx) => importBundle(ctx, b),
  },
  launch: async () => ({ via: 'steam', url: `steam://run/${SEVENDAYS_CLIENT_APP_ID}`, args: [], warnings: [] }),
  registerIpc,
  allowedFolders: (ctx) => {
    const servers = listServers(ctx)
    const data = [...new Set(servers.map(s => s.dataDir).filter(Boolean))]
    const installs = [...new Set(servers.map(s => s.installDir).filter(Boolean))]
    return { config: data, open: [serversDir(ctx), ...installs, ...data, join(ctx.dataDir, 'snapshots')] }
  },
  // the game ports (UDP and TCP) for each install's server program; never the admin console or
  // the web dashboard (local only)
  firewallEntries: (ctx) => {
    if (ctx.os !== 'win32') return []
    return listServers(ctx).map(s => entryFromPorts(join(s.installDir, SERVER_BINARY.win32), serverPorts(s)))
  },
  diagnostics: async (ctx) => {
    const servers = listServers(ctx)
    const lines = [`Servers: ${servers.length}`, `Passwords protected by the OS: ${ctx.secrets?.protectedByOs() ? 'yes' : 'no'}`]
    const secrets = sevenDaysSecrets(ctx)
    for (const s of servers) {
      const v = readConfigValues(s)
      const w = installedAt(ctx, s.installDir) ? worldView(s) : null
      const mods = serverMods(s).filter(m => m.enabled)
      lines.push(`- ${s.name} (${s.id}): branch ${s.branch}, ports ${s.port}/${s.telnetPort}${s.webDashboard ? `/${s.webPort}` : ''}, remote admin ${s.remoteAdmin ? 'on' : 'off'}, installed ${installedAt(ctx, s.installDir) ? 'yes' : 'no'}, running ${isRunning(s.id) ? 'yes' : 'no'}, world ${w ? `${w.world}/${w.game}` : 'none yet'}, EAC ${/^false$/i.test(v.EACEnabled ?? 'true') ? 'off' : 'on'}, mods ${mods.length}${mods.length ? ` (${mods.map(m => m.folder).slice(0, 20).join(', ')})` : ''}`)
      const live = liveInfo(s.id)
      if (live) lines.push(`  ready ${live.ready}, joinable ${live.joinable}, version ${live.version || '?'}, players ${live.players.length}${live.consoleProblem ? `, console: ${live.consoleProblem}` : ''}${live.problems.length ? `, problems: ${live.problems.join('; ')}` : ''}`)
    }
    return { lines, secrets }
  },
  secretValues: (ctx) => {
    try { return sevenDaysSecrets(ctx) } catch { return [] }
  },
}

// for the real test
export const _test = { installServer, gameValues, gracefulStop }
