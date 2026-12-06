// A whole GameMain for a Steam game that is played (and hosted) from the game itself and
// modded with BepInEx from Thunderstore: Lethal Company, R.E.P.O. and games like them. No
// dedicated server; the lobby host's mods are what everyone needs, so share codes carry a mod
// profile. A game gives its facts (ClientGameSpec); everything else is here:
//
//   detect           Steam libraries (Windows, or the Windows build through Proton on Linux)
//   profiles         the core's BepInEx profiles (profilesAdapter.ts), Vanilla = none active
//   mods IPC         search the community's Thunderstore index, install with dependencies,
//                    update, turn on and off, r2modman codes in and out
//   play             through Steam, with the profile's BepInEx (doorstop arguments)
//   configs          every mod's .cfg in a profile, in the core's form editor
//   saves            snapshots of the game's own save folder (on Proton: inside the prefix)
//   share            a profile code (mods at exact versions + settings players need)
//   compatFixes      the Proton mod-loader fix (protonFix.ts)
//
// Data: <game data>/client.json (active profile, a picked game folder), profiles/<id>,
// cache/thunderstore (the community's index), cache/packages, undo/, snapshots/<save>.

import { app, shell } from 'electron'
import { spawn } from 'child_process'
import { existsSync, mkdirSync, readFileSync, readdirSync, statSync } from 'fs'
import { homedir } from 'os'
import { join } from 'path'
import type { ClientLaunch, ConfigProvider, CoreContext, GameDescriptor, GameIpcMain, GameMain, SaveProvider, ShareBundle } from '../../../../shared/games/types'
import type { ThunderstoreCommunity } from '../../../../shared/mods/thunderstore/community'
import { detectSteamClientInstalls, clientLaunch, type ClientInstall, type FsProbe, type SteamClientGame } from '../../../../shared/mods/thunderstore/launch'
import { manualSteps } from '../../../../shared/mods/thunderstore/protonFix'
import { parseDependencyString } from '../../../../shared/mods/thunderstore/packages'
import { importProfileCode, exportProfileCode, isProfileKey, type ProfileHttp } from '../../../../shared/mods/thunderstore/profileCode'
import { cfgSchema, CFG_CODEC, cfgFileId, BEPINEX_CFG_FILE_ID } from '../../../../shared/mods/thunderstore/cfgSchema'
import { specToBundle, isProfileBundle } from '../../../../shared/mods/profiles'
import { steamRootCandidates } from '../../../../shared/steam/roots'
import { userAgentFor } from '../../../../shared/brand'
import { protonPrefixIn, windowsUserPath, isFlatpakSteam } from '../../steam/locations'
import { platform } from '../../platform/index'
import { httpRequest } from '../../net/http'
import { insidePickedFolder } from '../../security/allowedPaths'
import { runningProcessNames, anyRunning } from '../../updates/processes'
import { createSnapshot, listSnapshots, restoreSnapshot, deleteSnapshot, pruneSnapshots, isSnapshotId } from '../../backups/snapshots'
import { DEFAULT_RETENTION } from '../../backups/retention'
import { listUndo, undoLatestPlan } from '../planExecutor'
import { trackModWork } from '../modWork'
import { ProfileService } from '../profileService'
import { DiagnoseService } from '../diagnose'
import { makeIndexService, type IndexService } from './indexService'
import { THUNDERSTORE_HOSTS } from './indexHost'
import { downloadPackage } from './download'
import {
  readSet, writeSet, installMods, removeMod, setEnabled, updatesFor, updateMods, installLoader, loaderState, importProfile, setAsProfile,
  newClientProfileId, isProfileId, readJson, writeJsonAtomic, type ModDeps, type SetRef,
} from './modSets'
import { bepinexProfiles } from './profilesAdapter'
import { applyProtonFix, undoProtonFix, protonFixStatus, type ProtonFixTarget } from './protonFix'
import { errorText } from '../../../../shared/errorText'

export interface ClientSavesSpec {
  // the save folder, under the Windows user folder (Proton: the prefix's steamuser)
  folder: string[]
  // 'folder': the whole folder is one save; 'subfolders': each folder in it is one save
  layout: 'folder' | 'subfolders'
  // what the whole folder is called ('folder' layout)
  label: string
  // files that are never part of a save (Unity's Player.log)
  skip?: RegExp
}

export interface ClientGameSpec {
  game: GameDescriptor
  community: ThunderstoreCommunity
  steam: SteamClientGame
  // the game's process names (under Proton too: Wine shows the Windows program's name)
  processNames: string[]
  saves?: ClientSavesSpec
  // the descriptor's CompatFix id for the Proton mod-loader fix
  protonFixId?: string
  // what to tell the player when a game update breaks mods
  updateAdvice?: string
}

interface ClientSettings { activeProfile: string | null; clientDir?: string }

const realProbe: FsProbe = {
  exists: p => existsSync(p),
  readText: p => { try { return readFileSync(p, 'utf-8') } catch { return undefined } },
}

// the app's User-Agent for Thunderstore (outside Electron, in tests: version 0.0.0)
const userAgent = () => userAgentFor(app?.getVersion?.() ?? '0.0.0')

const ok = <T extends object>(v: T) => ({ success: true, ...v })
const wrap = (fn: (...a: any[]) => unknown) => async (_e: unknown, ...a: any[]) => {
  try { const r = await fn(...a); return r && typeof r === 'object' && 'success' in (r as object) ? r : ok((r ?? {}) as object) } catch (e) {
    return { success: false, message: errorText(e) }
  }
}

const dirSize = (p: string): { bytes: number; newest: number } => {
  let bytes = 0
  let newest = 0
  const walk = (q: string) => {
    let st
    try { st = statSync(q) } catch { return }
    if (st.isDirectory()) { for (const n of readdirSync(q)) walk(join(q, n)) } else { bytes += st.size; newest = Math.max(newest, st.mtimeMs) }
  }
  walk(p)
  return { bytes, newest }
}

export function makeThunderstoreClientGame(spec: ClientGameSpec): GameMain & { findClient(ctx: CoreContext, env?: NodeJS.ProcessEnv, probe?: FsProbe): ClientInstall | null; saveDir(ctx: CoreContext): string | null } {
  const { game, community, steam } = spec
  const name = game.name

  // ── where things are ──
  const settingsFile = (ctx: CoreContext) => join(ctx.dataDir, 'client.json')
  const profilesDir = (ctx: CoreContext) => join(ctx.dataDir, 'profiles')
  const profileDir = (ctx: CoreContext, id: string) => join(profilesDir(ctx), id)
  const cacheDir = (ctx: CoreContext) => join(ctx.dataDir, 'cache')
  const undoDir = (ctx: CoreContext) => join(ctx.dataDir, 'undo')
  const snapshotsDir = (ctx: CoreContext) => join(ctx.dataDir, 'snapshots')

  const loadSettings = (ctx: CoreContext): ClientSettings => {
    const raw = readJson<Partial<ClientSettings>>(settingsFile(ctx))
    return {
      activeProfile: raw && isProfileId(raw.activeProfile) ? raw.activeProfile : null,
      ...(raw && typeof raw.clientDir === 'string' ? { clientDir: raw.clientDir } : {}),
    }
  }
  const saveSettings = (ctx: CoreContext, patch: Partial<ClientSettings>) => {
    mkdirSync(ctx.dataDir, { recursive: true })
    writeJsonAtomic(settingsFile(ctx), { ...loadSettings(ctx), ...patch })
  }

  // where Steam really is (the registry on Windows: Steam on another drive), learned on detect
  let knownRoots: string[] = []
  function findClient(ctx: CoreContext, env: NodeJS.ProcessEnv = process.env, probe: FsProbe = realProbe): ClientInstall | null {
    if (ctx.os === 'darwin') return null
    const os = ctx.os
    const candidates = steamRootCandidates(os, env)
    const roots = [
      ...knownRoots.filter(p => !candidates.some(c => c.path.toLowerCase() === p.toLowerCase()))
        .map(path => ({ path, flavor: os === 'win32' ? 'windows' as const : isFlatpakSteam(path) ? 'flatpak' as const : 'native' as const })),
      ...candidates,
    ]
    const picked = loadSettings(ctx).clientDir
    if (picked) {
      const exe = join(picked, steam.exe.win32)
      if (!probe.exists(exe)) return null
      const root = roots.find(r => probe.exists(r.path)) || roots[0]
      return { steamRoot: root, library: join(picked, '..', '..', '..'), gameDir: picked, exe, runtime: ctx.os === 'win32' ? 'windows' : 'proton', fullyInstalled: true }
    }
    return detectSteamClientInstalls(ctx.os, roots, probe, steam)[0] || null
  }

  const prefixOf = (install: ClientInstall | null) => (install?.runtime === 'proton' ? protonPrefixIn(install.library, steam.appId) : null)

  function saveDir(ctx: CoreContext): string | null {
    if (!spec.saves || ctx.os === 'darwin') return null
    const install = findClient(ctx)
    return windowsUserPath(spec.saves.folder, { os: ctx.os === 'win32' ? 'windows' : 'linux', home: homedir(), proton: prefixOf(install) })
  }

  const running = async (ctx: CoreContext) => anyRunning(await runningProcessNames(ctx.os, spec.processNames), spec.processNames)

  // ── downloads and the community's package index ──
  let index: IndexService | null = null
  const indexOf = (ctx: CoreContext): IndexService => {
    if (!index) index = makeIndexService(community, join(cacheDir(ctx), 'thunderstore'), userAgent())
    return index
  }
  const profileHttp: ProfileHttp = async (url, init) => {
    const r = await httpRequest(url, { method: init.method, headers: init.headers, ...(init.body ? { body: init.body } : {}), maxBytes: init.maxBytes, allowHosts: THUNDERSTORE_HOSTS })
    return { status: r.status, body: r.body }
  }

  let ipcOut: GameIpcMain | null = null
  function modDeps(ctx: CoreContext): ModDeps {
    return {
      community,
      os: ctx.os,
      // the Windows build, on Windows or through Proton: the loader's Windows starter files
      runtimeOs: () => 'win32',
      dirOf: (ref) => profileDir(ctx, ref.id),
      gameDirOf: () => findClient(ctx)?.gameDir || null,
      index: indexOf(ctx),
      download: (n, v) => downloadPackage(join(cacheDir(ctx), 'packages'), n, v, userAgent()),
      undoDir: undoDir(ctx),
      onProgress: (msg) => ipcOut?.send('mods:progress', msg),
    }
  }

  const profiles = bepinexProfiles({
    depsOf: modDeps,
    profilesDir, profileDir,
    getActive: ctx => loadSettings(ctx).activeProfile,
    setActive: (ctx, id) => saveSettings(ctx, { activeProfile: id }),
    clientProcessNames: () => spec.processNames,
    activateOnImport: true,
    cleanMinutes: { client: 10, server: 20 },
    ...(spec.updateAdvice ? { updateAdvice: () => [spec.updateAdvice!] } : {}),
  })
  const profileService = (ctx: CoreContext) => new ProfileService(game.id, profiles, ctx)
  const notDiagnosing = (ctx: CoreContext) => {
    if (new DiagnoseService(profiles, ctx).running) throw new Error('"Find the broken mod" is going on. Finish it or press "Restore my mods" first.')
  }

  const refOf = (v: unknown): SetRef => {
    const id = v && typeof v === 'object' ? (v as Record<string, unknown>).id : v
    if (isProfileId(id)) return { kind: 'client', id }
    throw new Error('Pick a mod profile first.')
  }
  const modJobs = new Map<string, Promise<unknown>>()
  const UNDO_JOB = '*undo*'
  const modJob = <T>(ref: SetRef, job: () => Promise<T>): Promise<T> => {
    if (modJobs.has(ref.id) || modJobs.has(UNDO_JOB)) throw new Error('Mods are already being changed here; wait for that to finish.')
    const p = trackModWork(`${name}: mods`, job).finally(() => modJobs.delete(ref.id))
    modJobs.set(ref.id, p)
    return p
  }

  const profilesList = (ctx: CoreContext) => {
    const dir = profilesDir(ctx)
    if (!existsSync(dir)) return []
    return readdirSync(dir).filter(isProfileId).map(id => ({ id, s: readSet(profileDir(ctx, id)) })).filter(x => !x.s.temporary)
      .map(({ id, s }) => ({ id, name: s.name, mods: s.mods.length, enabledMods: s.mods.filter(m => m.enabled).length, loader: s.loader || null, createdAt: s.createdAt }))
      .sort((a, b) => a.createdAt.localeCompare(b.createdAt))
  }

  // ── the Proton fix ──
  const fixTarget = (ctx: CoreContext): ProtonFixTarget => ({
    prefix: prefixOf(findClient(ctx))?.prefix ?? null, dataDir: ctx.dataDir, gameName: name, running: () => running(ctx),
  })
  const protonOverride = (ctx: CoreContext, install: ClientInstall) => install.runtime === 'proton' && ['on', 'on-by-user'].includes(protonFixStatus(fixTarget(ctx)))

  // ── play ──
  function launchSpec(ctx: CoreContext, install: ClientInstall, profileId: string | null): ClientLaunch {
    const pdir = profileId && isProfileId(profileId) ? profileDir(ctx, profileId) : null
    const s = clientLaunch(install, steam, { modded: !!pdir, ...(pdir ? { profileDir: pdir } : {}), protonOverrideInPrefix: protonOverride(ctx, install) })
    return {
      via: 'steam', exe: s.exe, args: s.args,
      ...(s.launchOptions ? { launchOptionsRequired: s.launchOptions } : {}),
      warnings: s.warnings.filter(w => !w.startsWith('Set Steam launch options')),
    }
  }

  // ── saves ──
  const saveIds = (ctx: CoreContext): Array<{ id: string; name: string; base: string; paths: string[] }> => {
    const dir = saveDir(ctx)
    const sv = spec.saves
    if (!dir || !sv || !existsSync(dir)) return []
    const keep = (n: string) => !(sv.skip && sv.skip.test(n))
    if (sv.layout === 'folder') {
      const paths = readdirSync(dir).filter(keep).map(n => join(dir, n))
      return paths.length ? [{ id: 'all', name: sv.label, base: dir, paths }] : []
    }
    return readdirSync(dir, { withFileTypes: true }).filter(e => e.isDirectory() && keep(e.name) && /^[A-Za-z0-9 _.-]{1,120}$/.test(e.name))
      .map(e => ({ id: e.name, name: e.name, base: dir, paths: [join(dir, e.name)] }))
  }
  const snapRoot = (ctx: CoreContext, saveId: string) => join(snapshotsDir(ctx), saveId === 'all' ? '_all' : saveId)
  const findSave = (ctx: CoreContext, saveId: unknown) => {
    const s = saveIds(ctx).find(x => x.id === saveId)
    if (!s) throw new Error("That save isn't there any more.")
    return s
  }
  async function snapshotSave(ctx: CoreContext, saveId: string, reason: string, o: { manual?: boolean; undo?: boolean; label?: string } = {}) {
    const s = findSave(ctx, saveId)
    const root = snapRoot(ctx, s.id)
    mkdirSync(root, { recursive: true })
    const m = await createSnapshot(root, { base: s.base, paths: s.paths }, { reason, tolerateVanishing: true, ...o })
    pruneSnapshots(root, DEFAULT_RETENTION)
    return m
  }
  async function restoreSave(ctx: CoreContext, saveId: string, snapId: string): Promise<{ success: boolean; message?: string }> {
    if (!isSnapshotId(snapId)) throw new Error('Unknown backup.')
    if (await running(ctx)) return { success: false, message: `Close ${name} first: it would overwrite the save when it quits.` }
    const s = findSave(ctx, saveId)
    await snapshotSave(ctx, s.id, 'before-restore', { undo: true })
    await restoreSnapshot(snapRoot(ctx, s.id), snapId, { base: s.base })
    return { success: true, message: 'Restored. The save as it was before is kept too, in case you want it back.' }
  }
  const saves: SaveProvider = {
    requiresStopped: { restore: true },
    list: async (ctx) => saveIds(ctx).map(s => {
      const sz = s.paths.reduce((a, p) => { const x = dirSize(p); return { bytes: a.bytes + x.bytes, newest: Math.max(a.newest, x.newest) } }, { bytes: 0, newest: 0 })
      return { id: s.id, name: s.name, sizeBytes: sz.bytes, ...(sz.newest ? { modifiedAt: new Date(sz.newest).toISOString() } : {}) }
    }),
    snapshots: async (saveId, ctx) => listSnapshots(snapRoot(ctx, saveId)).map(m => ({ id: m.id, saveId, createdAt: m.createdAt, ...(m.label ? { label: m.label } : {}), sizeBytes: m.sizeBytes, ...(m.undo ? { undo: true } : {}) })),
    snapshot: async (saveId, ctx) => {
      const m = await snapshotSave(ctx, saveId, 'manual', { manual: true })
      return m ? { success: true } : { success: false, message: 'Nothing to keep yet.' }
    },
    restore: (saveId, snapId, ctx) => restoreSave(ctx, saveId, snapId),
  }

  // ── configs: each mod's .cfg in a profile ──
  const cfgFiles = (ctx: CoreContext, scope: string | null) => {
    if (!isProfileId(scope)) return []
    const cfg = join(profileDir(ctx, scope), 'BepInEx', 'config')
    if (!existsSync(cfg)) return []
    // BepInEx.cfg is the descriptor's fixed file (BEPINEX_CFG_FILE_ID)
    return readdirSync(cfg).filter(n => n.toLowerCase().endsWith('.cfg') && n.toLowerCase() !== 'bepinex.cfg').sort((a, b) => a.localeCompare(b)).flatMap(n => {
      const id = cfgFileId(n)
      return id ? [{ id, name: n, path: join(cfg, n) }] : []
    })
  }
  const configs: ConfigProvider = {
    scopes: async (ctx) => profilesList(ctx).map(p => ({ id: p.id, label: `Profile: ${p.name}` })),
    resolve: async (fileId, scope, ctx) => {
      if (fileId === BEPINEX_CFG_FILE_ID) return isProfileId(scope) && existsSync(profileDir(ctx, scope)) ? join(profileDir(ctx, scope), 'BepInEx', 'config', 'BepInEx.cfg') : null
      return cfgFiles(ctx, scope).find(f => f.id === fileId)?.path || null
    },
    files: async (scope, ctx) => cfgFiles(ctx, scope).map(f => {
      let schema
      try { schema = cfgSchema(readFileSync(f.path, 'utf-8')) } catch { schema = undefined }
      return { id: f.id, label: f.name, format: 'ini' as const, scope: 'server' as const, ...(schema ? { schema } : {}) }
    }),
    codec: (fileId) => (fileId.startsWith('cfg-') || fileId === BEPINEX_CFG_FILE_ID ? CFG_CODEC : null),
  }

  // ── share: a profile, as a code ──
  async function exportBundle(ctx: CoreContext, profileId?: string): Promise<ShareBundle> {
    const id = profileId && isProfileId(profileId) ? profileId : loadSettings(ctx).activeProfile
    if (!id || !existsSync(profileDir(ctx, id))) throw new Error('Pick a mod profile to share first: a code shares its mods.')
    return specToBundle(game.id, await profiles.exportSpec(id, ctx))
  }

  function registerIpc(ipc: GameIpcMain, ctx0: CoreContext) {
    ipcOut = ipc
    const ctx = () => ctx0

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
    ipc.handle('mods:sets', wrap(async () => ({ profiles: profilesList(ctx()), active: loadSettings(ctx()).activeProfile })))
    ipc.handle('mods:set', wrap(async (r: unknown) => {
      const ref = refOf(r)
      const d = modDeps(ctx())
      const set = readSet(d.dirOf(ref))
      if (!existsSync(d.dirOf(ref))) throw new Error('That mod profile is gone.')
      let issues: unknown[] = []
      const st = await indexOf(ctx()).status().catch(() => null)
      if (st?.loaded && set.mods.length) {
        issues = (await indexOf(ctx()).check([...(set.loader ? [{ fullName: community.loader.fullName, version: set.loader, enabled: true }] : []), ...set.mods]))
          .filter(i => i.kind !== 'noLoader')
      }
      return { set, loader: loaderState(d, ref), dir: d.dirOf(ref), issues, gameDir: d.gameDirOf(ref) }
    }))
    ipc.handle('mods:createProfile', wrap(async (n: unknown) => {
      notDiagnosing(ctx())
      return { id: await profileService(ctx()).create(typeof n === 'string' && n.trim() ? n : 'My mods') }
    }))
    ipc.handle('mods:deleteProfile', wrap(async (id: unknown) => { notDiagnosing(ctx()); await profileService(ctx()).remove(id); return {} }))
    ipc.handle('mods:setActive', wrap(async (id: unknown) => {
      if (id !== null && !isProfileId(id)) throw new Error('Pick a profile.')
      notDiagnosing(ctx())
      await profileService(ctx()).switchTo(id)
      return {}
    }))
    ipc.handle('mods:install', wrap(async (r: unknown, fullName: unknown, version: unknown) => {
      const ref = refOf(r)
      if (typeof fullName !== 'string' || !parseDependencyString(fullName)) throw new Error("That isn't a mod name.")
      const root = typeof version === 'string' && version ? `${fullName}-${version}` : fullName
      return { result: await modJob(ref, () => installMods(modDeps(ctx()), ref, [root], typeof version === 'string' && version ? 'exact' : 'latest')) }
    }))
    ipc.handle('mods:remove', wrap(async (r: unknown, fullName: unknown) => {
      const ref = refOf(r)
      return { result: await modJob(ref, () => removeMod(modDeps(ctx()), ref, String(fullName))) }
    }))
    ipc.handle('mods:toggle', wrap(async (r: unknown, fullName: unknown, on: unknown) => {
      const ref = refOf(r)
      await modJob(ref, () => setEnabled(modDeps(ctx()), ref, String(fullName), on === true))
      return {}
    }))
    ipc.handle('mods:updates', wrap(async (r: unknown) => ({ updates: await updatesFor(modDeps(ctx()), refOf(r)) })))
    ipc.handle('mods:update', wrap(async (r: unknown, only: unknown) => {
      const ref = refOf(r)
      return { result: await modJob(ref, () => updateMods(modDeps(ctx()), ref, Array.isArray(only) ? only.map(String) : undefined)) }
    }))
    ipc.handle('mods:loader', wrap(async (r: unknown) => {
      const ref = refOf(r)
      return { version: await modJob(ref, () => installLoader(modDeps(ctx()), ref, readSet(modDeps(ctx()).dirOf(ref)).loader)) }
    }))
    ipc.handle('mods:undoList', wrap(async () => ({ undo: listUndo(undoDir(ctx())).slice(0, 20) })))
    // only the newest change, never while another mod change runs
    ipc.handle('mods:undo', wrap(async (id: unknown) => {
      if (modJobs.size) throw new Error('Mods are being changed right now; wait for that to finish.')
      const p = trackModWork(`${name}: undo`, () => undoLatestPlan(undoDir(ctx()), String(id))).finally(() => modJobs.delete(UNDO_JOB))
      modJobs.set(UNDO_JOB, p)
      await p
      return {}
    }))
    ipc.handle('mods:openFolder', wrap(async (r: unknown) => {
      const dir = modDeps(ctx()).dirOf(refOf(r))
      mkdirSync(dir, { recursive: true })
      const err = await shell.openPath(dir)
      return err ? { success: false, message: err } : {}
    }))
    // r2modman: a profile code in (download only), and out (an upload, only on the button that says so)
    ipc.handle('mods:r2Import', wrap(async (code: unknown) => {
      const key = String(code ?? '').trim()
      if (!isProfileKey(key)) throw new Error("That doesn't look like an r2modman profile code.")
      const p = await importProfileCode(profileHttp, key, userAgent())
      const id = newClientProfileId()
      mkdirSync(profileDir(ctx(), id), { recursive: true })
      writeSet(profileDir(ctx(), id), { name: p.name.slice(0, 80) || 'Imported', createdAt: new Date().toISOString(), mods: [] })
      const ref: SetRef = { kind: 'client', id }
      return { id, result: await modJob(ref, () => importProfile(modDeps(ctx()), ref, p)) }
    }))
    ipc.handle('mods:r2Export', wrap(async (r: unknown, confirmUpload: unknown) => {
      if (confirmUpload !== true) throw new Error('Exporting uploads the profile to Thunderstore; confirm it first.')
      const ref = refOf(r)
      return { code: await exportProfileCode(profileHttp, setAsProfile(modDeps(ctx()).dirOf(ref), community.loader.fullName), userAgent()) }
    }))

    // play
    ipc.handle('play:info', wrap(async () => {
      const install = findClient(ctx())
      const active = loadSettings(ctx()).activeProfile
      const fix = install?.runtime === 'proton' ? protonFixStatus(fixTarget(ctx())) : null
      return {
        install: install ? { gameDir: install.gameDir, runtime: install.runtime, flavor: install.steamRoot.flavor } : null,
        clientDir: loadSettings(ctx()).clientDir || null, active,
        launch: install ? launchSpec(ctx(), install, active) : null,
        loaderInGame: install && active ? loaderState(modDeps(ctx()), { kind: 'client', id: active }).inGame : null,
        proton: fix ? { fix, manualSteps: manualSteps(name, steam.appId) } : null,
        saveDir: saveDir(ctx()),
      }
    }))
    ipc.handle('play:setClientDir', wrap(async (dir: unknown) => {
      const d = typeof dir === 'string' && dir.trim() ? dir.trim() : undefined
      // the mod loader's starter files go into this folder: only one the user picked, with the game in it
      if (d && (!insidePickedFolder(d) || !existsSync(join(d, steam.exe.win32)))) throw new Error(`That folder doesn't have ${name} in it.`)
      saveSettings(ctx(), { clientDir: d })
      return {}
    }))
    ipc.handle('play:launch', wrap(async () => {
      const install = findClient(ctx())
      if (!install) throw new Error(`${name} wasn't found on this PC.`)
      const active = loadSettings(ctx()).activeProfile
      if (active && !existsSync(join(profileDir(ctx(), active), 'BepInEx', 'core', 'BepInEx.Preloader.dll'))) throw new Error('This profile has no mod loader yet. Mods tab: "Install mod loader".')
      // a modded run can damage a save: keep a copy first (unchanged files are shared, so it's cheap)
      if (active) for (const s of saveIds(ctx())) await snapshotSave(ctx(), s.id, 'before-play').catch(() => null)
      const spec_ = launchSpec(ctx(), install, active)
      const child = spawn(spec_.exe!, spec_.args, { detached: true, stdio: 'ignore', windowsHide: false })
      child.on('error', () => undefined)
      child.unref()
      return { launch: spec_ }
    }))

    // saves
    ipc.handle('saves:list', wrap(async () => {
      const list = await saves.list(ctx())
      return { dir: saveDir(ctx()), saves: await Promise.all(list.map(async s => ({ ...s, snapshots: await saves.snapshots(s.id, ctx()) }))) }
    }))
    ipc.handle('saves:snapshot', wrap(async (saveId: unknown, label: unknown) => {
      const m = await snapshotSave(ctx(), String(saveId), 'manual', { manual: true, ...(typeof label === 'string' && label.trim() ? { label: label.trim().slice(0, 80) } : {}) })
      return m ? { id: m.id } : { success: false, message: 'Nothing to keep yet: the game hasn\'t saved anything here.' }
    }))
    ipc.handle('saves:restore', wrap(async (saveId: unknown, snap: unknown) => restoreSave(ctx(), String(saveId), String(snap))))
    ipc.handle('saves:delete', wrap(async (saveId: unknown, snap: unknown) => {
      if (!isSnapshotId(snap)) throw new Error('Unknown backup.')
      deleteSnapshot(snapRoot(ctx(), findSave(ctx(), saveId).id), snap)
      return {}
    }))
    ipc.handle('saves:openFolder', wrap(async () => {
      const dir = saveDir(ctx())
      if (!dir || !existsSync(dir)) throw new Error(`${name} hasn't saved anything on this PC yet.`)
      const err = await shell.openPath(dir)
      return err ? { success: false, message: err } : {}
    }))
  }

  return {
    id: game.id,
    findClient,
    saveDir,
    detect: async (ctx) => {
      if (ctx.os !== 'darwin') knownRoots = await platform.steamRoots().catch(() => knownRoots)
      const c = findClient(ctx)
      if (!c) return null
      const pfx = prefixOf(c)
      return {
        dir: c.gameDir, library: c.library, ...(c.buildId ? { buildId: c.buildId } : {}),
        ...(pfx ? { proton: { prefix: pfx.prefix, userDir: pfx.userDir } } : {}),
      }
    },
    configs,
    ...(spec.saves ? { saves } : {}),
    share: {
      exportBundle: (opts, ctx) => exportBundle(ctx, opts.profileId),
      previewImport: async (b) => [`Adds the mod profile "${b.title || 'Shared mods'}" (${b.mods.length} mod${b.mods.length === 1 ? '' : 's'}) and makes it the one Play uses.`],
      importBundle: async (b, ctx) => {
        if (!isProfileBundle(b)) return { success: false, message: "That code isn't a mod profile." }
        return { success: false, message: 'Use the Join dialog for this code.' }
      },
    },
    launch: async (opts, ctx) => {
      const install = findClient(ctx)
      if (!install) throw new Error(`${name} wasn't found on this PC.`)
      return launchSpec(ctx, install, opts.profileId ?? loadSettings(ctx).activeProfile)
    },
    registerIpc,
    profiles,
    allowedFolders: (ctx) => {
      const sd = saveDir(ctx)
      return { config: [profilesDir(ctx)], open: [profilesDir(ctx), snapshotsDir(ctx), ...(sd ? [sd] : [])] }
    },
    diagnostics: async (ctx) => {
      const c = findClient(ctx)
      const lines = [`Game: ${c ? `${c.runtime} at ${c.gameDir}` : 'not found'}`]
      if (c?.runtime === 'proton') lines.push(`Proton mod-loader fix: ${protonFixStatus(fixTarget(ctx))}`)
      const ps = profilesList(ctx)
      lines.push(`Mod profiles: ${ps.length} (active: ${loadSettings(ctx).activeProfile || 'none'})`)
      for (const p of ps) lines.push(`- ${p.name} (${p.id}): ${p.mods} mods, ${p.enabledMods} on, loader ${p.loader || 'none'}`)
      lines.push(`Saves: ${saveDir(ctx) || 'unknown'}`)
      return { lines, secrets: [] }
    },
    ...(spec.protonFixId ? {
      compatFixes: {
        apply: async (fixId, ctx) => (fixId === spec.protonFixId ? applyProtonFix(fixTarget(ctx)) : { success: false, message: 'Unknown fix.' }),
        undo: async (fixId, ctx) => (fixId === spec.protonFixId ? undoProtonFix(fixTarget(ctx)) : { success: false, message: 'Unknown fix.' }),
      },
    } : {}),
  }
}
