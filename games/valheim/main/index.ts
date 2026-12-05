// Valheim's main side (GameMain): servers run by the core's supervisor, mod sets from
// Thunderstore, snapshots, configs and share codes. The Valheim screens talk to it on
// game:valheim:* (registerIpc below); the core's generic parts use the providers.

import { app, shell } from 'electron'
import { spawn } from 'child_process'
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'fs'
import { join } from 'path'
import type { CoreContext, GameCoreHooks, GameInstall, GameIpcMain, GameMain, PlayerListKind, ServerState, ShareBundle } from '../../../shared/games/types'
import { userAgentFor } from '../../../shared/brand'
import { valheimGame } from '../module'
import { detectFromDescriptor } from '../../../core/main/steam/detect'
import { installSteamServer, realSteamServerDeps } from '../../../core/main/steam/steamServer'
import { VALHEIM_SERVER_TEMPLATE } from '../shared/serverTemplate'
import { httpRequest } from '../../../core/main/net/http'
import { listUndo, undoLatestPlan } from '../../../core/main/mods/planExecutor'
import { trackModWork } from '../../../core/main/mods/modWork'
import { BEPINEX_PACK_FULL_NAME, PERMISSION_LIST_FILES } from '../shared/constants'
import { checkServerInstall, clientSaveDirCandidates } from '../shared/platform'
import { serverPorts, redactArgs } from '../shared/serverArgs'
import { publicView, isServerId } from '../shared/storedServer'
import { valheimPublic } from '../shared/listing'
import { asVisibility } from '../../../shared/games/listing'
import { parseDependencyString } from '../shared/thunderstore'
import { parsePermissionList, serializePermissionList, emptyPermissionList, setIds, listIds, normalizePlatformId } from '../shared/permissionLists'
import { importProfileCode, exportProfileCode, isProfileKey, type ProfileHttp } from '../shared/r2modmanProfile'
import { listServers, getServer, createServer, updateServer, deleteServer, loadSettings, saveSettings } from './store'
import { cacheDir, defaultInstallDir, logFileOf, profileDir, profilesDir, saveDirOf, serverModsDir, undoDir, serversDir, snapshotsRoot } from './paths'
import { valheimServer, liveInfo, launchFor, startProblem } from './server'
import { valheimSaves, setRunningCheck, snapshotList, takeSnapshot, restore, removeSnapshot, worldsIn, uploadWorld } from './saves'
import { valheimConfigs } from './configs'
import { makeIndexService, type IndexService } from './indexService'
import {
  readSet, writeSet, installMods, removeMod, setEnabled, updatesFor, updateMods, installLoader, loaderState, importProfile, setAsProfile,
  newClientProfileId, isProfileId, type ModDeps, type SetRef,
} from './mods'
import { exportBundle, importBundle, previewLines, compareWithHost, joinInfo } from './share'
import { findClient, launchSpec } from './client'
import { THUNDERSTORE_HOSTS } from './modIndex'
import { downloadPackage } from './download'
import { installDirProblem, insidePickedFolder } from '../../../core/main/security/allowedPaths'
import { ProfileService } from '../../../core/main/mods/profileService'
import { DiagnoseService } from '../../../core/main/mods/diagnose'
import { valheimProfiles } from './profiles'
import { secretFieldValues, secretSet, storeValues } from '../../../shared/games/secrets'

// where SteamCMD may put the server: the default folder, one a server already uses, or one the
// user picked in a folder dialog; never a system folder (installDirProblem)
function checkedInstallDir(ctx: CoreContext, dir: string): string {
  const known = [defaultInstallDir(ctx), ...listServers(ctx).map(s => s.installDir)]
  if (!known.includes(dir) && !insidePickedFolder(dir)) throw new Error('Pick the folder with "Choose another folder" first.')
  const why = installDirProblem(dir)
  if (why) throw new Error(why)
  return dir
}

// servers running now (the supervisor's states, as the provider's hook sees them)
const running = new Set<string>()
const isRunning = (id: string) => running.has(id)
setRunningCheck(isRunning)

const provider = valheimServer(isRunning)
const providerOnState = provider.onState!
provider.onState = (p, state: ServerState, ctx, detail) => {
  if (state === 'stopped' || state === 'crashed') running.delete(p.id)
  else running.add(p.id)
  providerOnState(p, state, ctx, detail)
}

let ipcOut: GameIpcMain | null = null

// ── downloads and the package index ──

let index: IndexService | null = null
function indexOf(ctx: CoreContext): IndexService {
  if (!index) index = makeIndexService(join(cacheDir(ctx), 'thunderstore'), userAgentFor(app.getVersion()))
  return index
}

const download = (ctx: CoreContext, fullName: string, version: string) => downloadPackage(join(cacheDir(ctx), 'packages'), fullName, version, userAgentFor(app.getVersion()))

const profileHttp: ProfileHttp = async (url, init) => {
  const r = await httpRequest(url, { method: init.method, headers: init.headers, ...(init.body ? { body: init.body } : {}), maxBytes: init.maxBytes, allowHosts: THUNDERSTORE_HOSTS })
  return { status: r.status, body: r.body }
}

function modDeps(ctx: CoreContext): ModDeps {
  return {
    os: ctx.os,
    dirOf: (ref) => (ref.kind === 'server' ? serverModsDir(ctx, ref.id) : profileDir(ctx, ref.id)),
    gameDirOf: (ref) => {
      if (ref.kind === 'server') { try { return getServer(ctx, ref.id).installDir } catch { return null } }
      return findClient(ctx)?.gameDir || null
    },
    index: indexOf(ctx),
    download: (n, v) => download(ctx, n, v),
    undoDir: undoDir(ctx),
    onProgress: (msg) => ipcOut?.send('mods:progress', msg),
  }
}

// mod profiles as the core runs them for every game (names, Vanilla, share codes, last
// working setup, find the broken mod); the old mods:* channels below go through the same rules
const profilesAdapter = valheimProfiles(ctx => modDeps(ctx))
const profileService = (ctx: CoreContext) => new ProfileService('valheim', profilesAdapter, ctx)
function notDiagnosing(ctx: CoreContext) {
  if (new DiagnoseService(profilesAdapter, ctx).running) throw new Error('"Find the broken mod" is going on. Finish it or press "Restore my mods" first.')
}

function setRef(v: unknown): SetRef {
  const r = (v && typeof v === 'object' ? v : {}) as Record<string, unknown>
  if (r.kind === 'server' && isServerId(r.id)) return { kind: 'server', id: r.id }
  if (r.kind === 'client' && isProfileId(r.id)) return { kind: 'client', id: r.id }
  throw new Error('Pick a mod profile or a server first.')
}

// one mod job at a time per set
const modJobs = new Map<string, Promise<unknown>>()
const UNDO_JOB = '*undo*'
function modJob<T>(ref: SetRef, job: () => Promise<T>): Promise<T> {
  const key = `${ref.kind}:${ref.id}`
  if (modJobs.has(key) || modJobs.has(UNDO_JOB)) throw new Error('Mods are already being changed here; wait for that to finish.')
  if (ref.kind === 'server' && isRunning(ref.id)) throw new Error('Stop the server first: its mods are in use.')
  const p = trackModWork('Valheim: mods', job).finally(() => modJobs.delete(key))
  modJobs.set(key, p)
  return p
}

// "Undo last change": only the newest one, never while another mod change runs or while a
// server runs (one shared undo folder holds client and server changes)
export async function undoValheimModChange(id: string, ctx: CoreContext): Promise<Record<string, never>> {
  if (modJobs.size) throw new Error('Mods are being changed right now; wait for that to finish.')
  if (running.size) throw new Error('Stop your Valheim servers first: their mods are in use.')
  const p = trackModWork('Valheim: undo', () => undoLatestPlan(undoDir(ctx), id)).finally(() => modJobs.delete(UNDO_JOB))
  modJobs.set(UNDO_JOB, p)
  await p
  return {}
}

// ── server install (SteamCMD) ──

let installing: Promise<{ success: boolean; message?: string }> | null = null
async function installServer(ctx: CoreContext, dir: string, validate: boolean): Promise<{ success: boolean; message?: string }> {
  if (installing) return { success: false, message: 'The server is already being installed.' }
  const usedBy = listServers(ctx).filter(s => s.installDir === dir && isRunning(s.id))
  if (usedBy.length) return { success: false, message: `Stop "${usedBy[0].name}" first: it runs from that folder.` }
  installing = (async () => {
    const send = (line: string) => ipcOut?.send('install:line', line)
    try {
      if (ctx.os === 'darwin') return { success: false, message: "The Valheim server doesn't run on this system." }
      // the core's SteamCMD install from the template: free space, one SteamCMD at a time, the file check
      const r = await installSteamServer(VALHEIM_SERVER_TEMPLATE, ctx.os, dir, realSteamServerDeps(ctx.steamcmdDir), { validate, onLine: send })
      return r.success ? { success: true } : { success: false, message: r.message }
    } catch (e) {
      return { success: false, message: e instanceof Error ? e.message : String(e) }
    }
  })().finally(() => { installing = null })
  return installing
}

function installedAt(ctx: CoreContext, dir: string): boolean {
  return ctx.os !== 'darwin' && !!dir && checkServerInstall(ctx.os, rel => existsSync(join(dir, rel))).ok
}

// ── admin, ban and allow lists (in the server's save folder) ──

const LIST_FILE: Record<PlayerListKind, typeof PERMISSION_LIST_FILES[number]> = { admin: 'adminlist.txt', ban: 'bannedlist.txt', allow: 'permittedlist.txt' }

function readList(ctx: CoreContext, id: string, kind: PlayerListKind): string[] {
  const p = join(saveDirOf(ctx, getServer(ctx, id)), LIST_FILE[kind])
  return existsSync(p) ? listIds(parsePermissionList(readFileSync(p, 'utf-8'))) : []
}

function writeList(ctx: CoreContext, id: string, kind: PlayerListKind, ids: unknown): { success: boolean; message?: string } {
  if (!Array.isArray(ids)) return { success: false, message: 'Nothing to save.' }
  const clean: string[] = []
  for (const raw of ids) {
    const n = normalizePlatformId(String(raw))
    if (!n) return { success: false, message: `"${String(raw).slice(0, 60)}" isn't a player id. Use a Steam id (17 digits) or Steam_..., PlayFab_..., Xbox_...` }
    if (!clean.includes(n)) clean.push(n)
  }
  const dir = saveDirOf(ctx, getServer(ctx, id))
  mkdirSync(dir, { recursive: true })
  const p = join(dir, LIST_FILE[kind])
  const list = existsSync(p) ? parsePermissionList(readFileSync(p, 'utf-8')) : emptyPermissionList(LIST_FILE[kind], ctx.os === 'win32' ? '\r\n' : '\n')
  writeFileSync(p, serializePermissionList(setIds(list, clean)))
  return { success: true }
}

// ── the game ──

async function detect(ctx: CoreContext): Promise<GameInstall | null> {
  const client = findClient(ctx)
  const fromSteam = await detectFromDescriptor(valheimGame, ctx.os).catch(() => null)
  const ours = listServers(ctx).map(s => s.installDir).find(d => installedAt(ctx, d)) || (installedAt(ctx, defaultInstallDir(ctx)) ? defaultInstallDir(ctx) : undefined)
  const serverDir = ours || fromSteam?.serverDir
  if (!client && !fromSteam && !serverDir) return null
  const dir = client?.gameDir || fromSteam?.dir || serverDir!
  return { dir, ...(client?.library || fromSteam?.library ? { library: client?.library || fromSteam?.library } : {}), ...(client?.buildId ? { buildId: client.buildId } : {}), ...(serverDir ? { serverDir } : {}), ...(!client && (!fromSteam || fromSteam.serverOnly) ? { serverOnly: true } : {}) }
}

function serverView(ctx: CoreContext, id: string) {
  const s = getServer(ctx, id)
  return {
    ...publicView(s), running: isRunning(id), installed: installedAt(ctx, s.installDir),
    ports: serverPorts(s), live: liveInfo(id), saveDir: saveDirOf(ctx, s), logFile: logFileOf(ctx, id),
    modSet: s.modded ? { ...readSet(serverModsDir(ctx, id)) } : null,
  }
}

function tail(path: string, n: number): string[] {
  if (!existsSync(path)) return []
  const text = readFileSync(path, 'utf-8')
  return text.split(/\r?\n/).filter(Boolean).slice(-n)
}

// every password the game keeps: its servers' join passwords (server.json), friends' server
// passwords saved with a mod profile (join.json), and its secret store
function valheimSecrets(ctx: CoreContext): string[] {
  const dir = profilesDir(ctx)
  const joins = existsSync(dir) ? readdirSync(dir).filter(isProfileId).flatMap(id => secretFieldValues(joinInfo(ctx, id))) : []
  return secretSet([...listServers(ctx).map(s => s.password), ...joins, ...storeValues(ctx.secrets)])
}

function profilesList(ctx: CoreContext) {
  const dir = profilesDir(ctx)
  if (!existsSync(dir)) return []
  return readdirSync(dir).filter(isProfileId).map(id => ({ id, s: readSet(profileDir(ctx, id)) })).filter(x => !x.s.temporary).map(({ id, s }) => {
    return { id, name: s.name, mods: s.mods.length, loader: s.loader || null, createdAt: s.createdAt, join: joinInfo(ctx, id) }
  }).sort((a, b) => a.createdAt.localeCompare(b.createdAt))
}

const ok = <T extends object>(v: T) => ({ success: true, ...v })
const wrap = (fn: (...a: any[]) => unknown) => async (_e: unknown, ...a: any[]) => {
  try { const r = await fn(...a); return r && typeof r === 'object' && 'success' in (r as object) ? r : ok((r ?? {}) as object) } catch (e) {
    return { success: false, message: e instanceof Error ? e.message : String(e) }
  }
}

function registerIpc(ipc: GameIpcMain, ctx0: CoreContext, core: GameCoreHooks) {
  ipcOut = ipc
  const ctx = () => ctx0
  const controller = () => { const c = core.server(); if (!c) throw new Error('Servers are not available.'); return c }

  // servers
  ipc.handle('servers:list', wrap(async () => ({
    servers: listServers(ctx()).map(s => serverView(ctx(), s.id)),
    defaultInstallDir: defaultInstallDir(ctx()), installing: !!installing,
    os: ctx().os,
  })))
  ipc.handle('servers:get', wrap(async (id: unknown) => ({ server: serverView(ctx(), String(id)) })))
  ipc.handle('servers:create', wrap(async (input: unknown) => {
    const i = (input && typeof input === 'object' ? input : {}) as Record<string, unknown>
    const s = createServer(ctx(), {
      ...(typeof i.name === 'string' ? { name: i.name.trim() } : {}), ...(typeof i.world === 'string' ? { world: i.world.trim() } : {}),
      ...(typeof i.password === 'string' ? { password: i.password } : {}), ...(typeof i.crossplay === 'boolean' ? { crossplay: i.crossplay } : {}),
      // "Who can find this server?": only "everyone" lists it (-public 1)
      public: valheimPublic(asVisibility(i.visibility)),
      ...(typeof i.installDir === 'string' && i.installDir.trim() ? { installDir: checkedInstallDir(ctx(), i.installDir.trim()) } : {}),
      ...(i.preset && typeof i.preset === 'string' && i.preset !== 'normal' ? { modifierMode: 'apply' as const, preset: i.preset as never } : {}),
    })
    return { server: serverView(ctx(), s.id) }
  }))
  ipc.handle('servers:update', wrap(async (id: unknown, patch: unknown) => {
    if (isRunning(String(id))) {
      updateServer(ctx(), id, patch)
      return { server: serverView(ctx(), String(id)), note: 'Saved. The server uses the new settings after a restart.' }
    }
    updateServer(ctx(), id, patch)
    return { server: serverView(ctx(), String(id)) }
  }))
  ipc.handle('servers:delete', wrap(async (id: unknown, alsoSnapshots: unknown) => {
    if (isRunning(String(id))) throw new Error('Stop the server first.')
    deleteServer(ctx(), id)
    if (alsoSnapshots === true) rmSync(snapshotsRoot(ctx(), String(id)), { recursive: true, force: true })
    return {}
  }))
  ipc.handle('servers:install', wrap(async (dir: unknown, validate: unknown) => {
    const target = checkedInstallDir(ctx(), typeof dir === 'string' && dir.trim() ? dir.trim() : defaultInstallDir(ctx()))
    return installServer(ctx(), target, validate !== false)
  }))
  ipc.handle('servers:start', wrap(async (id: unknown) => controller().start(String(id))))
  ipc.handle('servers:stop', wrap(async (id: unknown) => controller().stop(String(id))))
  ipc.handle('servers:restart', wrap(async (id: unknown) => {
    await controller().stop(String(id))
    return controller().start(String(id))
  }))
  ipc.handle('servers:state', wrap(async (id: unknown) => ({ state: await controller().state(String(id)), live: liveInfo(String(id)) })))
  ipc.handle('servers:log', wrap(async (id: unknown, n: unknown) => ({ lines: tail(logFileOf(ctx(), String(getServer(ctx(), id).id)), Math.min(2000, Number(n) || 300)) })))
  ipc.handle('servers:commandLine', wrap(async (id: unknown) => {
    const s = getServer(ctx(), id)
    const why = startProblem(ctx(), s, [...running])
    try { const l = launchFor(ctx(), s); return { exe: l.exe, args: redactArgs(l.args), problem: why } } catch (e) { return { problem: why || (e instanceof Error ? e.message : String(e)) } }
  }))
  ipc.handle('servers:openFolder', wrap(async (id: unknown, which: unknown) => {
    const s = getServer(ctx(), id)
    const dir = which === 'install' ? s.installDir : which === 'mods' ? serverModsDir(ctx(), s.id) : saveDirOf(ctx(), s)
    mkdirSync(dir, { recursive: true })
    const err = await shell.openPath(dir)
    return err ? { success: false, message: err } : {}
  }))
  ipc.handle('lists:get', wrap(async (id: unknown) => ({
    admin: readList(ctx(), String(id), 'admin'), ban: readList(ctx(), String(id), 'ban'), allow: readList(ctx(), String(id), 'allow'),
  })))
  ipc.handle('lists:set', wrap(async (id: unknown, kind: unknown, ids: unknown) => {
    if (kind !== 'admin' && kind !== 'ban' && kind !== 'allow') throw new Error('Unknown list.')
    return writeList(ctx(), String(getServer(ctx(), id).id), kind, ids)
  }))

  // mods: the package list
  ipc.handle('mods:indexStatus', wrap(async () => ({ status: await indexOf(ctx()).status() })))
  ipc.handle('mods:loadIndex', wrap(async (force: unknown) => ({ status: await indexOf(ctx()).load(force === true) })))
  ipc.handle('mods:search', wrap(async (q: unknown) => {
    const o = (q && typeof q === 'object' ? q : {}) as Record<string, unknown>
    return indexOf(ctx()).search({
      text: typeof o.text === 'string' ? o.text.slice(0, 200) : '', page: Number(o.page) || 0, pageSize: 30,
      sort: ['downloads', 'rating', 'updated', 'name'].includes(String(o.sort)) ? (o.sort as never) : 'downloads',
      ...(typeof o.category === 'string' && o.category ? { categories: [o.category] } : {}),
    })
  }))
  ipc.handle('mods:package', wrap(async (fullName: unknown) => ({ package: await indexOf(ctx()).package(String(fullName)) })))

  // mods: sets
  ipc.handle('mods:sets', wrap(async () => ({
    profiles: profilesList(ctx()), active: loadSettings(ctx()).activeProfile,
    servers: listServers(ctx()).map(s => ({ id: s.id, name: s.name, modded: s.modded, mods: readSet(serverModsDir(ctx(), s.id)).mods.length })),
  })))
  ipc.handle('mods:set', wrap(async (r: unknown) => {
    const ref = setRef(r)
    const d = modDeps(ctx())
    const set = readSet(d.dirOf(ref))
    let issues: unknown[] = []
    const st = await indexOf(ctx()).status().catch(() => null)
    if (st?.loaded && set.mods.length) {
      // checks against what Thunderstore says each version needs
      issues = (await indexOf(ctx()).check([...(set.loader ? [{ fullName: BEPINEX_PACK_FULL_NAME, version: set.loader, enabled: true }] : []), ...set.mods]))
        .filter(i => i.kind !== 'noLoader')
    }
    return { set, loader: loaderState(d, ref), dir: d.dirOf(ref), issues, gameDir: d.gameDirOf(ref) }
  }))
  ipc.handle('mods:createProfile', wrap(async (name: unknown) => {
    notDiagnosing(ctx())
    return { id: await profileService(ctx()).create(typeof name === 'string' && name.trim() ? name : 'My mods') }
  }))
  ipc.handle('mods:renameProfile', wrap(async (id: unknown, name: unknown) => {
    notDiagnosing(ctx())
    await profileService(ctx()).rename(id, name)
    return {}
  }))
  ipc.handle('mods:deleteProfile', wrap(async (id: unknown) => {
    notDiagnosing(ctx())
    await profileService(ctx()).remove(id)
    return {}
  }))
  ipc.handle('mods:setActive', wrap(async (id: unknown) => {
    if (id !== null && !isProfileId(id)) throw new Error('Pick a profile.')
    notDiagnosing(ctx())
    await profileService(ctx()).switchTo(id)
    return {}
  }))
  ipc.handle('mods:serverModded', wrap(async (id: unknown, on: unknown) => {
    if (isRunning(String(id))) throw new Error('Stop the server first.')
    updateServer(ctx(), id, { modded: on === true })
    return {}
  }))
  ipc.handle('mods:install', wrap(async (r: unknown, fullName: unknown, version: unknown) => {
    const ref = setRef(r)
    if (typeof fullName !== 'string' || !parseDependencyString(fullName)) throw new Error("That isn't a mod name.")
    const root = typeof version === 'string' && version ? `${fullName}-${version}` : fullName
    const res = await modJob(ref, () => installMods(modDeps(ctx()), ref, [root], typeof version === 'string' && version ? 'exact' : 'latest'))
    if (ref.kind === 'server') updateServer(ctx(), ref.id, { modded: true })
    return { result: res }
  }))
  ipc.handle('mods:remove', wrap(async (r: unknown, fullName: unknown) => {
    const ref = setRef(r)
    return { result: await modJob(ref, () => removeMod(modDeps(ctx()), ref, String(fullName))) }
  }))
  ipc.handle('mods:toggle', wrap(async (r: unknown, fullName: unknown, on: unknown) => {
    const ref = setRef(r)
    await modJob(ref, () => setEnabled(modDeps(ctx()), ref, String(fullName), on === true))
    return {}
  }))
  ipc.handle('mods:updates', wrap(async (r: unknown) => ({ updates: await updatesFor(modDeps(ctx()), setRef(r)) })))
  ipc.handle('mods:update', wrap(async (r: unknown, only: unknown) => {
    const ref = setRef(r)
    return { result: await modJob(ref, () => updateMods(modDeps(ctx()), ref, Array.isArray(only) ? only.map(String) : undefined)) }
  }))
  ipc.handle('mods:loader', wrap(async (r: unknown) => {
    const ref = setRef(r)
    return { version: await modJob(ref, () => installLoader(modDeps(ctx()), ref, readSet(modDeps(ctx()).dirOf(ref)).loader)) }
  }))
  ipc.handle('mods:undoList', wrap(async () => ({ undo: listUndo(undoDir(ctx())).slice(0, 20) })))
  // only the newest change, never while another mod change runs or a server uses the mods
  ipc.handle('mods:undo', wrap(async (id: unknown) => undoValheimModChange(String(id), ctx())))
  ipc.handle('mods:openFolder', wrap(async (r: unknown) => {
    const dir = modDeps(ctx()).dirOf(setRef(r))
    mkdirSync(dir, { recursive: true })
    const err = await shell.openPath(dir)
    return err ? { success: false, message: err } : {}
  }))
  // r2modman: a profile code in (download only), and out (an upload, only on the button that says so)
  ipc.handle('mods:r2Import', wrap(async (code: unknown) => {
    const key = String(code ?? '').trim()
    if (!isProfileKey(key)) throw new Error("That doesn't look like an r2modman profile code.")
    const p = await importProfileCode(profileHttp, key, userAgentFor(app.getVersion()))
    const id = newClientProfileId()
    mkdirSync(profileDir(ctx(), id), { recursive: true })
    writeSet(profileDir(ctx(), id), { name: p.name.slice(0, 80) || 'Imported', createdAt: new Date().toISOString(), mods: [] })
    const ref: SetRef = { kind: 'client', id }
    const res = await modJob(ref, () => importProfile(modDeps(ctx()), ref, p))
    return { id, result: res }
  }))
  ipc.handle('mods:r2Export', wrap(async (r: unknown, confirmUpload: unknown) => {
    if (confirmUpload !== true) throw new Error('Exporting uploads the profile to Thunderstore; confirm it first.')
    const ref = setRef(r)
    return { code: await exportProfileCode(profileHttp, setAsProfile(modDeps(ctx()).dirOf(ref)), userAgentFor(app.getVersion())) }
  }))
  ipc.handle('mods:compare', wrap(async (profileId: unknown, serverId: unknown) => {
    if (!isProfileId(profileId)) throw new Error('Pick a profile.')
    const s = getServer(ctx(), serverId)
    const srv = readSet(serverModsDir(ctx(), s.id))
    const bundle: ShareBundle = { v: 1, game: 'valheim', mods: [...(srv.loader ? [{ source: 'thunderstore' as const, id: BEPINEX_PACK_FULL_NAME, version: srv.loader, side: 'both' as const }] : []), ...srv.mods.filter(m => m.enabled).map(m => ({ source: 'thunderstore' as const, id: m.fullName, version: m.version, side: m.side || 'unknown' as const }))] }
    return { diff: compareWithHost(profileDir(ctx(), profileId), bundle) }
  }))

  // play
  ipc.handle('play:info', wrap(async (profileId: unknown) => {
    const install = findClient(ctx())
    const active = profileId === undefined ? loadSettings(ctx()).activeProfile : (profileId as string | null)
    const pdir = active && isProfileId(active) ? profileDir(ctx(), active) : null
    const spec = install ? launchSpec(install, pdir) : null
    return {
      install: install ? { gameDir: install.gameDir, runtime: install.runtime, flavor: install.steamRoot.flavor } : null,
      clientDir: loadSettings(ctx()).clientDir || null, active, launch: spec,
      loaderInGame: install && pdir ? loaderState(modDeps(ctx()), { kind: 'client', id: active! }).inGame : null,
      join: active && isProfileId(active) ? joinInfo(ctx(), active) : null,
    }
  }))
  ipc.handle('play:setClientDir', wrap(async (dir: unknown) => {
    const d = typeof dir === 'string' && dir.trim() ? dir.trim() : undefined
    // the mod loader's starter files go into this folder: only one the user picked, with the game in it
    if (d && (!insidePickedFolder(d) || !['valheim.exe', 'valheim.x86_64'].some(f => existsSync(join(d, f))))) throw new Error("That folder doesn't have Valheim in it.")
    saveSettings(ctx(), { clientDir: d })
    return {}
  }))
  ipc.handle('play:launch', wrap(async (profileId: unknown, join: unknown) => {
    const install = findClient(ctx())
    if (!install) throw new Error("Valheim wasn't found on this PC.")
    const pdir = typeof profileId === 'string' && isProfileId(profileId) ? profileDir(ctx(), profileId) : null
    if (pdir && !existsSync(join_(pdir, 'BepInEx', 'core', 'BepInEx.Preloader.dll'))) throw new Error('This profile has no mod loader yet. Mods tab: "Install mod loader".')
    const j = (join && typeof join === 'object' ? join : null) as { address?: unknown; port?: unknown; password?: unknown } | null
    const target = j && typeof j.address === 'string' && /^[A-Za-z0-9.:\[\]-]{1,255}$/.test(j.address)
      ? { address: j.address, ...(Number.isInteger(j.port) ? { port: j.port as number } : {}), ...(typeof j.password === 'string' ? { password: j.password } : {}) }
      : undefined
    const spec = launchSpec(install, pdir, target)
    const child = spawn(spec.exe!, spec.args, { detached: true, stdio: 'ignore', windowsHide: false })
    child.on('error', () => undefined)
    child.unref()
    return { launch: { ...spec, args: spec.args.map((a, i, all) => (all[i - 1] === '+password' ? '********' : a)) } }
  }))

  // saves
  ipc.handle('saves:list', wrap(async (id: unknown) => {
    const s = getServer(ctx(), id)
    return { snapshots: snapshotList(ctx(), s.id), worlds: worldsIn(saveDirOf(ctx(), s)).map(w => ({ name: w.name, sizeBytes: w.sizeBytes, modifiedAt: w.lastModifiedMs, complete: w.complete, backups: w.backups.length })), running: isRunning(s.id) }
  }))
  ipc.handle('saves:snapshot', wrap(async (id: unknown, label: unknown) => {
    const m = await takeSnapshot(ctx(), String(getServer(ctx(), id).id), 'manual', { manual: true, ...(typeof label === 'string' && label.trim() ? { label: label.trim().slice(0, 80) } : {}) })
    return m ? { id: m.id } : { success: false, message: "There's nothing to back up yet: the server hasn't saved a world." }
  }))
  ipc.handle('saves:restore', wrap(async (id: unknown, snap: unknown) => restore(ctx(), String(getServer(ctx(), id).id), String(snap))))
  ipc.handle('saves:delete', wrap(async (id: unknown, snap: unknown) => { await removeSnapshot(ctx(), String(getServer(ctx(), id).id), String(snap)); return {} }))
  ipc.handle('saves:clientWorlds', wrap(async () => {
    const install = findClient(ctx())
    const dirs = ctx().os === 'darwin' ? [] : clientSaveDirCandidates(ctx().os as 'win32' | 'linux', process.env, install ? [install] : []).map(c => c.path)
    return { sources: dirs.filter(d => existsSync(join_(d, 'worlds_local'))).map(d => ({ dir: d, worlds: worldsIn(d).map(w => ({ name: w.name, sizeBytes: w.sizeBytes, modifiedAt: w.lastModifiedMs, complete: w.complete })) })) }
  }))
  ipc.handle('saves:upload', wrap(async (id: unknown, sourceDir: unknown, world: unknown, useIt: unknown) => {
    const install = findClient(ctx())
    const allowed = ctx().os === 'darwin' ? [] : clientSaveDirCandidates(ctx().os as 'win32' | 'linux', process.env, install ? [install] : []).map(c => c.path)
    if (typeof sourceDir !== 'string' || !allowed.includes(sourceDir)) throw new Error('Pick a world from the list.')
    return uploadWorld(ctx(), String(getServer(ctx(), id).id), sourceDir, String(world), useIt !== false)
  }))
}

const join_ = join

export const valheimMain: GameMain = {
  id: 'valheim',
  detect,
  server: provider,
  configs: valheimConfigs,
  saves: valheimSaves,
  share: {
    exportBundle: (opts, ctx) => exportBundle(ctx, opts),
    previewImport: async (b) => previewLines(b),
    importBundle: (b, ctx) => importBundle(ctx, modDeps(ctx), b),
  },
  playerLists: {
    kinds: ['admin', 'ban', 'allow'],
    idFormat: 'Steam_76561198000000000',
    get: async (id, kind, ctx) => readList(ctx, id, kind),
    set: async (id, kind, ids, ctx) => writeList(ctx, id, kind, ids),
  },
  launch: async (opts, ctx) => {
    const install = findClient(ctx)
    if (!install) throw new Error("Valheim wasn't found on this PC.")
    const pid = opts.profileId ?? loadSettings(ctx).activeProfile
    return launchSpec(install, pid && isProfileId(pid) ? profileDir(ctx, pid) : null, opts.join)
  },
  registerIpc,
  profiles: profilesAdapter,
  allowedFolders: (ctx) => {
    const dirs = [serversDir(ctx), profilesDir(ctx)]
    const installs = [...new Set(listServers(ctx).map(s => s.installDir).filter(Boolean))]
    return { config: dirs, open: [...dirs, ...installs, join(ctx.dataDir, 'snapshots')] }
  },
  firewallEntries: (ctx) => {
    if (ctx.os !== 'win32') return []
    const byExe = new Map<string, Set<number>>()
    for (const s of listServers(ctx)) {
      const exe = join(s.installDir, 'valheim_server.exe')
      const ports = byExe.get(exe) || new Set<number>()
      ports.add(s.port); ports.add(s.port + 1)
      byExe.set(exe, ports)
    }
    return [...byExe].map(([program, ports]) => ({ program, ports: [...ports].sort((a, b) => a - b) }))
  },
  diagnostics: async (ctx) => {
    const servers = listServers(ctx)
    const lines = [`Servers: ${servers.length}`]
    for (const s of servers) {
      lines.push(`- ${s.name} (${s.id}): world ${s.world}, port ${s.port}, crossplay ${s.crossplay ? 'on' : 'off'}, mods ${s.modded ? readSet(serverModsDir(ctx, s.id)).mods.length : 'off'}, installed ${installedAt(ctx, s.installDir) ? 'yes' : 'no'}, running ${isRunning(s.id) ? 'yes' : 'no'}`)
      const live = liveInfo(s.id)
      if (live) lines.push(`  ready ${live.ready}, joinable ${live.joinable}, players ${live.playerCount}, version ${live.version || '?'}${live.errors.length ? `, problems: ${live.errors.slice(-3).join('; ')}` : ''}`)
    }
    const client = findClient(ctx)
    lines.push(`Game: ${client ? `${client.runtime} at ${client.gameDir}` : 'not found'}`)
    lines.push(`Mod profiles: ${profilesList(ctx).length}`)
    return { lines, secrets: valheimSecrets(ctx) }
  },
  secretValues: (ctx) => {
    try { return valheimSecrets(ctx) } catch { return [] }
  }
}
