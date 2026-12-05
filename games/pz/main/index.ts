// Project Zomboid's main side, as the core sees it (GameMain). Everything Knox Launcher did is
// still here, registered through registerIpc on game:pz:* channels; the providers below are
// what the core's generic parts (Configs tab, share codes, the server list, diagnostics,
// allowed paths) use.

import { secretSet, storeValues } from '../../../shared/games/secrets'
import { join } from 'path'
import { existsSync, readdirSync, statSync } from 'fs'
import type { GameMain, GameInstall, ConfigProvider, ShareProvider, SaveProvider, ServerController, CoreContext, ServerState } from '../../../shared/games/types'
import { parseValue } from '../../../shared/config/schema'
import { PZ_SERVER_INI_SCHEMA } from '../shared/serverIniSchema'
import { packToBundle, bundleToPack } from '../shared/shareBundle'
import { bindIpc, ipcMain } from './ipc'
import { setupAppSettingsHandlers, loadSettings, steamcmdExe } from './appSettings'
import { setupNetworkHandlers, firewallStatus, javaPath } from './network'
import { setupSteamCmdHandlers, checkServerUpdate, isServerInstalled, findSteamInstalledServer } from './steamcmd'
import { setupServerHandlers, serverStatus, serverPlayers, startServer, stopServer } from './serverManager'
import { setupBackupHandlers, takeBackup, rollback, backupFilesOf } from './backups'
import { listBackups } from './backupStore'
import { setupProfileHandlers, listProfiles, getProfile, patchProfile, getServerName } from './profileManager'
import { setupFileHandlers } from './fileManager'
import { setupModHandlers } from './modManager'
import { setupLocalModHandlers } from './localMods'
import { setupModBackupHandlers } from './modBackups'
import { setupClientHandlers, findGame, buildPack, addSaved } from './client'
import { setupWorkshopHandlers } from './workshop'
import { setupWorldHandlers } from './worldManager'
import { resolveDataPath } from './dataFolder'
import { configFolders, appFolders } from './appFolders'
import { pzDiagnostics, pzSecrets } from './diagnostics'
import { moveDiscordToAlerts } from './discordAlerts'
import { scanKnox, importKnox, undoKnoxImport, dismissKnoxOffer } from './knoxImport'
import { facts, IS_WINDOWS, HOST_OS } from '../../../core/main/platform/index'
import { pzClientProfiles, realPzClientDeps, isClientProfileId } from './clientProfiles'
import { playerDataDir, clientGame } from './client'
import { scanWorkshopItem, scanModFolders, listDirs } from './modScan'
import { buildOfBranch } from '../shared/gameVersion'
import { gameDataDir } from '../../../core/main/paths'
import { DiagnoseService } from '../../../core/main/mods/diagnose'

async function detect(): Promise<GameInstall | null> {
  const game = await findGame().catch(() => null)
  const s = loadSettings()
  const serverDir = isServerInstalled(s.serverInstallPath)
    ? s.serverInstallPath
    : await findSteamInstalledServer().catch(() => null)
  if (!game && !serverDir) return null
  return {
    dir: game?.gameDir || serverDir!,
    ...(game ? { library: game.library } : {}),
    ...(serverDir ? { serverDir } : {}),
    ...(!game ? { serverOnly: true } : {}),
  }
}

// ── Configs: <data>/Server/<server>.ini and <server>_SandboxVars.lua ─────────

function configPath(fileId: string, profileId: string | null): string | null {
  const profile = profileId ? getProfile(profileId) : undefined
  if (!profile) return null
  const dir = join(resolveDataPath(profile.worldSavePath), 'Server')
  const name = getServerName(profile)
  if (fileId === 'server-ini') return join(dir, `${name}.ini`)
  if (fileId === 'sandbox') return join(dir, `${name}_SandboxVars.lua`)
  return null
}

const configs: ConfigProvider = {
  resolve: async (fileId, scopeId) => configPath(fileId, scopeId),
  scopes: async () => listProfiles().map(p => ({ id: p.id, label: p.name })),
  // the app keeps its own copy of each server's .ini settings (it writes the file from it on
  // every start), so an edit in the Configs tab goes into that copy too or the next start
  // would undo it
  afterWrite: async (fileId, scopeId, values) => {
    if (fileId !== 'server-ini' || !scopeId) return
    const profile = getProfile(scopeId)
    if (!profile) return
    const typed: Record<string, unknown> = {}
    for (const field of PZ_SERVER_INI_SCHEMA.fields) {
      if (field.readOnly || !(field.key in values)) continue
      const v = parseValue(field, values[field.key])
      if (v !== undefined) typed[field.key] = v
    }
    if (Object.keys(typed).length) patchProfile(scopeId, { iniSettings: { ...profile.iniSettings, ...typed } })
  },
}

// ── Saves: a server's world, with Knox's backups as the snapshots ────────────

const saves: SaveProvider = {
  list: async () => listProfiles().map(p => {
    const world = join(resolveDataPath(p.worldSavePath), 'Saves', 'Multiplayer', getServerName(p))
    let modifiedAt: string | undefined
    try { modifiedAt = statSync(world).mtime.toISOString() } catch { /* no world yet */ }
    return { id: p.id, name: p.name, profileId: p.id, ...(modifiedAt ? { modifiedAt } : {}) }
  }),
  snapshots: async (saveId) => {
    const profile = getProfile(saveId)
    if (!profile) return []
    return (await listBackups(backupFilesOf(profile))).map(b => ({
      id: b.id, saveId, createdAt: b.createdAt, label: b.reason, sizeBytes: b.sizeBytes, undo: b.reason === 'before-rollback',
    }))
  },
  snapshot: async (saveId) => {
    const made = await takeBackup(saveId, 'manual')
    return made ? { success: true, message: 'Backup made.' } : { success: false, message: 'No world to back up yet.' }
  },
  // rollback() makes the "before going back" backup first, so it can be undone
  restore: async (saveId, snapshotId) => {
    const r = await rollback(saveId, snapshotId, { stopFirst: false })
    return { success: r.success, message: r.message }
  },
}

// ── Share codes: a server pack without fix mods or host settings ─────────────

const share: ShareProvider = {
  exportBundle: async ({ profileId, address, includePassword }) => {
    if (!profileId) throw new Error('Pick a server to share.')
    const pack = await buildPack(profileId, { address, includePassword, includeSettings: false })
    return packToBundle(pack)
  },
  previewImport: async (bundle) => {
    const r = bundleToPack(bundle)
    if ('error' in r) return [r.error]
    const lines = [
      `Adds "${r.pack.server.name}" (${r.pack.server.address}:${r.pack.server.port}) to your servers on the Play tab.`,
      `${r.pack.workshopItems.length} Workshop mod(s), which Steam downloads when you join.`,
    ]
    if (r.fixMods.length) lines.push(`The host also uses fix mods a code can't carry (${r.fixMods.join(', ')}). Ask them for the server pack file.`)
    return lines
  },
  importBundle: async (bundle) => {
    const r = bundleToPack(bundle)
    if ('error' in r) return { success: false, message: r.error }
    addSaved(r.pack)
    return { success: true, message: `"${r.pack.server.name}" is on the Play tab now.` }
  },
}

// ── Servers: PZ runs its own lifecycle (console window on Windows, RCON stop) ─

const toState = (s: string): ServerState =>
  s === 'running' ? 'running' : s === 'starting' ? 'starting' : s === 'stopping' ? 'stopping' : 'stopped'

const controller: ServerController = {
  profiles: async () => listProfiles().map(p => ({
    id: p.id, name: p.name, installDir: p.serverInstallPath,
    ports: [{ port: p.port, protocol: 'udp' as const, purpose: 'Game', public: true }, { port: p.udpPort || p.port + 1, protocol: 'udp' as const, purpose: 'Game (second port)', public: true }],
  })),
  state: async (id) => toState(serverStatus(id)),
  start: async (id) => startServer(id),
  stop: async (id) => stopServer(id),
  players: async (id) => serverPlayers(id).map(name => ({ name })),
}

// Client mod profiles (the main menu's mod list, Zomboid/mods/default.txt); servers keep their own lists
const clientDeps = realPzClientDeps({
  findGame, playerDataDir, clientBranch: async () => (await clientGame())?.branch ?? null,
  scanWorkshopItem, scanModFolders, listDirs, buildOfBranch,
})
const clientProfiles = pzClientProfiles(clientDeps)
const pzCtx = (): CoreContext => ({ os: HOST_OS === 'windows' ? 'win32' : 'linux', dataDir: gameDataDir('pz'), steamcmdDir: '', log: { info: () => undefined, warn: () => undefined, error: () => undefined } })

function setupClientModHandlers() {
  const wrap = (fn: (...a: any[]) => Promise<unknown>) => async (_e: unknown, ...a: any[]) => {
    try { return { success: true, ...((await fn(...a)) as object || {}) } } catch (e) { return { success: false, message: e instanceof Error ? e.message : String(e) } }
  }
  ipcMain.handle('clientMods:installed', wrap(async () => ({ mods: await clientDeps.installed() })))
  ipcMain.handle('clientMods:profile', wrap(async (id: unknown) => {
    if (!isClientProfileId(id)) throw new Error('Pick a mod profile.')
    return { profile: await clientProfiles.profile(id, pzCtx()), zomboidFound: !!(await clientDeps.zomboidDir()) }
  }))
  ipcMain.handle('clientMods:setList', wrap(async (id: unknown, mods: unknown) => {
    if (!isClientProfileId(id) || !Array.isArray(mods)) throw new Error('Pick a mod profile.')
    if (new DiagnoseService(clientProfiles, pzCtx()).running) throw new Error('"Find the broken mod" is going on. Finish it or press "Restore my mods" first.')
    const clean = mods.slice(0, 2000).filter((m): m is Record<string, unknown> => !!m && typeof m === 'object' && typeof (m as { id?: unknown }).id === 'string')
      .map(m => ({
        id: String(m.id).slice(0, 200), name: typeof m.name === 'string' ? m.name.slice(0, 200) : String(m.id), enabled: m.enabled !== false,
        ...(typeof m.workshopId === 'string' && /^\d{1,20}$/.test(m.workshopId) ? { workshopId: m.workshopId } : {}),
        ...(Array.isArray(m.requires) ? { requires: m.requires.filter((r): r is string => typeof r === 'string').slice(0, 100) } : {}),
      }))
    await clientProfiles.setList(id, clean, pzCtx())
    return {}
  }))
}

// Bringing a Knox Launcher install over (knoxImport.ts). Knox's folder is found from the
// environment (APPDATA / HOME), so a test run with those pointed elsewhere never sees the real one
function setupKnoxImportHandlers() {
  const ke = () => ({ os: HOST_OS, env: process.env })
  let running = false
  const wrap = (fn: () => Promise<object>) => async () => {
    try { return { success: true, ...(await fn()) } } catch (e) { return { success: false, message: e instanceof Error ? e.message : String(e) } }
  }
  ipcMain.handle('knox:scan', wrap(async () => scanKnox(ke())))
  ipcMain.handle('knox:import', wrap(async () => {
    if (running) throw new Error('Already bringing things over from Knox Launcher.')
    running = true
    try {
      return await importKnox(ke(), (step, state) => ipcMain.send('knox:progress', step, state))
    } finally { running = false }
  }))
  ipcMain.handle('knox:undo', wrap(async () => {
    if (running) throw new Error('Wait for the import to finish first.')
    return undoKnoxImport(async id => serverStatus(id) !== 'stopped')
  }))
  ipcMain.handle('knox:dismiss', wrap(async () => { await dismissKnoxOffer(ke()); return {} }))
}

export const pzMain: GameMain = {
  id: 'pz',
  detect,
  server: { kind: 'custom', controller },
  configs,
  saves,
  share,

  registerIpc(ipc) {
    bindIpc(ipc)
    // Knox's per-server Discord links move to the app's server alerts (once, before the window
    // reads the profiles)
    try { moveDiscordToAlerts() } catch (e) { console.warn('[pz] moving Discord settings to alerts failed:', e instanceof Error ? e.message : e) }
    setupAppSettingsHandlers()
    setupNetworkHandlers()
    setupSteamCmdHandlers()
    setupServerHandlers()
    setupBackupHandlers()
    setupProfileHandlers()
    setupFileHandlers()
    setupModHandlers()
    setupLocalModHandlers()
    setupModBackupHandlers()
    setupClientHandlers()
    setupWorkshopHandlers()
    setupWorldHandlers()
    setupClientModHandlers()
    setupKnoxImportHandlers()

    // Search a folder (and one level below) for the server launcher. Helps people who point
    // at a Steam library instead of the server's own folder
    ipcMain.handle('fs:findServerBat', async (_event, dir: unknown) => {
      if (typeof dir !== 'string' || !dir) return { success: false, message: 'Pick a folder.' }
      const targets = [...facts.serverMarkers, ...(IS_WINDOWS ? ['start-server.sh'] : [])]
      const has = (d: string) => targets.some(t => existsSync(join(d, t)))
      try {
        if (has(dir)) return { success: true, path: dir }
        for (const entry of readdirSync(dir)) {
          const sub = join(dir, entry)
          try { if (statSync(sub).isDirectory() && has(sub)) return { success: true, path: sub } } catch { /* skip */ }
        }
      } catch { /* unreadable */ }
      return { success: false, message: `${facts.serverLauncher} not found in selected directory or immediate subdirectories.` }
    })
  },

  profiles: clientProfiles,

  allowedFolders: () => ({ config: configFolders(), open: appFolders() }),

  firewallEntries: () => listProfiles()
    .filter(p => existsSync(javaPath(p.serverInstallPath)))
    .map(p => ({ program: javaPath(p.serverInstallPath), ports: [p.port, p.udpPort || p.port + 1] })),

  diagnostics: async () => pzDiagnostics(),
  // every server's passwords and RCON password, webhook links, friends' saved logins, the store
  secretValues: (ctx) => secretSet([...pzSecrets(), ...storeValues(ctx.secrets)]),

  // Get the slow answers the pre-start check needs (is the server out of date: SteamCMD, a few
  // seconds; the firewall rules: PowerShell, about one) while the host looks around, so
  // pressing Start doesn't wait on them. Hosts only, and only if SteamCMD is already there
  onReady(_ctx: CoreContext) {
    setTimeout(() => {
      const s = loadSettings()
      if (!s.setupComplete || s.role === 'player' || !isServerInstalled(s.serverInstallPath)) return
      void firewallStatus().catch(() => undefined)
      if (existsSync(steamcmdExe(s))) void checkServerUpdate(s.serverInstallPath).catch(() => undefined)
    }, 4000)
  },
}
