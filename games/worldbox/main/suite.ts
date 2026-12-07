// WorldBox's mods on the main side: NeoModLoader, the WorldBox Suite mods and every other NML
// mod in the game, on top of Studio's modsCore (copied). On/off is NML's own switch (the
// "disabled" flag in mod_compile_records.json). Installing and updating suite mods follows the
// "who keeps them up to date" rule (shared/manager.ts): while WorldBox Studio or the old updater
// is in charge, Kestrel's Nest only puts in mods that aren't there yet and never updates.

import path from 'path'
import { readFileSync } from 'fs'
import { readdir, rm } from 'fs/promises'
import type { CoreContext } from '../../../shared/games/types'
import { httpRequest } from '../../../core/main/net/http'
import {
  discoverMods, fetchLatestNmlRelease, installNml, readNmlStatus, nmlUpdateState, parseNmlRelease, recoverInterruptedInstalls, restoreNmlBackup, GameRunningError,
  type GameInstall, type NmlRelease,
} from '../shared/mods'
import { decideManager, type ManagerView } from '../shared/manager'
import {
  autoUpdateSuite, friendlyError, installFromBundle, modRows, modsStatus, outdatedSuiteFolders, setEnabled as coreSetEnabled,
  turnOffInGameUpdater, uninstallSuiteMod, clearBundledCache, type ModRow, type ModsDeps, type ModsStatus,
} from './studio/modsCore'
import { availablePacks, bestPack, fetchLatestPack, GITHUB_HOSTS, packMods, testFetch, type PackFetch, type SuitePack } from './packs'
import { loadSettings, saveSettings } from './state'
import { studioInfo, type StudioInfo } from './studioLink'
import type { WbHost } from './host'
import type { WbMod } from './profiles'
import { errorText } from '../../../shared/errorText'
import { trackModWork } from '../../../core/main/mods/modWork'

export interface SuiteContext {
  wb: WbHost
  userAgent: string
}

export function realFetch(userAgent: string): PackFetch {
  const headers = { 'User-Agent': userAgent, Accept: 'application/vnd.github+json' }
  return {
    json: async (url) => {
      const r = await httpRequest(url, { headers, maxBytes: 2 * 1024 * 1024, timeoutMs: 20_000, allowHosts: GITHUB_HOSTS })
      if (r.status !== 200) throw new Error(`GitHub answered ${r.status}.`)
      return JSON.parse(Buffer.from(r.body).toString('utf-8'))
    },
    bytes: async (url) => {
      const r = await httpRequest(url, { headers: { 'User-Agent': userAgent }, maxBytes: 96 * 1024 * 1024, timeoutMs: 120_000, allowHosts: GITHUB_HOSTS })
      if (r.status !== 200) throw new Error(`The download answered ${r.status}.`)
      return r.body
    },
  }
}

export function fetcherFor(sc: SuiteContext): PackFetch {
  return sc.wb.paths.test ? testFetch(sc.wb.paths.testRelease!) : realFetch(sc.userAgent)
}

export async function managerView(sc: SuiteContext, ctx: CoreContext): Promise<{ view: ManagerView; studio: StudioInfo }> {
  const studio = studioInfo(sc.wb.paths)
  const s = loadSettings(ctx.dataDir)
  const legacyTask = await sc.wb.legacyTask()
  return { view: decideManager({ studioInstalled: studio.installed, studioAutoUpdate: studio.autoUpdate, legacyTask, choice: s.manager ?? null }), studio }
}

export async function depsFor(sc: SuiteContext, ctx: CoreContext, pack?: SuitePack | null): Promise<(ModsDeps & { pack: SuitePack | null }) | null> {
  const install = await sc.wb.game()
  if (!install) return null
  const ud = await sc.wb.userData()
  const p = pack === undefined ? bestPack(sc.wb.paths, ctx.dataDir) : pack
  return {
    install,
    // no pack yet: an empty folder name keeps modsCore's listing empty
    resourcesDir: p?.dir || path.join(ctx.dataDir, 'suite-packs', '.none'),
    archiveDir: path.join(ctx.dataDir, 'mod-archives'),
    isGameRunning: () => sc.wb.isGameRunning(),
    modsConfigDir: ud.modsConfigDir,
    pack: p,
  }
}

// ── one WorldBox mod change at a time ──
// Every suite install first undoes installs an earlier run left half done (their journals in
// the staging folder), so a second install running alongside would undo the first one's files
// while it copies them; and on/off rewrites NML's records file, which installs write too.
// Installs, updates, uninstalls, on/off, NeoModLoader and that clean-up queue up.
let modQueue: Promise<unknown> = Promise.resolve()
// (listed as running from the moment it's asked for, so closing asks about a queued one too)
function modJob<T>(label: string, job: () => Promise<T>): Promise<T> {
  const before = modQueue
  const run = trackModWork(label, async () => { await before; return job() })
  modQueue = run.catch(() => undefined)
  return run
}

// Undo suite installs the app was closed in the middle of, and drop NeoModLoader downloads it
// never moved into place. On start and when the game closes; never while WorldBox runs (it
// has the mods open). The next install would do the same, but a half-swapped mod shouldn't
// wait for one. Returns the mod folders put back.
export async function recoverModWork(sc: SuiteContext, ctx: CoreContext): Promise<string[]> {
  const d = await depsFor(sc, ctx)
  if (!d || await d.isGameRunning().catch(() => true)) return []
  return modJob('WorldBox: finishing an earlier mod change', async () => {
    const back = await recoverInterruptedInstalls(d.install)
    const stem = `${path.basename(d.install.nmlDll)}.download-`
    const left = await readdir(d.install.nativeModsDir).catch(() => [] as string[])
    for (const f of left) if (f.startsWith(stem)) await rm(path.join(d.install.nativeModsDir, f), { force: true }).catch(() => undefined)
    if (back.length) ctx.log.warn(`worldbox: put back mods an unfinished install left half done: ${back.join(', ')}`)
    return back
  })
}

// ── NeoModLoader ──

let nmlRelease: { at: number; release: NmlRelease | null; error?: string } | null = null
async function latestNml(sc: SuiteContext, force = false): Promise<{ release: NmlRelease | null; error?: string }> {
  if (sc.wb.paths.test) {
    // the test tree's release, when it has one
    try {
      const raw = JSON.parse(readFileSync(path.join(sc.wb.paths.testRelease!, 'nml-release.json'), 'utf-8'))
      return { release: parseNmlRelease(raw) }
    } catch { return { release: null, error: 'No NeoModLoader release in the test tree.' } }
  }
  if (!force && nmlRelease && Date.now() - nmlRelease.at < 30 * 60_000) return nmlRelease
  try {
    const f = realFetch(sc.userAgent)
    const release = await fetchLatestNmlRelease(url => f.json(url))
    nmlRelease = { at: Date.now(), release }
  } catch (e) {
    nmlRelease = { at: Date.now(), release: null, error: errorText(e) }
  }
  return nmlRelease
}

export async function installOrUpdateNml(sc: SuiteContext, ctx: CoreContext) {
  const d = await depsFor(sc, ctx)
  if (!d) throw new Error("WorldBox wasn't found. Pick its folder on the Play tab.")
  const { release, error } = await latestNml(sc, true)
  if (!release) throw new Error(`NeoModLoader's release page couldn't be read${error ? `: ${error}` : ''}.`)
  const f = fetcherFor(sc)
  const r = await modJob('WorldBox: NeoModLoader', () => installNml({ install: d.install, release, fetchBytes: async (u) => Buffer.from(await f.bytes(u)), isGameRunning: d.isGameRunning }))
  return { version: release.version, ...r }
}

export async function undoNml(sc: SuiteContext, ctx: CoreContext) {
  const d = await depsFor(sc, ctx)
  if (!d) throw new Error("WorldBox wasn't found.")
  if (!(await modJob('WorldBox: NeoModLoader', () => restoreNmlBackup(d.install, d.isGameRunning)))) throw new Error('There is no earlier NeoModLoader to go back to.')
}

// ── the Mods tab's state ──

export interface ModsView {
  found: boolean
  gameDir: string | null
  running: boolean
  status: ModsStatus | null
  rows: ModRow[]
  manager: ManagerView
  studio: StudioInfo
  pack: SuitePack | null
  packs: SuitePack[]
  lastAutoUpdate?: number
}

export async function modsView(sc: SuiteContext, ctx: CoreContext, opts: { checkNml?: boolean } = {}): Promise<ModsView> {
  const { view, studio } = await managerView(sc, ctx)
  const d = await depsFor(sc, ctx)
  const packs = availablePacks(sc.wb.paths, ctx.dataDir)
  const base = { manager: view, studio, packs, pack: d?.pack ?? packs[0] ?? null, lastAutoUpdate: loadSettings(ctx.dataDir).lastAutoUpdate }
  if (!d) return { ...base, found: false, gameDir: null, running: false, status: null, rows: [] }
  const nml = opts.checkNml ? await latestNml(sc) : { release: null }
  const status = await modsStatus(d, { release: nml.release, ...(('error' in nml && nml.error) ? { releaseError: nml.error } : {}), diag: null })
  const rows = await modRows(await discoverMods(d.install), await packMods(d.pack))
  return { ...base, found: true, gameDir: d.install.root, running: await d.isGameRunning(), status, rows }
}

// every mod NML would load, for the profiles
export async function installedMods(sc: SuiteContext, ctx: CoreContext): Promise<WbMod[] | null> {
  const d = await depsFor(sc, ctx)
  if (!d) return null
  const inv = await discoverMods(d.install)
  const suite = new Set((await packMods(d.pack)).map(b => b.decl.uid))
  const out: WbMod[] = []
  for (const m of inv.mods) {
    if (m.error || m.shadowedBy || m.source === 'legacy-disabled') continue
    if (out.some(x => x.uid === m.uid)) continue
    out.push({
      uid: m.uid, name: m.decl?.name || m.folder, enabled: m.enabled, suite: m.isSuite || suite.has(m.uid),
      ...(m.decl?.version ? { version: m.decl.version } : {}), ...(m.workshopId ? { workshopId: m.workshopId } : {}),
      requires: m.decl?.dependencies ?? [],
    })
  }
  return out
}

// on/off for many mods at once, exactly: these on, the rest off (a profile switch)
export async function applyEnabledSet(sc: SuiteContext, ctx: CoreContext, on: Set<string>) {
  const d = await depsFor(sc, ctx)
  if (!d) throw new Error("WorldBox wasn't found, so its mods can't be switched.")
  const mods = (await installedMods(sc, ctx)) || []
  const changes = mods.filter(m => m.enabled !== on.has(m.uid)).map(m => ({ uid: m.uid, enabled: on.has(m.uid) }))
  if (!changes.length) return
  const r = await modJob('WorldBox: switching mods', () => coreSetEnabled(d, changes))
  if (!r.success) throw new Error(r.message || "The mods couldn't be switched.")
}

export async function setEnabled(sc: SuiteContext, ctx: CoreContext, changes: Array<{ uid: string; enabled: boolean }>) {
  const d = await depsFor(sc, ctx)
  if (!d) throw new Error("WorldBox wasn't found.")
  return modJob('WorldBox: switching mods', () => coreSetEnabled(d, changes))
}

// Installing suite mods. Fresh installs are always fine (nobody else is putting them in);
// updating copies that are there needs Kestrel's Nest to be in charge
export async function installSuite(sc: SuiteContext, ctx: CoreContext, folders: string[], opts: { update?: boolean } = {}) {
  const d = await depsFor(sc, ctx)
  if (!d) throw new Error("WorldBox wasn't found. Pick its folder on the Play tab.")
  if (!d.pack) throw new Error('There is no copy of the suite mods yet. Press "Get the suite mods" first.')
  const { view } = await managerView(sc, ctx)
  const inv = await discoverMods(d.install)
  const bundled = await packMods(d.pack)
  const there = (f: string) => { const b = bundled.find(x => x.folder === f); return !!b && inv.mods.some(m => m.uid === b.decl.uid && (m.source === 'mods' || m.source === 'legacy-disabled')) }
  const updates = folders.filter(there)
  if (updates.length && !view.weMayUpdate) throw new Error(`${view.headline}. Kestrel's Nest doesn't update them while that's so.`)
  const out = await modJob('WorldBox: suite mods', () => installFromBundle(d, folders))
  if (opts.update || out.some(o => o.ok)) {
    // the in-game updater has to be off once an app keeps them up to date
    if (view.manager === 'kestrels-nest') await turnOffInGameUpdater(d.install, d.isGameRunning, d.modsConfigDir).catch(() => false)
    const s = loadSettings(ctx.dataDir)
    const back = bundled.filter(b => folders.includes(b.folder)).map(b => b.decl.uid)
    if (back.some(u => s.uninstalledSuite.includes(u))) saveSettings(ctx.dataDir, { uninstalledSuite: s.uninstalledSuite.filter(u => !back.includes(u)) })
  }
  return out
}

export async function installSuiteByUid(sc: SuiteContext, ctx: CoreContext, uids: string[]) {
  const d = await depsFor(sc, ctx)
  const bundled = await packMods(d?.pack ?? null)
  const folders = bundled.filter(b => uids.includes(b.decl.uid)).map(b => b.folder)
  const out = folders.length ? await installSuite(sc, ctx, folders).catch(() => [] as Awaited<ReturnType<typeof installSuite>>) : []
  const okUids = bundled.filter(b => out.some(o => o.ok && o.folder === b.folder)).map(b => b.decl.uid)
  return { installed: okUids, failed: uids.filter(u => !okUids.includes(u)) }
}

export async function updateSuite(sc: SuiteContext, ctx: CoreContext) {
  const d = await depsFor(sc, ctx)
  if (!d) throw new Error("WorldBox wasn't found.")
  const folders = await outdatedSuiteFolders(d)
  if (!folders.length) return []
  return installSuite(sc, ctx, folders, { update: true })
}

export async function uninstallSuite(sc: SuiteContext, ctx: CoreContext, uid: string) {
  const d = await depsFor(sc, ctx)
  if (!d) throw new Error("WorldBox wasn't found.")
  const r = await modJob('WorldBox: suite mods', () => uninstallSuiteMod(d, uid))
  if (r.success) {
    const s = loadSettings(ctx.dataDir)
    if (!s.uninstalledSuite.includes(uid)) saveSettings(ctx.dataDir, { uninstalledSuite: [...s.uninstalledSuite, uid] })
  }
  return r
}

// Get the newest suite from its GitHub release (or the test tree's)
export async function getLatestPack(sc: SuiteContext, ctx: CoreContext) {
  const r = await fetchLatestPack(ctx.dataDir, fetcherFor(sc))
  clearBundledCache()
  return r
}

// ── updating by itself: only when Kestrel's Nest is in charge ──

let autoRunning = false
export async function autoUpdate(sc: SuiteContext, ctx: CoreContext, why: 'start' | 'game-closed' | 'now'): Promise<{ ran: boolean; note: string; updated?: string[]; installed?: string[] }> {
  if (autoRunning) return { ran: false, note: 'Already updating.' }
  const { view } = await managerView(sc, ctx)
  if (!view.weAutoUpdate) return { ran: false, note: view.headline }
  autoRunning = true
  try {
    const d0 = await depsFor(sc, ctx)
    if (!d0) return { ran: false, note: "WorldBox wasn't found." }
    if (await d0.isGameRunning()) return { ran: false, note: 'WorldBox is running: the suite is updated after it closes.' }
    // a newer release (at most every few hours on start; always when asked)
    const s = loadSettings(ctx.dataDir)
    if (why !== 'start' || !s.lastAutoUpdate || Date.now() - s.lastAutoUpdate > 4 * 3600_000) {
      await getLatestPack(sc, ctx)
        .then(r => { if (r.source) ctx.log.info(`worldbox: suite ${r.source.tag} downloaded (${r.source.from === 'asset' ? `${r.source.file}, ${r.source.signed ? 'signed by the publisher, ' : ''}sha256 checked` : 'source zip, an older release without a checksum'})`) })
        .catch(e => ctx.log.warn(`worldbox: suite release check failed: ${e instanceof Error ? e.message : e}`))
    }
    const d = await depsFor(sc, ctx)
    if (!d?.pack) return { ran: false, note: 'There is no copy of the suite mods to update from yet.' }
    const r = await modJob('WorldBox: suite mods', () => autoUpdateSuite(d, { uninstalled: loadSettings(ctx.dataDir).uninstalledSuite }))
    saveSettings(ctx.dataDir, { lastAutoUpdate: Date.now() })
    if (r.updated.length || r.installed.length) ctx.log.info(`worldbox: suite updated (${why}): ${[...r.updated, ...r.installed].join(', ')}`)
    return { ran: true, note: r.skipped || 'Up to date.', updated: r.updated, installed: r.installed }
  } catch (e) {
    if (e instanceof GameRunningError) return { ran: false, note: 'WorldBox is running.' }
    return { ran: false, note: friendlyError(e) }
  } finally {
    autoRunning = false
  }
}

// Hand the suite mods to Kestrel's Nest (or back to Studio). Taking over only starts updating
// once Studio's own switch is off (we never change Studio's files)
export async function setManager(sc: SuiteContext, ctx: CoreContext, who: 'kestrels-nest' | 'studio') {
  saveSettings(ctx.dataDir, { manager: who })
  const { view } = await managerView(sc, ctx)
  if (who === 'kestrels-nest' && view.manager === 'kestrels-nest') {
    const d = await depsFor(sc, ctx)
    if (d) await turnOffInGameUpdater(d.install, d.isGameRunning, d.modsConfigDir).catch(() => false)
  }
  return view
}

export async function nmlSummary(install: GameInstall | null) {
  if (!install) return null
  const s = await readNmlStatus(install)
  return { installed: s.installed, version: s.version, state: nmlUpdateState(s, null) }
}
