// Changing mods on disk: switching mods on/off (NML's own records), installing/updating suite
// mods from the app's bundled copy, and moving the old Studio's Mods_Disabled folders back.
// All of it refuses while WorldBox runs: NML rewrites its records when it compiles, and the
// game holds the mod files open.

import { randomBytes } from 'crypto'
import { promises as fs } from 'fs'
import path from 'path'
import type { GameInstall } from './detect'
import { discoverMods, linkedUnder, MANAGED_ITEMS, NML_OWNED_MOD_JSON_KEYS, type BundledMod, type FoundMod } from './discovery'
import { parseLenientJson } from './modJson'
import { clearCompileTimestamp, readRecordsFile, setDisabled, writeRecordsFile } from './nmlRecords'

export class GameRunningError extends Error {
  constructor() { super('Close WorldBox first, then try again.') }
}

export type IsGameRunning = () => Promise<boolean>

async function ensureClosed(isGameRunning: IsGameRunning): Promise<void> {
  if (await isGameRunning()) throw new GameRunningError()
}

async function pathExists(p: string): Promise<boolean> {
  try { await fs.access(p); return true } catch { return false }
}

/** rename with a few retries: antivirus and the indexer briefly lock fresh files on Windows */
async function renameRetry(from: string, to: string, tries = 5): Promise<void> {
  for (let i = 0; ; i++) {
    try { await fs.rename(from, to); return } catch (e) {
      const code = (e as NodeJS.ErrnoException).code
      if (i >= tries - 1 || !['EPERM', 'EBUSY', 'EACCES'].includes(code ?? '')) throw e
      await new Promise(r => setTimeout(r, 150 * (i + 1)))
    }
  }
}

export class LinkedModError extends Error {
  constructor(folder: string) {
    super(`Mods/${folder} is a link to another folder (a developer setup), so the app leaves it alone. Update it where it really lives.`)
  }
}

/** Refuse to write into (or delete) a mod folder that is really somewhere else */
async function refuseLinked(install: GameInstall, mod: Pick<FoundMod, 'folder' | 'path' | 'declDir' | 'linked'> | undefined, target?: string): Promise<void> {
  if (mod?.linked) throw new LinkedModError(mod.folder)
  if (target && await linkedUnder(install.modsDir, target)) throw new LinkedModError(path.basename(target))
}

function sameFolderName(a: string, b: string): boolean {
  return process.platform === 'win32' || process.platform === 'darwin' ? a.toLowerCase() === b.toLowerCase() : a === b
}

// ---------- on/off ----------

export interface EnableChange { uid: string; enabled: boolean }

export interface EnableResult {
  changed: string[]
  /** Moved out of Mods_Disabled into Mods */
  movedFromLegacy: string[]
  notFound: string[]
}

/**
 * Switch mods on or off the way NML's own mod manager does (the "disabled" flag in
 * NML/mod_compile_records.json). Works for Workshop mods too. A mod still sitting in the old
 * Mods_Disabled folder is moved back into Mods first.
 */
export async function setModsEnabled(install: GameInstall, changes: EnableChange[], isGameRunning: IsGameRunning): Promise<EnableResult> {
  await ensureClosed(isGameRunning)
  const inv = await discoverMods(install)
  const file = inv.records
  const result: EnableResult = { changed: [], movedFromLegacy: [], notFound: [] }
  for (const ch of changes) {
    const live = inv.mods.find(m => m.uid === ch.uid && m.source !== 'legacy-disabled' && !m.shadowedBy)
    const legacy = inv.mods.find(m => m.uid === ch.uid && m.source === 'legacy-disabled')
    if (!live && legacy && ch.enabled) {
      const dest = path.join(install.modsDir, legacy.folder)
      if (await pathExists(dest)) { result.notFound.push(ch.uid); continue }
      await fs.mkdir(install.modsDir, { recursive: true })
      await renameRetry(legacy.path, dest)
      result.movedFromLegacy.push(ch.uid)
    } else if (!live && !legacy) {
      result.notFound.push(ch.uid)
      continue
    }
    setDisabled(file.records, ch.uid, !ch.enabled)
    file.legacyDisabled = file.legacyDisabled.filter(u => u !== ch.uid || !ch.enabled)
    result.changed.push(ch.uid)
  }
  if (result.changed.length) await writeRecordsFile(install.nmlDir, file)
  return result
}

export interface LegacyMigration {
  moved: string[]
  /** Same folder also exists in Mods; the Mods copy is kept, the old one left where it is */
  conflicts: string[]
}

/**
 * The old Python Studio switched mods off by moving them to <game>/Mods_Disabled, which NML
 * never looks at. Move them into Mods and mark them off in NML's records instead.
 */
export async function migrateLegacyDisabled(install: GameInstall, isGameRunning: IsGameRunning): Promise<LegacyMigration> {
  const out: LegacyMigration = { moved: [], conflicts: [] }
  let names: string[]
  try {
    names = (await fs.readdir(install.legacyDisabledDir, { withFileTypes: true })).filter(e => e.isDirectory()).map(e => e.name)
  } catch { return out }
  if (!names.length) {
    await fs.rmdir(install.legacyDisabledDir).catch(() => {})
    return out
  }
  await ensureClosed(isGameRunning)
  const inv = await discoverMods(install)
  const file = inv.records
  await fs.mkdir(install.modsDir, { recursive: true })
  for (const name of names) {
    const src = path.join(install.legacyDisabledDir, name)
    const dest = path.join(install.modsDir, name)
    const mod = inv.mods.find(m => m.path === src)
    if (await pathExists(dest)) { out.conflicts.push(name); continue }
    await renameRetry(src, dest)
    if (mod && !mod.error) setDisabled(file.records, mod.uid, true)
    out.moved.push(name)
  }
  await writeRecordsFile(install.nmlDir, file)
  await fs.rmdir(install.legacyDisabledDir).catch(() => {}) // only if empty
  return out
}

// ---------- installing suite mods ----------

interface Journal {
  target: string
  folder: string
  phase: 'staged' | 'swapping' | 'done'
  /** managed items moved from target into old/ */
  movedOut: string[]
  /** staged items moved into target */
  movedIn: string[]
}

function stagingRoot(install: GameInstall): string {
  // Next to Mods (same drive, so renames are cheap) but outside it: NML scans every folder
  // in Mods, and a staged copy with its own mod.json would load as a duplicate.
  return path.join(install.root, '.worldbox-studio-staging')
}

async function writeJournal(opDir: string, j: Journal): Promise<void> {
  await fs.writeFile(path.join(opDir, 'journal.json'), JSON.stringify(j, null, 2), 'utf8')
}

async function rollback(opDir: string, j: Journal): Promise<void> {
  for (const item of [...j.movedIn].reverse()) {
    await fs.rm(path.join(j.target, item), { recursive: true, force: true })
  }
  for (const item of [...j.movedOut].reverse()) {
    const back = path.join(j.target, item)
    if (!(await pathExists(back))) await renameRetry(path.join(opDir, 'old', item), back)
  }
}

/**
 * Finish or undo installs that were interrupted (app killed, power cut). Run once at startup
 * before touching mods. Returns the folders that were rolled back.
 */
export async function recoverInterruptedInstalls(install: GameInstall): Promise<string[]> {
  const root = stagingRoot(install)
  let ops: string[]
  try { ops = await fs.readdir(root) } catch { return [] }
  const rolledBack: string[] = []
  for (const op of ops) {
    const opDir = path.join(root, op)
    try {
      const j = JSON.parse(await fs.readFile(path.join(opDir, 'journal.json'), 'utf8')) as Journal
      if (j.phase === 'swapping') { await rollback(opDir, j); rolledBack.push(j.folder) }
    } catch { /* no journal: nothing was touched yet */ }
    await fs.rm(opDir, { recursive: true, force: true })
  }
  await fs.rmdir(root).catch(() => {})
  return rolledBack
}

const blank = (v: unknown) => v === undefined || v === null || v === 0 || v === '0' || v === '' || (Array.isArray(v) && v.length === 0)

/**
 * The bundled mod.json plus the NML-owned keys (steam_id, ai_*, tags) the installed copy has and
 * the bundled one leaves blank. null when there's nothing to carry over.
 */
export function carryOverNmlKeys(bundledText: string, installedText: string): string | null {
  const bundled = parseLenientJson(bundledText) as Record<string, unknown>
  const installed = parseLenientJson(installedText) as Record<string, unknown>
  if (!bundled || typeof bundled !== 'object' || !installed || typeof installed !== 'object') return null
  const find = (o: Record<string, unknown>, k: string) => Object.keys(o).find(x => x.toLowerCase() === k)
  let changed = false
  for (const key of NML_OWNED_MOD_JSON_KEYS) {
    const from = find(installed, key)
    if (!from || blank(installed[from])) continue
    const to = find(bundled, key)
    if (to && !blank(bundled[to])) continue
    bundled[to ?? from] = installed[from]
    changed = true
  }
  return changed ? `${JSON.stringify(bundled, null, 2)}\n` : null
}

export interface InstallResult {
  uid: string
  folder: string
  path: string
  fresh: boolean
}

/**
 * Install or update one suite mod from the bundled copy. Only the managed items (mod.json,
 * icon.png, Code, Locales, GameResources, WebClient) are replaced; anything else in the folder
 * stays (1.1's *_config.json, chronicles/ and portal_queue.json until the mod moves them to its
 * data folder, and the .pre-1.2 folder it moves them aside into). The Workshop id and AI
 * disclosure NML's uploader wrote into the installed mod.json are kept. New files are staged
 * first and swapped in with renames; any failure puts the old files back.
 */
export async function installSuiteMod(opts: {
  install: GameInstall
  bundled: BundledMod
  isGameRunning: IsGameRunning
  /** true = switch on, false = switch off, undefined = keep the current on/off state */
  enable?: boolean
}): Promise<InstallResult> {
  const { install, bundled } = opts
  await ensureClosed(opts.isGameRunning)
  await recoverInterruptedInstalls(install)

  const inv = await discoverMods(install)
  const uid = bundled.decl.uid
  let existing = inv.mods.find(m => m.uid === uid && m.source === 'mods' && !m.shadowedBy)
  const legacy = inv.mods.find(m => m.uid === uid && m.source === 'legacy-disabled')
  const file = inv.records
  if (!existing && legacy) {
    // Bring it back from Mods_Disabled (keeps its configs), switched off like it was
    const dest = path.join(install.modsDir, legacy.folder)
    if (!(await pathExists(dest))) {
      await fs.mkdir(install.modsDir, { recursive: true })
      await renameRetry(legacy.path, dest)
      setDisabled(file.records, uid, true)
      existing = { ...legacy, path: dest, declDir: dest, source: 'mods' }
    }
  }
  // Nested layouts (mod.json in a subfolder) are replaced at the mod.json level
  const target = existing?.declDir ?? path.join(install.modsDir, bundled.folder)
  await refuseLinked(install, existing, target)
  const fresh = !existing
  if (!existing) {
    const clash = inv.mods.find(m => m.source === 'mods' && sameFolderName(m.folder, bundled.folder) && m.uid !== uid)
    if (clash) throw new Error(`Mods/${bundled.folder} already holds a different mod (${clash.decl?.name ?? clash.uid})`)
  }

  const root = stagingRoot(install)
  const opDir = path.join(root, `op-${Date.now()}-${randomBytes(4).toString('hex')}`)
  const newDir = path.join(opDir, 'new')
  const oldDir = path.join(opDir, 'old')
  await fs.mkdir(newDir, { recursive: true })
  await fs.mkdir(oldDir, { recursive: true })
  const j: Journal = { target, folder: bundled.folder, phase: 'staged', movedOut: [], movedIn: [] }
  await writeJournal(opDir, j)

  try {
    const items: string[] = []
    for (const item of MANAGED_ITEMS) {
      const src = path.join(bundled.path, item)
      if (!(await pathExists(src))) continue
      await fs.cp(src, path.join(newDir, item), { recursive: true, force: true, errorOnExist: false })
      items.push(item)
    }
    if (!items.includes('mod.json')) throw new Error(`Bundled ${bundled.folder} has no mod.json`)
    // keep what NML's uploader wrote into the installed mod.json (its Workshop id, AI disclosure)
    try {
      const merged = carryOverNmlKeys(await fs.readFile(path.join(newDir, 'mod.json'), 'utf8'), await fs.readFile(path.join(target, 'mod.json'), 'utf8'))
      if (merged) await fs.writeFile(path.join(newDir, 'mod.json'), merged, 'utf8')
    } catch { /* fresh install, or an unreadable old mod.json: the bundled one as it is */ }

    await fs.mkdir(target, { recursive: true })
    j.phase = 'swapping'
    await writeJournal(opDir, j)
    for (const item of MANAGED_ITEMS) {
      const cur = path.join(target, item)
      if (await pathExists(cur)) {
        await renameRetry(cur, path.join(oldDir, item))
        j.movedOut.push(item)
        await writeJournal(opDir, j)
      }
    }
    for (const item of items) {
      await renameRetry(path.join(newDir, item), path.join(target, item))
      j.movedIn.push(item)
      await writeJournal(opDir, j)
    }
    j.phase = 'done'
    await writeJournal(opDir, j)
  } catch (e) {
    if (j.phase === 'swapping') await rollback(opDir, j).catch(() => {})
    await fs.rm(opDir, { recursive: true, force: true }).catch(() => {})
    if (fresh) await fs.rmdir(target).catch(() => {})
    throw e
  }
  await fs.rm(opDir, { recursive: true, force: true }).catch(() => {})
  await fs.rmdir(root).catch(() => {})

  // Make NML recompile it next start (it would anyway from the new file times; this is certain)
  clearCompileTimestamp(file.records, uid)
  if (opts.enable !== undefined) setDisabled(file.records, uid, !opts.enable)
  await writeRecordsFile(install.nmlDir, file)
  return { uid, folder: path.basename(target), path: target, fresh }
}

/** Remove a suite mod's managed files (keeps the player's configs and chronicles). */
export async function removeSuiteModFiles(install: GameInstall, uid: string, isGameRunning: IsGameRunning): Promise<boolean> {
  await ensureClosed(isGameRunning)
  const inv = await discoverMods(install)
  const mod = inv.mods.find(m => m.uid === uid && (m.source === 'mods' || m.source === 'legacy-disabled'))
  if (!mod) return false
  await refuseLinked(install, mod, mod.source === 'mods' ? mod.declDir : undefined)
  for (const item of MANAGED_ITEMS) await fs.rm(path.join(mod.declDir, item), { recursive: true, force: true })
  // Leave the folder if the player's files are still in it; NML skips folders without mod.json
  await fs.rmdir(mod.path).catch(() => {})
  const file = inv.records
  delete file.records[uid]
  await writeRecordsFile(install.nmlDir, file)
  return true
}
