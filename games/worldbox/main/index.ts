// WorldBox's main side (GameMain): finds the game (Windows, Linux native or Proton), starts it
// through Steam, looks after NeoModLoader and the mods (suite.ts), mod profiles (profiles.ts),
// the suite mods' settings (configs.ts, presets), the save slots (slots.ts), and WorldBox
// Studio living next to it (studioLink.ts, shared/manager.ts), and co-op (coop/, with the
// CoopHost mod). The WorldBox screens talk to it on game:worldbox:* (registerIpc).

import { app, shell } from 'electron'
import { existsSync, mkdirSync, readFileSync, statSync } from 'fs'
import path from 'path'
import type { CoreContext, GameIpcMain, GameMain } from '../../../shared/games/types'
import { userAgentFor } from '../../../shared/brand'
import { specToBundle, bundleToSpec } from '../../../shared/mods/profiles'
import { VANILLA } from '../../../shared/mods/types'
import { modEvents } from '../../../core/main/updates/events'
import { STEAM_RUN_URL } from '../shared/constants'
import { GameRunningError } from '../shared/mods'
import { makeWbHost, forgetGame, type WbHost } from './host'
import { loadSettings, saveSettings, KEEP_RANGE } from './state'
import {
  applyEnabledSet, autoUpdate, depsFor, getLatestPack, installOrUpdateNml, installSuite, installSuiteByUid, installedMods,
  managerView, modsView, recoverModWork, setEnabled, setManager, undoNml, uninstallSuite, updateSuite, type SuiteContext,
} from './suite'
import { packMods } from './packs'
import { wbProfiles } from './profiles'
import { wbConfigs } from './configs'
import { applyPreset, listPresetBackups, listPresets, previewPreset, undoLastPreset } from './studio/presetsCore'
import {
  checkSlots, removeSnapshot, repairSlot, restoreAutosave, restoreSnapshot, saveIdOf, setSlotsWorkerFile, slotOfSaveId, slotPreview,
  slotsView, snapshotNow, SlotRefused, verifySnapshot, type SlotsDirs,
} from './slots'
import { snapshotEntries } from './studio/slotsCore'
import { dismissImport, planImport, readImportRecord, runImport, snapshotsRootOf, studioInfo, undoImport } from './studioLink'
import { coopDiagnostics, coopPort, coopSecrets, inviteFromCode, registerCoopIpc, setPendingInvite } from './coop'
import { COOPHOST_UID } from './coop/bridge'
import { describeInvite, inviteFromBundle, isCoopBundle } from '../shared/coop/invite'
import { describeBundle, encodeShareCode } from '../../../shared/share/shareCode'
import { legacyBackupRoot, legacyCleanup, legacyView, readLegacyRecord } from './legacyLink'
import { errorText } from '../../../shared/errorText'

let ctxRef: CoreContext | null = null
let ipcOut: GameIpcMain | null = null

const settings = () => (ctxRef ? loadSettings(ctxRef.dataDir) : null)
const wb: WbHost = makeWbHost({ gameDir: () => settings()?.gameDir, userDataDir: () => settings()?.userDataDir })
const sc: SuiteContext = { wb, get userAgent() { return userAgentFor(app.getVersion()) } }

const changed = (what: string) => ipcOut?.send('changed', what)

const profiles = wbProfiles({
  installed: () => (ctxRef ? installedMods(sc, ctxRef) : Promise.resolve(null)),
  applyEnabled: async (on) => { if (ctxRef) { await applyEnabledSet(sc, ctxRef, on); changed('mods') } },
  installSuite: async (uids) => (ctxRef ? installSuiteByUid(sc, ctxRef, uids) : { installed: [], failed: uids }),
  suiteUids: async () => {
    if (!ctxRef) return new Set()
    const d = await depsFor(sc, ctxRef)
    return new Set((await packMods(d?.pack ?? null)).map(b => b.decl.uid))
  },
  playerLog: async () => {
    const ud = await wb.userData()
    try { return existsSync(ud.playerLog) && statSync(ud.playerLog).size < 64 * 1024 * 1024 ? readFileSync(ud.playerLog, 'utf-8') : null } catch { return null }
  },
})

const configs = wbConfigs(sc)

async function slotDirs(ctx: CoreContext): Promise<SlotsDirs> {
  const ud = await wb.userData()
  return { savesDir: ud.saves, autosavesDir: ud.autosaves, snapshotsRoot: snapshotsRootOf(ctx.dataDir), keep: loadSettings(ctx.dataDir).snapshotKeep }
}

// what Kestrel's Nest's own presets backups are called
const presetBackups = (ctx: CoreContext) => path.join(ctx.dataDir, 'preset-backups')

const ok = <T extends object>(v: T) => ({ success: true, ...v })
const wrap = (fn: (...a: any[]) => unknown) => async (_e: unknown, ...a: any[]) => {
  try {
    const r = await fn(...a)
    return r && typeof r === 'object' && 'success' in (r as object) ? r : ok((r ?? {}) as object)
  } catch (e) {
    if (e instanceof GameRunningError) return { success: false, code: 'game-running', message: 'WorldBox is running. Close it first, then try again.' }
    return { success: false, message: errorText(e), ...(e instanceof SlotRefused ? { code: e.code } : {}) }
  }
}

async function overview(ctx: CoreContext) {
  const game = await wb.game()
  const ud = await wb.userData()
  const { view, studio } = await managerView(sc, ctx)
  const running = await wb.isGameRunning().catch(() => false)
  const mods = game ? (await installedMods(sc, ctx)) || [] : []
  const nmlInstalled = game ? existsSync(game.nmlDll) : false
  return {
    found: !!game, gameDir: game?.root ?? null, platform: wb.paths.platform,
    proton: !!game && wb.paths.platform === 'linux' && /compatdata/.test(ud.dir),
    userDataDir: ud.dir, userDataExists: ud.exists, running, nmlInstalled,
    mods: { total: mods.length, on: mods.filter(m => m.enabled).length, suite: mods.filter(m => m.suite).length },
    manager: view, studio: { installed: studio.installed, autoUpdate: studio.autoUpdate },
    test: !!wb.paths.test,
  }
}

async function performance(ctx: CoreContext): Promise<{ available: boolean; on: boolean; fileId?: string }> {
  const e = (await configs.entries(ctx)).find(x => x.folder === 'CoreScale' && x.schema.fields.some(f => f.name === 'TurboMode'))
  return e ? { available: true, on: false, fileId: e.id } : { available: false, on: false }
}

function registerIpc(ipc: GameIpcMain, ctx0: CoreContext) {
  ipcOut = ipc
  ctxRef = ctx0
  const ctx = () => ctx0

  ipc.handle('overview', wrap(async () => overview(ctx())))
  ipc.handle('settings:get', wrap(async () => ({ settings: loadSettings(ctx().dataDir), keepRange: KEEP_RANGE })))
  ipc.handle('settings:set', wrap(async (patch: unknown) => {
    const p = (patch && typeof patch === 'object' ? patch : {}) as Record<string, unknown>
    const out: Record<string, unknown> = {}
    if (typeof p.snapshotKeep === 'number') out.snapshotKeep = p.snapshotKeep
    if (p.gameDir === null) out.gameDir = undefined
    if (p.userDataDir === null) out.userDataDir = undefined
    const s = saveSettings(ctx().dataDir, out)
    forgetGame()
    return { settings: s }
  }))

  // ── who keeps the suite up to date, and WorldBox Studio ──
  ipc.handle('manager:view', wrap(async () => { const m = await managerView(sc, ctx()); return { view: m.view, studio: m.studio } }))
  ipc.handle('manager:set', wrap(async (who: unknown) => {
    if (who !== 'kestrels-nest' && who !== 'studio') throw new Error('Pick who keeps the suite mods up to date.')
    const view = await setManager(sc, ctx(), who)
    changed('manager')
    if (view.weAutoUpdate) void autoUpdate(sc, ctx(), 'now').then(() => changed('mods'))
    return { view }
  }))
  ipc.handle('studio:scan', wrap(async () => {
    const info = studioInfo(wb.paths)
    const plan = planImport(info, ctx())
    const rec = readImportRecord(ctx().dataDir)
    return { ...plan, studioInstalled: info.installed, imported: rec?.at ? { at: rec.at, lastAt: rec.lastAt, snapshots: rec.snapshots.length, profiles: rec.profiles.length } : null }
  }))
  ipc.handle('studio:import', wrap(async () => {
    const r = await runImport(studioInfo(wb.paths), ctx(), { installed: () => installedMods(sc, ctx()), suiteUids: async () => new Set((await packMods((await depsFor(sc, ctx()))?.pack ?? null)).map(b => b.decl.uid)) })
    forgetGame()
    changed('all')
    return r
  }))
  ipc.handle('studio:undo', wrap(async () => { const r = undoImport(ctx()); forgetGame(); changed('all'); return r }))
  ipc.handle('studio:dismiss', wrap(async () => { dismissImport(ctx().dataDir); return {} }))

  // ── the old WorldBox Suite install (its 4-hourly updater task): Windows only ──
  ipc.handle('legacy:view', wrap(async (removeCode: unknown) => ({ view: await legacyView(wb.paths, ctx(), { removeCode: removeCode !== false }) })))
  ipc.handle('legacy:cleanup', wrap(async (removeCode: unknown) => {
    const r = await legacyCleanup(wb.paths, ctx(), { removeCode: removeCode !== false })
    changed('manager')
    return r.failed.length ? { success: false, message: r.failed.join(' '), ...r } : r
  }))
  ipc.handle('legacy:openBackup', wrap(async () => {
    const rec = readLegacyRecord(ctx().dataDir)
    if (!rec || !existsSync(rec.backupDir)) throw new Error("The copy isn't there anymore.")
    const err = await shell.openPath(rec.backupDir)
    return err ? { success: false, message: err } : {}
  }))

  // ── mods ──
  ipc.handle('mods:view', wrap(async (checkNml: unknown) => ({ view: await modsView(sc, ctx(), { checkNml: checkNml === true }) })))
  ipc.handle('mods:setEnabled', wrap(async (changes: unknown) => {
    const list = Array.isArray(changes) ? changes.filter((c): c is { uid: string; enabled: boolean } => !!c && typeof c.uid === 'string' && typeof c.enabled === 'boolean').slice(0, 500) : []
    const r = await setEnabled(sc, ctx(), list)
    // the game's switches are the active profile's
    await profiles.sync(ctx()).catch(() => undefined)
    changed('mods')
    return r
  }))
  ipc.handle('mods:install', wrap(async (folders: unknown) => {
    const list = Array.isArray(folders) ? folders.filter((f): f is string => typeof f === 'string' && /^[A-Za-z0-9_.-]{1,64}$/.test(f)) : []
    const out = await installSuite(sc, ctx(), list)
    changed('mods')
    const bad = out.filter(o => !o.ok)
    return bad.length ? { success: false, message: bad.map(b => `${b.folder}: ${b.message}`).join(' '), results: out } : { results: out }
  }))
  ipc.handle('mods:update', wrap(async () => {
    const out = await updateSuite(sc, ctx())
    changed('mods')
    const bad = out.filter(o => !o.ok)
    return bad.length ? { success: false, message: bad.map(b => `${b.folder}: ${b.message}`).join(' '), results: out } : { results: out }
  }))
  ipc.handle('mods:uninstall', wrap(async (uid: unknown) => {
    if (typeof uid !== 'string') throw new Error('Pick a mod.')
    const r = await uninstallSuite(sc, ctx(), uid)
    changed('mods')
    return r
  }))
  ipc.handle('mods:getSuite', wrap(async () => { const r = await getLatestPack(sc, ctx()); changed('mods'); return { version: r.pack.version, fresh: r.fresh, ...(r.source ? { checked: r.source.from === 'asset' ? 'sha256' : 'contents' } : {}) } }))
  ipc.handle('mods:autoUpdate', wrap(async () => { const r = await autoUpdate(sc, ctx(), 'now'); changed('mods'); return r }))
  ipc.handle('mods:nmlInstall', wrap(async () => { const r = await installOrUpdateNml(sc, ctx()); changed('mods'); return r }))
  ipc.handle('mods:nmlUndo', wrap(async () => { await undoNml(sc, ctx()); changed('mods'); return {} }))
  ipc.handle('mods:openFolder', wrap(async (which: unknown) => {
    const g = await wb.game()
    const ud = await wb.userData()
    const dir = which === 'data' ? ud.dir : which === 'saves' ? ud.saves : which === 'archives' ? path.join(ctx().dataDir, 'mod-archives') : g?.modsDir
    if (!dir) throw new Error("WorldBox wasn't found.")
    if (!existsSync(dir)) throw new Error("That folder isn't there yet.")
    const err = await shell.openPath(dir)
    return err ? { success: false, message: err } : {}
  }))

  // ── settings: Performance mode and presets ──
  ipc.handle('perf:get', wrap(async () => performance(ctx())))
  ipc.handle('presets:list', wrap(async () => ({ presets: listPresets(), lastApplied: (await listPresetBackups(presetBackups(ctx())))[0] ?? null })))
  ipc.handle('presets:preview', wrap(async (id: unknown) => {
    const d = await depsFor(sc, ctx())
    if (!d?.pack) throw new Error('The suite mods are needed for presets.')
    const p = await previewPreset(d, String(id))
    if (!p) throw new Error('That preset is gone.')
    return { preview: p }
  }))
  ipc.handle('presets:apply', wrap(async (id: unknown) => {
    const d = await depsFor(sc, ctx())
    if (!d?.pack) throw new Error('The suite mods are needed for presets.')
    mkdirSync(presetBackups(ctx()), { recursive: true })
    const r = await applyPreset(d, String(id), presetBackups(ctx()))
    changed('configs')
    return r
  }))
  ipc.handle('presets:undo', wrap(async () => {
    const d = await depsFor(sc, ctx())
    if (!d) throw new Error("WorldBox wasn't found.")
    const r = await undoLastPreset(d, presetBackups(ctx()))
    changed('configs')
    return r
  }))

  // ── saves ──
  ipc.handle('saves:view', wrap(async () => {
    const d = await slotDirs(ctx())
    return { view: await slotsView(wb, d, loadSettings(ctx().dataDir).worldProfiles), keep: d.keep }
  }))
  ipc.handle('saves:preview', wrap(async (slot: unknown) => ({ url: slotPreview(await slotDirs(ctx()), slot) })))
  ipc.handle('saves:snapshot', wrap(async (slot: unknown) => { const r = await snapshotNow(wb, await slotDirs(ctx()), slot); changed('saves'); return r }))
  ipc.handle('saves:restore', wrap(async (id: unknown, slot: unknown, confirm: unknown) => { const r = await restoreSnapshot(wb, await slotDirs(ctx()), id, slot, confirm === true); changed('saves'); return r }))
  ipc.handle('saves:restoreAutosave', wrap(async (id: unknown, slot: unknown, confirm: unknown) => { const r = await restoreAutosave(wb, await slotDirs(ctx()), id, slot, confirm === true); changed('saves'); return r }))
  ipc.handle('saves:deleteSnapshot', wrap(async (id: unknown) => { removeSnapshot(await slotDirs(ctx()), id); changed('saves'); return {} }))
  ipc.handle('saves:verify', wrap(async (id: unknown) => verifySnapshot(await slotDirs(ctx()), id)))
  ipc.handle('saves:check', wrap(async (which: unknown) => ({ results: await checkSlots(wb, await slotDirs(ctx()), which) })))
  ipc.handle('saves:repair', wrap(async (slot: unknown, expect: unknown, confirm: unknown) => { const r = await repairSlot(wb, await slotDirs(ctx()), slot, expect, confirm === true); changed('saves'); return r }))
  ipc.handle('saves:openFolder', wrap(async (which: unknown) => {
    const d = await slotDirs(ctx())
    const dir = which === 'snapshots' ? d.snapshotsRoot : d.savesDir
    if (which === 'snapshots') mkdirSync(dir, { recursive: true })
    if (!existsSync(dir)) throw new Error("That folder isn't there yet.")
    const err = await shell.openPath(dir)
    return err ? { success: false, message: err } : {}
  }))

  // ── co-op (coop/index.ts) ──
  registerCoopIpc(ipc, ctx0, {
    wb,
    modState: async () => {
      const m = ((await installedMods(sc, ctx())) || []).find(x => x.uid === COOPHOST_UID)
      return { installed: !!m, on: !!m?.enabled }
    },
  })

  // ── play ──
  ipc.handle('play:launch', wrap(async () => {
    if (await wb.isGameRunning().catch(() => false)) return { success: false, message: 'WorldBox is already running.' }
    await shell.openExternal(STEAM_RUN_URL)
    return {}
  }))
}

// the game closing: when Kestrel's Nest keeps the suite up to date, that's when it updates
let wasRunning = false
let poll: ReturnType<typeof setInterval> | null = null
function watchGame(ctx: CoreContext) {
  if (poll) return
  poll = setInterval(async () => {
    const { view } = await managerView(sc, ctx).catch(() => ({ view: null }))
    if (!view?.weAutoUpdate) { wasRunning = false; return }
    const running = await wb.isGameRunning().catch(() => false)
    if (wasRunning && !running) {
      const r = await autoUpdate(sc, ctx, 'game-closed')
      if (r.ran) changed('mods')
    }
    wasRunning = running
  }, 60_000)
  poll.unref?.()
}

export const worldboxMain: GameMain = {
  id: 'worldbox',
  detect: async (ctx) => {
    ctxRef = ctxRef || ctx
    const g = await wb.game()
    if (!g) return null
    const ud = await wb.userData().catch(() => null)
    const proton = wb.paths.platform === 'linux' && ud && /compatdata/.test(ud.dir)
      ? { prefix: ud.dir.split(/[\\/]pfx[\\/]/)[0] + '/pfx', userDir: ud.dir.split(/[\\/]AppData[\\/]/)[0] }
      : undefined
    return {
      dir: g.root,
      ...(g.libraryDir ? { library: g.libraryDir } : {}),
      ...(g.manifest?.buildId ? { buildId: String(g.manifest.buildId) } : {}),
      ...(proton ? { proton } : {}),
    }
  },
  configs,
  profiles,
  saves: {
    list: async (ctx) => {
      const d = await slotDirs(ctx)
      const v = await slotsView(wb, d, {})
      return v.slots.map(s => ({ id: saveIdOf(s.slot), name: `${s.name || 'Unnamed world'} (slot ${s.slot})`, sizeBytes: s.bytes, ...(s.modifiedMs ? { modifiedAt: new Date(s.modifiedMs).toISOString() } : {}) }))
    },
    snapshots: async (saveId, ctx) => {
      const slot = slotOfSaveId(saveId)
      return snapshotEntries(snapshotsRootOf(ctx.dataDir), slot).map(s => ({ id: s.id, saveId, createdAt: s.created, label: s.reason || undefined, sizeBytes: s.bytes, ...(/before restoring/i.test(s.reason) ? { undo: true } : {}) }))
    },
    snapshot: async (saveId, ctx) => {
      try { await snapshotNow(wb, await slotDirs(ctx), slotOfSaveId(saveId)); return { success: true } } catch (e) { return { success: false, message: errorText(e) } }
    },
    restore: async (saveId, snapshotId, ctx) => {
      try { await restoreSnapshot(wb, await slotDirs(ctx), snapshotId, slotOfSaveId(saveId), false); return { success: true } } catch (e) { return { success: false, message: errorText(e) } }
    },
  },
  share: {
    // a co-op invite (made on the Play tab while hosting) is a share code too: the Join dialog
    // shows what it is and hands it to the co-op screen, where the person picks a name and joins
    importLabel: (bundle) => (isCoopBundle(bundle) ? 'Go to the world' : undefined),
    importDescription: (bundle) => (isCoopBundle(bundle) ? "An invite to a friend's WorldBox world: watch it live and use god powers in it together." : undefined),
    previewImport: async (bundle) => {
      if (!isCoopBundle(bundle)) return describeBundle(bundle, 'WorldBox')
      const r = inviteFromBundle(bundle)
      if (!r.ok) throw new Error(r.error)
      return describeInvite(r.invite)
    },
    exportBundle: async (opts, ctx) => {
      const active = opts.profileId || (await profiles.active(ctx))
      if (active && active !== VANILLA) return specToBundle('worldbox', await profiles.exportSpec(active, ctx))
      const mods = (await installedMods(sc, ctx)) || []
      return specToBundle('worldbox', { name: 'My WorldBox mods', mods: mods.filter(m => m.enabled).map(m => ({ id: m.uid, name: m.name, enabled: true, source: m.workshopId ? 'workshop' as const : 'local' as const, ...(m.version ? { version: m.version } : {}), ...(m.workshopId ? { workshopId: m.workshopId } : {}) })) })
    },
    importBundle: async (bundle, ctx) => {
      if (isCoopBundle(bundle)) {
        const r = await inviteFromCode(await encodeShareCode(bundle))
        if (!r.ok) return { success: false, message: r.error }
        setPendingInvite(r.code, r.invite)
        return { success: true, title: `${r.invite.host}'s world`, message: 'Pick your name on the Play tab and join.' }
      }
      const s = bundleToSpec(bundle)
      if ('error' in s) return { success: false, message: s.error }
      const r = await profiles.importSpec(s.spec, ctx)
      return { success: true, ...(r.notes.length ? { message: r.notes.join(' ') } : {}) }
    },
  },
  launch: async () => ({ via: 'steam', url: STEAM_RUN_URL, args: [], warnings: [] }),
  registerIpc,
  allowedFolders: (ctx) => {
    const s = loadSettings(ctx.dataDir)
    const config: string[] = []
    // the game's data folder (mods_config) and the game's Mods folder (1.1 copies)
    const t = wb.paths.test
    if (t) config.push(t)
    else {
      if (s.userDataDir) config.push(s.userDataDir)
      config.push(...(wb.paths.platform === 'win32'
        ? [path.join(process.env.USERPROFILE || wb.paths.home, 'AppData', 'LocalLow', 'mkarpenko', 'WorldBox')]
        : [path.join(process.env.XDG_CONFIG_HOME || path.join(wb.paths.home, '.config'), 'unity3d', 'mkarpenko', 'WorldBox')]))
      if (s.gameDir) config.push(s.gameDir)
    }
    return { config, open: [...config, path.join(ctx.dataDir, 'slot-snapshots'), path.join(ctx.dataDir, 'mod-archives'), legacyBackupRoot(ctx.dataDir)] }
  },
  // co-op hosting listens in this app (not the game) on one TCP port: the core's firewall rule
  // for WorldBox lets it in on Windows, when the person asks for it on the Play tab
  firewallEntries: (ctx) => [{ program: process.execPath, ports: [], tcpPorts: [coopPort(ctx.dataDir)] }],
  diagnostics: async (ctx) => {
    const lines: string[] = []
    try {
      const o = await overview(ctx)
      lines.push(`Game: ${o.found ? 'found' : 'not found'}${o.proton ? ' (Proton)' : ''}; data folder ${o.userDataExists ? 'found' : 'not found'}; running ${o.running ? 'yes' : 'no'}`)
      lines.push(`NeoModLoader: ${o.nmlInstalled ? 'installed' : 'not installed'}; mods ${o.mods.on}/${o.mods.total} on (${o.mods.suite} suite)`)
      lines.push(`Suite updates: ${o.manager.manager}${o.manager.weAutoUpdate ? ' (Kestrel\'s Nest updates)' : ''}; WorldBox Studio ${o.studio.installed ? `installed, its updating ${o.studio.autoUpdate === false ? 'off' : 'on'}` : 'not installed'}`)
      const v = await slotsView(wb, await slotDirs(ctx), {})
      lines.push(`Worlds: ${v.slots.length}; backups ${v.usage.count}`)
      lines.push(coopDiagnostics())
      if (o.test) lines.push('Test tree in use (KESTRELS_NEST_WORLDBOX_TEST_ROOT)')
    } catch (e) { lines.push(`Couldn't read WorldBox's state: ${e instanceof Error ? e.message : e}`) }
    // co-op invite secrets and the game link's token are scrubbed from the whole report
    return { lines, secrets: coopSecrets() }
  },
  // co-op invite keys and the game link's token (WorldBox keeps no passwords)
  secretValues: () => coopSecrets({ codes: false }),
  onReady: (ctx) => {
    ctxRef = ctxRef || ctx
    setSlotsWorkerFile(path.join(__dirname, 'worldboxSlots.js'))
    // on start: undo a suite install the last run was closed in the middle of, update the suite
    // if Kestrel's Nest is in charge, and watch for the game closing
    void recoverModWork(sc, ctx).then(back => { if (back.length) changed('mods') }).catch(() => undefined)
    setTimeout(() => { void autoUpdate(sc, ctx, 'start').then(r => { if (r.ran) changed('mods') }) }, 8_000).unref?.()
    watchGame(ctx)
    modEvents.on('session-ended', e => {
      if (e.gameId !== 'worldbox') return
      void recoverModWork(sc, ctx).catch(() => undefined)
      void autoUpdate(sc, ctx, 'game-closed').then(r => { if (r.ran) changed('mods') })
    })
  },
}
