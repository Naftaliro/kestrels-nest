// What the Mods, Diagnostics and Home pages need, built on shared/mods. No Electron in here so
// the tests can run it against fake game folders; mods.ts is the IPC glue around it.

import { promises as fs } from 'fs'
import path from 'path'
import { errorText } from '../../../../shared/errorText'
import {
  analyzePlayerLog, dependencyProblems, dependents, discoverMods, fetchLatestNmlRelease,
  formatDiagnosticReport, GameRunningError, LinkedModError, installNml, installSuiteMod, listBundledMods,
  migrateLegacyDisabled, MANAGED_ITEMS, nmlUpdateState, parseConfigJson, parseLenientJson,
  planProfile, readConfigSchemas, readModConfig, readNmlStatus, recoverInterruptedInstalls,
  removeSuiteModFiles, serializeConfigJson, setModsEnabled, suiteState, writeModConfig,
  dataWritePath, migrated, modDataLocation, resolveDataFile, type ModDataLocation,
  type BundledMod, type ConfigSchema, type Diagnostics, type FetchBytes, type FetchJson,
  type FoundMod, type GameInstall, type IsGameRunning, type ModInventory, type ModProfile,
  type NmlRelease, type NmlStatus, type NmlUpdateState, type ProfilesState, type SuiteModState,
  type UserDataPaths,
} from '../../shared/mods'

export interface ModsDeps {
  install: GameInstall
  /** folder holding the bundled mods/ and expansions/ */
  resourcesDir: string
  /** where an uninstalled mod's player files are kept */
  archiveDir: string
  isGameRunning: IsGameRunning
  /**
   * The game's <persistentDataPath>/mods_config: each suite mod keeps its settings and saved data
   * in mods_config/<UID>/ (1.2+). Unset: everything is read and written in the mod folder (1.1).
   */
  modsConfigDir?: string
}

/** Where a mod's settings and saved data are for these deps. */
export function dataLocation(deps: Pick<ModsDeps, 'modsConfigDir'>, mod: Pick<FoundMod, 'uid' | 'declDir'>): ModDataLocation {
  return modDataLocation(mod, deps.modsConfigDir)
}

/** Plain words for where a copy of a mod comes from. */
export function sourceLabel(m: Pick<FoundMod, 'source' | 'workshopId'>): string {
  switch (m.source) {
    case 'workshop': return m.workshopId ? `Steam Workshop (item ${m.workshopId})` : 'Steam Workshop'
    case 'native': return 'StreamingAssets/mods'
    case 'legacy-disabled': return 'Mods_Disabled (old Studio)'
    default: return 'Mods folder'
  }
}

// ---------- friendly results ----------

export interface OpResult { success: boolean; message?: string }

export function friendlyError(e: unknown): string {
  if (e instanceof GameRunningError) return 'WorldBox is running. Close it first, then try again.'
  const err = e as NodeJS.ErrnoException
  if (err?.code === 'EPERM' || err?.code === 'EACCES' || err?.code === 'EBUSY') {
    return "A mod file is in use or can't be changed. Close WorldBox (and anything else using the game folder) and try again."
  }
  if (err?.code === 'ENOSPC') return 'The drive is full.'
  return errorText(e)
}

// ---------- bundled packs (cached: they only change with an app update) ----------

let bundledCache: { dir: string; mods: BundledMod[] } | null = null

export async function bundledMods(resourcesDir: string): Promise<BundledMod[]> {
  if (bundledCache?.dir === resourcesDir) return bundledCache.mods
  const mods = await listBundledMods(resourcesDir)
  bundledCache = { dir: resourcesDir, mods }
  return mods
}

export function clearBundledCache(): void { bundledCache = null; schemaCache.clear() }

// ---------- status for Home and the setup card ----------

export interface SuiteRow {
  folder: string
  uid: string
  name: string
  tier: 'core' | 'expansion'
  bundledVersion: string
  installed: boolean
  enabled: boolean
  outdated: boolean
  /** still in the old Mods_Disabled folder */
  legacyDisabled: boolean
  /** a symlink/junction to another folder: the app never updates it */
  linked: boolean
  /** where the copy that counts comes from */
  source?: FoundMod['source']
  /** the only copy is from the Steam Workshop: Steam updates it, the app leaves it alone */
  workshopOnly: boolean
  /** there's (also) a Steam Workshop copy */
  hasWorkshopCopy: boolean
}

export type ExperimentalState = 'on' | 'off' | 'unknown'

export interface ModsStatus {
  nml: NmlStatus & { updateState: NmlUpdateState; latestVersion?: string; checkError?: string }
  suite: SuiteRow[]
  coreInstalled: number
  coreTotal: number
  outdated: number
  missingCore: number
  legacyDisabled: string[]
  experimental: ExperimentalState
  needsSetup: boolean
}

export function suiteRows(states: SuiteModState[]): SuiteRow[] {
  return states.map(s => ({
    folder: s.bundled.folder,
    uid: s.bundled.decl.uid,
    name: s.bundled.decl.name,
    tier: s.bundled.tier,
    bundledVersion: s.bundled.decl.version,
    installed: !!s.installed,
    enabled: !!s.installed?.enabled,
    outdated: s.outdated,
    legacyDisabled: s.installed?.source === 'legacy-disabled',
    linked: !!s.installed?.linked,
    source: s.installed?.source,
    workshopOnly: s.installed?.source === 'workshop',
    hasWorkshopCopy: s.workshopCopies.length > 0,
  }))
}

/**
 * Experimental Mode can't be read (it's in the game's encrypted settings), so it's inferred:
 * NML only runs with it on. A log written after NML was installed that doesn't show NML
 * starting means it's off.
 */
export function experimentalState(diag: Pick<Diagnostics, 'found' | 'modifiedAt' | 'nml'>, nml: Pick<NmlStatus, 'installed'>, nmlInstalledAt?: number): ExperimentalState {
  if (!diag.found) return 'unknown'
  if (diag.nml.running) return 'on'
  if (!nml.installed) return 'unknown'
  if (nmlInstalledAt !== undefined && diag.modifiedAt !== undefined && diag.modifiedAt > nmlInstalledAt + 5000) return 'off'
  return 'unknown'
}

export async function legacyDisabledFolders(install: GameInstall): Promise<string[]> {
  try {
    return (await fs.readdir(install.legacyDisabledDir, { withFileTypes: true })).filter(e => e.isDirectory()).map(e => e.name)
  } catch { return [] }
}

export async function modsStatus(deps: ModsDeps, opts: { release: NmlRelease | null; releaseError?: string; diag: Diagnostics | null }): Promise<ModsStatus> {
  const bundled = await bundledMods(deps.resourcesDir)
  const inv = await discoverMods(deps.install)
  const rows = suiteRows(await suiteState(inv, bundled))
  const nml = await readNmlStatus(deps.install)
  let nmlInstalledAt: number | undefined
  try { nmlInstalledAt = (await fs.stat(nml.path)).mtimeMs } catch { /* not installed */ }
  const core = rows.filter(r => r.tier === 'core')
  const missingCore = core.filter(r => !r.installed).length
  const legacyDisabled = await legacyDisabledFolders(deps.install)
  return {
    nml: { ...nml, updateState: nmlUpdateState(nml, opts.release), latestVersion: opts.release?.version, checkError: opts.releaseError },
    suite: rows,
    coreInstalled: core.length - missingCore,
    coreTotal: core.length,
    outdated: rows.filter(r => r.installed && r.outdated && !r.linked && !r.workshopOnly).length,
    missingCore,
    legacyDisabled,
    experimental: opts.diag ? experimentalState(opts.diag, nml, nmlInstalledAt) : 'unknown',
    needsSetup: !nml.installed || missingCore > 0 || legacyDisabled.length > 0,
  }
}

// ---------- the mod list ----------

export interface ModRow {
  uid: string
  name: string
  author: string
  version: string
  description: string
  folder: string
  path: string
  source: FoundMod['source']
  enabled: boolean
  isSuite: boolean
  tier?: 'core' | 'expansion'
  outdated: boolean
  shadowedBy?: string
  error?: string
  workshopId?: string
  /** plain-language problems: missing/disabled dependencies, conflicts, duplicates */
  problems: string[]
  /** mods that need this one (switching it off breaks them) */
  neededBy: string[]
  hasSettings: boolean
  icon?: string
  /** where this copy comes from, in plain words */
  sourceLabel: string
  /** good-to-know lines (not problems), e.g. about a Workshop copy */
  notes: string[]
}

const MAX_ICON_BYTES = 256 * 1024

async function iconDataUrl(m: FoundMod): Promise<string | undefined> {
  const rel = m.decl?.iconPath || 'icon.png'
  const p = path.resolve(m.declDir, rel)
  if (!p.startsWith(path.resolve(m.declDir)) || !/\.png$/i.test(p)) return undefined
  try {
    const st = await fs.stat(p)
    if (!st.isFile() || st.size > MAX_ICON_BYTES) return undefined
    return `data:image/png;base64,${(await fs.readFile(p)).toString('base64')}`
  } catch { return undefined }
}

export async function modRows(inv: ModInventory, bundled: BundledMod[], withIcons = true): Promise<ModRow[]> {
  const states = await suiteState(inv, bundled)
  const live = inv.mods.filter(m => !m.error && !m.shadowedBy && m.source !== 'legacy-disabled')
  const enabled = new Set(live.filter(m => m.enabled).map(m => m.uid))
  const problems = dependencyProblems(inv.mods, enabled)
  const nameOf = (uid: string) => inv.mods.find(m => m.uid === uid)?.decl?.name ?? uid
  const schemaFolders = new Set<string>()
  for (const b of bundled) if ((await configSchemasFor(b)).length) schemaFolders.add(b.decl.uid)

  const rows: ModRow[] = []
  for (const m of inv.mods) {
    const b = bundled.find(x => x.decl.uid === m.uid)
    const state = states.find(s => s.installed === m)
    const mine = problems.filter(p => p.uid === m.uid).map(p =>
      p.kind === 'missing' ? `Needs ${nameOf(p.other)}, which isn't installed`
        : p.kind === 'disabled' ? `Needs ${nameOf(p.other)}, which is off`
          : `Can't run together with ${nameOf(p.other)}`)
    const notes: string[] = []
    const otherCopies = inv.mods.filter(o => o !== m && o.uid === m.uid && !o.error && o.source !== 'legacy-disabled')
    if (m.shadowedBy && m.source === 'workshop') {
      notes.push('Your Steam Workshop copy. NeoModLoader loads the copy in the Mods folder instead (it always prefers that one); remove that copy to use this one.')
    } else if (m.shadowedBy) mine.push('Another copy of this mod is loaded instead (duplicate)')
    if (!m.shadowedBy && m.source !== 'workshop' && otherCopies.some(o => o.source === 'workshop')) {
      notes.push(b ? 'Also subscribed on the Steam Workshop. This copy (from the app) is the one that loads; the app keeps it up to date.' : 'Also subscribed on the Steam Workshop. This copy is the one that loads.')
    }
    if (!m.shadowedBy && m.source === 'workshop' && b) notes.push('From the Steam Workshop: Steam keeps it up to date. Its settings live in WorldBox\'s data folder, so they stay if you switch to the app\'s copy.')
    if (m.source === 'legacy-disabled') mine.push('Switched off the old way (Mods_Disabled). Setup moves it back.')
    if (m.linked) mine.push('Linked to a folder outside the game (a developer setup). The app switches it on and off but never updates or removes it.')
    rows.push({
      uid: m.uid,
      name: m.decl?.name || m.folder,
      author: m.decl?.author || '',
      version: m.decl?.version || '',
      description: m.decl?.description || '',
      folder: m.folder,
      path: m.path,
      source: m.source,
      enabled: m.enabled,
      isSuite: m.isSuite || !!b,
      tier: b?.tier,
      outdated: !!state?.outdated && !m.linked,
      shadowedBy: m.shadowedBy,
      error: m.error,
      workshopId: m.workshopId,
      problems: mine,
      neededBy: m.enabled ? dependents(inv.mods, m.uid).filter(u => enabled.has(u)).map(nameOf) : [],
      hasSettings: schemaFolders.has(m.uid) && !m.shadowedBy && (m.source === 'mods' || m.source === 'legacy-disabled' || m.source === 'workshop'),
      icon: withIcons ? await iconDataUrl(m) : undefined,
      sourceLabel: sourceLabel(m),
      notes,
    })
  }
  // suite first (core, then expansion), then the rest by name
  const rank = (r: ModRow) => (r.isSuite ? (r.tier === 'expansion' ? 1 : 0) : 2)
  return rows.sort((a, b) => rank(a) - rank(b) || a.name.localeCompare(b.name))
}

// ---------- on/off ----------

export async function setEnabled(deps: ModsDeps, changes: { uid: string; enabled: boolean }[]): Promise<OpResult & { changed?: string[] }> {
  try {
    const res = await setModsEnabled(deps.install, changes, deps.isGameRunning)
    if (res.notFound.length) return { success: res.changed.length > 0, changed: res.changed, message: `Couldn't find ${res.notFound.join(', ')}.` }
    return { success: true, changed: res.changed }
  } catch (e) {
    return { success: false, message: friendlyError(e) }
  }
}

// ---------- the in-game updater ----------

export const SUITEHUB_CONFIG = 'suitehub_config.json'

/**
 * SuiteHub has its own updater that downloads the repo's main branch from inside the game.
 * Once the app keeps the mods up to date, that one has to be off, or the two would keep
 * swapping each other's files. It has a switch in suitehub_config.json.
 */
export async function turnOffInGameUpdater(install: GameInstall, isGameRunning: IsGameRunning, modsConfigDir?: string): Promise<boolean> {
  if (await isGameRunning()) throw new GameRunningError()
  const inv = await discoverMods(install)
  const hub = inv.mods.find(m => m.isSuite && /SUITEHUB$/.test(m.uid) && m.source === 'mods' && !m.shadowedBy)
  if (!hub) return false
  const loc = modDataLocation(hub, modsConfigDir)
  const current = (await resolveDataFile(loc, SUITEHUB_CONFIG)).path
  let values: Record<string, unknown> = {}
  let floatKeys = new Set<string>()
  try {
    const doc = parseConfigJson(await fs.readFile(current, 'utf8'))
    values = doc.values
    floatKeys = doc.floatKeys
  } catch { /* new file */ }
  if (values.AutoUpdateMods === false) return false
  values.AutoUpdateMods = false
  const p = await dataWritePath(loc, SUITEHUB_CONFIG)
  const tmp = `${p}.tmp-${process.pid}`
  await fs.writeFile(tmp, serializeConfigJson(values, floatKeys), 'utf8')
  await fs.rename(tmp, p)
  return true
}

// ---------- installing ----------

export interface InstallOutcome { folder: string; ok: boolean; fresh?: boolean; message?: string }

/**
 * Install or update suite mods from the bundle. Fresh installs are switched on (unless
 * `enableFresh` is false); existing ones keep their on/off state.
 */
export async function installFromBundle(deps: ModsDeps, folders: string[], opts: { enableFresh?: boolean } = {}): Promise<InstallOutcome[]> {
  const bundled = await bundledMods(deps.resourcesDir)
  const out: InstallOutcome[] = []
  for (const folder of folders) {
    const b = bundled.find(x => x.folder === folder)
    if (!b) { out.push({ folder, ok: false, message: 'Not part of this version of the app' }); continue }
    try {
      const inv = await discoverMods(deps.install)
      const already = inv.mods.some(m => m.uid === b.decl.uid && (m.source === 'mods' || m.source === 'legacy-disabled'))
      const res = await installSuiteMod({
        install: deps.install,
        bundled: b,
        isGameRunning: deps.isGameRunning,
        enable: already ? undefined : opts.enableFresh !== false,
      })
      out.push({ folder, ok: true, fresh: res.fresh })
    } catch (e) {
      out.push({ folder, ok: false, message: friendlyError(e) })
      if (e instanceof GameRunningError) break
    }
  }
  return out
}

/** Folders that an "Update suite mods" press would touch: installed ones whose files differ. */
export async function outdatedSuiteFolders(deps: ModsDeps): Promise<string[]> {
  const bundled = await bundledMods(deps.resourcesDir)
  const rows = suiteRows(await suiteState(await discoverMods(deps.install), bundled))
  return rows.filter(r => r.installed && r.outdated && !r.linked && !r.workshopOnly).map(r => r.folder)
}

// ---------- first-run setup ----------

export type StepStatus = 'done' | 'skipped' | 'failed'
export interface SetupStep { id: 'nml' | 'migrate' | 'suite' | 'updater'; label: string; status: StepStatus; detail?: string }
export interface SetupResult { success: boolean; steps: SetupStep[]; message?: string }

export async function runSetup(deps: ModsDeps & { fetchJson: FetchJson; fetchBytes: FetchBytes; skipFolders?: string[] }, progress: (label: string) => void = () => {}): Promise<SetupResult> {
  if (await deps.isGameRunning()) return { success: false, steps: [], message: 'WorldBox is running. Close it first, then press Set up again.' }
  const steps: SetupStep[] = []
  await recoverInterruptedInstalls(deps.install).catch(() => [])

  // 1. NeoModLoader
  progress('Checking NeoModLoader...')
  try {
    const status = await readNmlStatus(deps.install)
    let release: NmlRelease | null = null
    let releaseError = ''
    try { release = await fetchLatestNmlRelease(deps.fetchJson) } catch (e) { releaseError = friendlyError(e) }
    const state = nmlUpdateState(status, release)
    if (status.memloadVariant) steps.push({ id: 'nml', label: 'NeoModLoader', status: 'skipped', detail: `The memload version is installed (${status.version ?? '?'}); left as it is` })
    else if (state === 'up-to-date') steps.push({ id: 'nml', label: 'NeoModLoader', status: 'skipped', detail: `Already up to date (${status.version ?? 'installed'})` })
    else if (!release) {
      steps.push(status.installed
        ? { id: 'nml', label: 'NeoModLoader', status: 'skipped', detail: `Installed (${status.version ?? '?'}); couldn't check for a newer one: ${releaseError}` }
        : { id: 'nml', label: 'NeoModLoader', status: 'failed', detail: `Couldn't download it: ${releaseError}` })
    } else {
      progress(status.installed ? `Updating NeoModLoader to ${release.version}...` : `Downloading NeoModLoader ${release.version}...`)
      const res = await installNml({ install: deps.install, release, fetchBytes: deps.fetchBytes, isGameRunning: deps.isGameRunning })
      steps.push({ id: 'nml', label: 'NeoModLoader', status: res.installed ? 'done' : 'failed', detail: res.message })
    }
  } catch (e) {
    steps.push({ id: 'nml', label: 'NeoModLoader', status: 'failed', detail: friendlyError(e) })
  }

  // 2. Mods_Disabled from the old Studio -> NML's own switch
  progress('Tidying up old mod folders...')
  try {
    const mig = await migrateLegacyDisabled(deps.install, deps.isGameRunning)
    steps.push(mig.moved.length || mig.conflicts.length
      ? { id: 'migrate', label: 'Old switched-off mods', status: 'done', detail: [mig.moved.length ? `Moved back (still off): ${mig.moved.join(', ')}` : '', mig.conflicts.length ? `Left in Mods_Disabled (a copy is already in Mods): ${mig.conflicts.join(', ')}` : ''].filter(Boolean).join('. ') }
      : { id: 'migrate', label: 'Old switched-off mods', status: 'skipped', detail: 'Nothing to move' })
  } catch (e) {
    steps.push({ id: 'migrate', label: 'Old switched-off mods', status: 'failed', detail: friendlyError(e) })
  }

  // 3. The suite: every core mod, plus ModernAge if it was already installed
  progress('Installing the WorldBox Suite mods...')
  const bundled = await bundledMods(deps.resourcesDir)
  const inv = await discoverMods(deps.install)
  const installedUids = new Set(inv.mods.filter(m => m.source === 'mods' || m.source === 'legacy-disabled').map(m => m.uid))
  // a mod the player only has from the Steam Workshop stays Steam's: a copy in Mods would win
  // over it (NML prefers Mods) and stop the Workshop updates from reaching the game
  const workshopUids = new Set(inv.mods.filter(m => m.source === 'workshop' && !m.error).map(m => m.uid))
  const skip = new Set(deps.skipFolders ?? [])
  const fromWorkshop = bundled.filter(b => workshopUids.has(b.decl.uid) && !installedUids.has(b.decl.uid)).map(b => b.folder)
  const folders = bundled.filter(b => ((b.tier === 'core' && !skip.has(b.folder)) || installedUids.has(b.decl.uid)) && !fromWorkshop.includes(b.folder)).map(b => b.folder)
  const results = await installFromBundle(deps, folders)
  const failed = results.filter(r => !r.ok)
  const fresh = results.filter(r => r.ok && r.fresh).map(r => r.folder)
  steps.push({
    id: 'suite',
    label: 'WorldBox Suite mods',
    status: failed.length ? 'failed' : 'done',
    detail: failed.length
      ? failed.map(f => `${f.folder}: ${f.message}`).join('; ')
      : `${results.length} mods ready${fresh.length ? ` (new: ${fresh.join(', ')})` : ''}${fromWorkshop.length ? `; from the Steam Workshop, left to Steam: ${fromWorkshop.join(', ')}` : ''}`,
  })

  // 4. The app keeps them current from now on
  try {
    const changed = await turnOffInGameUpdater(deps.install, deps.isGameRunning, deps.modsConfigDir)
    steps.push({ id: 'updater', label: 'Updates', status: changed ? 'done' : 'skipped', detail: changed ? 'The app keeps the mods up to date now (the in-game updater is off)' : 'Already handled by the app' })
  } catch (e) {
    steps.push({ id: 'updater', label: 'Updates', status: 'failed', detail: friendlyError(e) })
  }

  const ok = steps.every(s => s.status !== 'failed')
  return { success: ok, steps, message: ok ? undefined : 'Some steps need another try.' }
}

// ---------- automatic suite updates after the app updates ----------

export interface AutoUpdateResult { updated: string[]; installed: string[]; skipped?: string; failed: InstallOutcome[] }

/**
 * Bring installed suite mods up to the bundled version, and add core mods a newer app ships
 * (unless the player uninstalled them). Only when the suite was set up (SuiteHub is in Mods).
 */
export async function autoUpdateSuite(deps: ModsDeps, opts: { uninstalled: string[] }): Promise<AutoUpdateResult> {
  const res: AutoUpdateResult = { updated: [], installed: [], failed: [] }
  if (await deps.isGameRunning()) return { ...res, skipped: 'game running' }
  const bundled = await bundledMods(deps.resourcesDir)
  const rows = suiteRows(await suiteState(await discoverMods(deps.install), bundled))
  const hub = rows.find(r => /SUITEHUB$/.test(r.uid))
  // the app's own copies are always kept current; Workshop copies are Steam's to update
  const update = rows.filter(r => r.installed && !r.legacyDisabled && !r.linked && !r.workshopOnly && r.outdated).map(r => r.folder)
  if (!hub?.installed || hub.legacyDisabled || hub.workshopOnly) {
    // not set up through the app (nothing, or the suite from the Steam Workshop): don't add mods
    // the player didn't choose, but still update ones the app installed
    if (!update.length) return { ...res, skipped: hub?.workshopOnly ? 'suite from the Steam Workshop' : 'suite not set up' }
    const out = await installFromBundle(deps, update)
    for (const o of out) (o.ok ? res.updated.push(o.folder) : res.failed.push(o))
    return { ...res, skipped: hub?.workshopOnly ? 'suite from the Steam Workshop' : 'suite not set up' }
  }
  const add = rows.filter(r => r.tier === 'core' && !r.installed && !opts.uninstalled.includes(r.uid)).map(r => r.folder)
  if (!update.length && !add.length) return res
  const out = await installFromBundle(deps, [...update, ...add])
  for (const o of out) {
    if (!o.ok) res.failed.push(o)
    else if (add.includes(o.folder)) res.installed.push(o.folder)
    else res.updated.push(o.folder)
  }
  await turnOffInGameUpdater(deps.install, deps.isGameRunning, deps.modsConfigDir).catch(() => false)
  return res
}

// ---------- uninstalling a suite mod ----------

function stamp(d = new Date()): string {
  return d.toISOString().replace(/[:.]/g, '-').replace('T', '_').slice(0, 19)
}

/**
 * Keep the player's own files (settings, chronicles, portal queue) in the app's archive
 * folder, then remove the mod folder completely.
 */
export async function uninstallSuiteMod(deps: ModsDeps, uid: string): Promise<OpResult & { archivedTo?: string }> {
  try {
    if (await deps.isGameRunning()) throw new GameRunningError()
    const bundled = await bundledMods(deps.resourcesDir)
    const inv = await discoverMods(deps.install)
    const mod = inv.mods.find(m => m.uid === uid && (m.source === 'mods' || m.source === 'legacy-disabled'))
    if (!mod) return { success: false, message: "That mod isn't installed." }
    if (!mod.isSuite && !bundled.some(b => b.decl.uid === uid)) return { success: false, message: 'Only WorldBox Suite mods can be removed here.' }
    if (mod.linked) throw new LinkedModError(mod.folder)

    const managed = new Set<string>(MANAGED_ITEMS.map(i => i.toLowerCase()))
    const mine = (await fs.readdir(mod.declDir)).filter(n => !managed.has(n.toLowerCase()))
    // a nested layout's outer folder can hold player files too
    const outer = mod.declDir !== mod.path ? (await fs.readdir(mod.path)).filter(n => path.join(mod.path, n) !== mod.declDir) : []
    // 1.2+: the settings and saved data are in the data folder. They're copied into the archive
    // too, and stay where they are: a reinstall (from the app or the Workshop) picks them up again
    const loc = dataLocation(deps, mod)
    const dataFiles = loc.dataDir !== mod.declDir ? await fs.readdir(loc.dataDir).catch(() => [] as string[]) : []
    let archivedTo: string | undefined
    if (mine.length || outer.length || dataFiles.length) {
      archivedTo = path.join(deps.archiveDir, `${mod.folder}-${stamp()}`)
      await fs.mkdir(archivedTo, { recursive: true })
      // the old copies from the mod folder go in a subfolder so they can't overwrite the live ones
      const legacyTo = dataFiles.length ? path.join(archivedTo, 'from-mod-folder') : archivedTo
      for (const n of mine) await fs.cp(path.join(mod.declDir, n), path.join(legacyTo, n), { recursive: true })
      for (const n of outer) await fs.cp(path.join(mod.path, n), path.join(legacyTo, n), { recursive: true })
      for (const n of dataFiles) await fs.cp(path.join(loc.dataDir, n), path.join(archivedTo, n), { recursive: true })
    }
    await removeSuiteModFiles(deps.install, uid, deps.isGameRunning)
    await fs.rm(mod.path, { recursive: true, force: true })
    return { success: true, archivedTo }
  } catch (e) {
    return { success: false, message: friendlyError(e) }
  }
}

// ---------- profiles ----------

export async function applyProfile(deps: ModsDeps, profile: ModProfile): Promise<OpResult & { enabled?: string[]; disabled?: string[]; installed?: string[]; missing?: string[] }> {
  try {
    if (await deps.isGameRunning()) throw new GameRunningError()
    const bundled = await bundledMods(deps.resourcesDir)
    let inv = await discoverMods(deps.install)
    const plan = planProfile(profile, inv.mods, bundled)
    const installed: string[] = []
    if (plan.installFromBundle.length) {
      const folders = bundled.filter(b => plan.installFromBundle.includes(b.decl.uid)).map(b => b.folder)
      const out = await installFromBundle(deps, folders, { enableFresh: true })
      const bad = out.filter(o => !o.ok)
      if (bad.length) return { success: false, message: bad.map(b => `${b.folder}: ${b.message}`).join('; ') }
      installed.push(...folders)
      inv = await discoverMods(deps.install)
    }
    const changes = [...plan.enable.map(uid => ({ uid, enabled: true })), ...plan.disable.map(uid => ({ uid, enabled: false }))]
    if (changes.length) await setModsEnabled(deps.install, changes, deps.isGameRunning)
    return { success: true, enabled: plan.enable, disabled: plan.disable, installed, missing: plan.missing }
  } catch (e) {
    return { success: false, message: friendlyError(e) }
  }
}

/** Which profile matches what's switched on right now, if any. */
export function activeProfileName(state: ProfilesState, inv: ModInventory, bundled: BundledMod[]): string | null {
  for (const p of state.profiles) {
    const plan = planProfile(p, inv.mods, bundled)
    if (!plan.enable.length && !plan.disable.length && !plan.installFromBundle.length) return p.name
  }
  return null
}

export async function readProfilesFile(file: string): Promise<Partial<ProfilesState> | null> {
  try { return JSON.parse(await fs.readFile(file, 'utf8')) as Partial<ProfilesState> } catch { return null }
}

export async function writeProfilesFile(file: string, state: ProfilesState): Promise<void> {
  await fs.mkdir(path.dirname(file), { recursive: true })
  const tmp = `${file}.tmp`
  await fs.writeFile(tmp, JSON.stringify(state, null, 2), 'utf8')
  await fs.rename(tmp, file)
}

/** The old studio_config.json (read only), lenient about the BOM PowerShell writes. */
export async function readLegacyStudioConfig(file: string): Promise<unknown | null> {
  try { return parseLenientJson((await fs.readFile(file, 'utf8')).replace(/^﻿/, '')) } catch { return null }
}

// ---------- mod settings ----------

const schemaCache = new Map<string, ConfigSchema[]>()

export async function configSchemasFor(b: BundledMod): Promise<ConfigSchema[]> {
  const key = `${b.path}:${b.contentHash}`
  if (!schemaCache.has(key)) schemaCache.set(key, await readConfigSchemas(b.path).catch(() => []))
  return schemaCache.get(key)!
}

export interface ModSettingsFile {
  fileName: string
  className: string
  exists: boolean
  parseError?: string
  fields: ConfigSchema['fields']
  values: Record<string, unknown>
  defaults: Record<string, unknown>
}

function defaultsOf(schema: ConfigSchema): Record<string, unknown> {
  const out: Record<string, unknown> = {}
  for (const f of schema.fields) if (f.default !== undefined) out[f.name] = f.default
  return out
}

async function installedSuite(deps: ModsDeps, uid: string): Promise<{ mod: FoundMod; bundled: BundledMod } | null> {
  const bundled = await bundledMods(deps.resourcesDir)
  const b = bundled.find(x => x.decl.uid === uid)
  if (!b) return null
  const inv = await discoverMods(deps.install)
  const mod = inv.mods.find(m => m.uid === uid && m.source === 'mods' && !m.shadowedBy)
    ?? inv.mods.find(m => m.uid === uid && m.source === 'legacy-disabled')
    // a Workshop copy keeps its settings in the data folder too (needs it: never written into Steam's folder)
    ?? (deps.modsConfigDir ? inv.mods.find(m => m.uid === uid && m.source === 'workshop' && !m.shadowedBy) : undefined)
  return mod ? { mod, bundled: b } : null
}

export async function readModSettings(deps: ModsDeps, uid: string): Promise<ModSettingsFile[] | null> {
  const found = await installedSuite(deps, uid)
  if (!found) return null
  const out: ModSettingsFile[] = []
  for (const schema of await configSchemasFor(found.bundled)) {
    const file = await readModConfig(dataLocation(deps, found.mod), schema)
    out.push({ fileName: schema.fileName, className: schema.className, exists: file.exists, parseError: file.parseError, fields: schema.fields, values: file.values, defaults: defaultsOf(schema) })
  }
  return out
}

export async function saveModSettings(deps: ModsDeps, uid: string, fileName: string, values: Record<string, unknown>, opts: { reset?: boolean } = {}): Promise<OpResult & { errors?: Record<string, string>; values?: Record<string, unknown> }> {
  try {
    if (await deps.isGameRunning()) throw new GameRunningError()
    const found = await installedSuite(deps, uid)
    if (!found) return { success: false, message: "That mod isn't installed." }
    const schema = (await configSchemasFor(found.bundled)).find(s => s.fileName === fileName)
    if (!schema) return { success: false, message: 'Unknown settings file.' }
    const res = await writeModConfig(dataLocation(deps, found.mod), schema, opts.reset ? defaultsOf(schema) : values)
    if (!res.ok) return { success: false, message: 'Some values need fixing.', errors: res.errors }
    return { success: true, values: res.values }
  } catch (e) {
    return { success: false, message: friendlyError(e) }
  }
}

// ---------- diagnostics ----------

/**
 * For the report: where each installed suite mod's settings are, and where its loaded copy
 * comes from (the app, or the Steam Workshop).
 */
export async function suiteDataLines(deps: ModsDeps): Promise<string[]> {
  if (!deps.modsConfigDir) return []
  const inv = await discoverMods(deps.install)
  const out: string[] = [`Suite settings folder: ${deps.modsConfigDir}`]
  for (const m of inv.mods.filter(x => x.isSuite && !x.shadowedBy && !x.error && x.source !== 'legacy-disabled')) {
    const loc = dataLocation(deps, m)
    const moved = await migrated(loc)
    const old = m.source !== 'workshop' && (await fs.readdir(m.declDir).catch(() => [] as string[])).some(n => /_config\.json$|^chronicles$|^portal_queue/.test(n))
    const state = moved ? 'in the data folder' : old ? 'still in the mod folder (moved on the next game start)' : 'in the data folder (nothing saved yet)'
    const copies = inv.mods.filter(x => x.uid === m.uid && x !== m && x.source === 'workshop').length
    out.push(`${m.decl?.name ?? m.folder}: ${sourceLabel(m)}${copies ? ' (a Steam Workshop copy is also there, not loaded)' : ''}; settings ${state}`)
  }
  return out
}

export async function runDiagnostics(install: GameInstall | null, userData: UserDataPaths): Promise<Diagnostics> {
  const known = []
  if (install) {
    const inv = await discoverMods(install)
    const seen = new Set<string>()
    for (const m of inv.mods) {
      if (m.error || seen.has(m.uid) || m.source === 'legacy-disabled') continue
      seen.add(m.uid)
      known.push({ uid: m.uid, name: m.decl?.name || m.folder, folder: m.folder })
    }
  }
  return analyzePlayerLog({ playerLog: userData.playerLog, prevPlayerLog: userData.prevPlayerLog, errorLogsDir: userData.errorLogsDir, mods: known })
}

export function diagnosticsReportText(d: Diagnostics, ctx: { appVersion: string; home: string; platform: string; gameBuild?: string; nml?: NmlStatus | null; extra?: string[] }): string {
  const extra = [
    `System: ${ctx.platform}`,
    ctx.gameBuild ? `Steam build: ${ctx.gameBuild}` : '',
    ctx.nml ? `NeoModLoader file: ${ctx.nml.installed ? `${ctx.nml.version ?? 'unknown version'}${ctx.nml.ncmsPresent ? ' (old NCMS loader also present)' : ''}` : 'not installed'}` : '',
    ...(ctx.extra ?? []),
  ].filter(Boolean)
  return formatDiagnosticReport(d, { appVersion: ctx.appVersion, home: ctx.home, extra })
}
