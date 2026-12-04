// Which mods exist, where, and whether NML will load them. Mirrors NML's findAndPrepareMods:
// GamePath/Mods first, then StreamingAssets/mods, then Workshop content; the first folder with
// a given UID wins and later copies are ignored ("Repeat Mod").

import { createHash } from 'crypto'
import { promises as fs } from 'fs'
import path from 'path'
import type { GameInstall } from './detect'
import { compareVersions, parseModJson, type ModDeclaration } from './modJson'
import { isDisabled, readRecordsFile, type RecordsFile } from './nmlRecords'

/** Files/folders a suite mod release owns. Anything else in the folder is the player's. */
export const MANAGED_ITEMS = ['mod.json', 'icon.png', 'preview.png', 'Code', 'Locales', 'GameResources', 'WebClient'] as const

export const SUITE_GUID_PREFIX = 'dev.3hz.worldbox.'
export const SUITE_UID_PREFIX = 'DEV_3HZ_WORLDBOX_'

export type ModSource = 'mods' | 'native' | 'workshop' | 'legacy-disabled'

export interface FoundMod {
  /** NML's id. Folder name when mod.json couldn't be read. */
  uid: string
  folder: string
  path: string
  /** Folder that holds mod.json (can be nested inside `path`) */
  declDir: string
  source: ModSource
  workshopId?: string
  decl: ModDeclaration | null
  error?: string
  enabled: boolean
  /** Another folder with the same UID is loaded instead */
  shadowedBy?: string
  isSuite: boolean
  hasCode: boolean
  iconPath?: string
  /**
   * The mod's folder (or the folder holding its mod.json) is a symlink or junction to somewhere
   * else, usually a developer pointing Mods/<Folder> at their own checkout. NML loads it like any
   * other folder; the app never installs into, updates or deletes it (that would change files
   * outside the game).
   */
  linked?: boolean
}

export interface BundledMod {
  folder: string
  tier: 'core' | 'expansion'
  path: string
  decl: ModDeclaration
  /** Hash of the managed items, to tell whether an installed copy matches */
  contentHash: string
}

export interface SuiteModState {
  bundled: BundledMod
  /** the copy that counts: the one in Mods (or Mods_Disabled), else a Workshop copy */
  installed?: FoundMod
  /**
   * installed but its files differ from the bundled release. Never set for a Workshop copy:
   * Steam keeps that one up to date, and the app doesn't write into Steam's folders.
   */
  outdated: boolean
  /** copies of this mod in Steam's Workshop folder (loaded only when there's none in Mods) */
  workshopCopies: FoundMod[]
}

export interface ModInventory {
  mods: FoundMod[]
  /** Archives NML will unpack into Mods at next start */
  pendingArchives: string[]
  records: RecordsFile
}

async function isDir(p: string): Promise<boolean> {
  try { return (await fs.stat(p)).isDirectory() } catch { return false }
}

// Folders in a directory, including symlinks and junctions that point at folders (NML's
// Directory.GetDirectories lists those too; a Dirent only says "symbolic link" for them)
async function listDirs(dir: string): Promise<string[]> {
  let entries: import('fs').Dirent[]
  try { entries = await fs.readdir(dir, { withFileTypes: true }) } catch { return [] }
  const out: string[] = []
  for (const e of entries) {
    if (e.name.startsWith('.')) continue
    if (e.isDirectory() || (e.isSymbolicLink() && await isDir(path.join(dir, e.name)))) out.push(e.name)
  }
  return out.sort((a, b) => a.localeCompare(b))
}

async function isLink(p: string): Promise<boolean> {
  try { return (await fs.lstat(p)).isSymbolicLink() } catch { return false }
}

/**
 * Is `p`, or any folder between `root` and `p`, a symlink or junction? Then writing under `p`
 * would really write somewhere outside `root`.
 */
export async function linkedUnder(root: string, p: string): Promise<boolean> {
  const rel = path.relative(root, p)
  if (!rel || rel.startsWith('..') || path.isAbsolute(rel)) return isLink(p)
  let cur = root
  for (const part of rel.split(path.sep)) {
    cur = path.join(cur, part)
    if (await isLink(cur)) return true
  }
  return false
}

/** mod.json at the top of the folder, else the first one found below it (NML does the same) */
async function findModJson(dir: string, depth = 4): Promise<string | null> {
  const top = path.join(dir, 'mod.json')
  try { await fs.access(top); return top } catch { /* search below */ }
  if (depth <= 0) return null
  for (const sub of await listDirs(dir)) {
    const found = await findModJson(path.join(dir, sub), depth - 1)
    if (found) return found
  }
  return null
}

export async function readModFolder(dir: string, source: ModSource): Promise<Omit<FoundMod, 'enabled'>> {
  const folder = path.basename(dir)
  const base: Omit<FoundMod, 'enabled'> = {
    uid: folder, folder, path: dir, declDir: dir, source, decl: null, isSuite: false, hasCode: false,
  }
  if (source === 'workshop' && /^\d+$/.test(folder)) base.workshopId = folder
  const json = await findModJson(dir)
  if (!json) return { ...base, error: 'No mod.json' }
  base.declDir = path.dirname(json)
  try {
    const decl = parseModJson(await fs.readFile(json, 'utf8'))
    base.decl = decl
    base.uid = decl.uid
    base.isSuite = decl.uid.startsWith(SUITE_UID_PREFIX)
    if (decl.steamId && !base.workshopId) base.workshopId = decl.steamId
    if (decl.iconPath) base.iconPath = path.join(base.declDir, decl.iconPath)
  } catch (e) {
    base.error = `mod.json can't be read: ${(e as Error).message}`
  }
  if ((await isLink(dir)) || (await linkedUnder(dir, base.declDir))) base.linked = true
  base.hasCode = (await isDir(path.join(base.declDir, 'Code'))) ||
    (await fs.readdir(base.declDir).catch(() => [] as string[])).some(f => f.endsWith('.dll') || f.endsWith('.cs'))
  return base
}

const ARCHIVE_RE = /\.(zip|7z|rar|tar|tar\.gz|mod)$/i

/** Everything NML would see, plus the old Studio's Mods_Disabled folder. */
export async function discoverMods(install: GameInstall): Promise<ModInventory> {
  const records = await readRecordsFile(install.nmlDir)
  const mods: FoundMod[] = []
  const loadedBy = new Map<string, string>()
  const push = (m: Omit<FoundMod, 'enabled'>) => {
    const legacy = m.source === 'legacy-disabled'
    const enabled = !legacy && !m.error && !isDisabled(records, m.uid)
    const found: FoundMod = { ...m, enabled }
    if (!legacy && !m.error) {
      const first = loadedBy.get(m.uid)
      if (first) found.shadowedBy = first
      else loadedBy.set(m.uid, m.path)
    }
    mods.push(found)
  }

  for (const d of await listDirs(install.modsDir)) push(await readModFolder(path.join(install.modsDir, d), 'mods'))
  for (const d of await listDirs(install.nativeModsDir)) {
    if (d === 'NML') continue
    const m = await readModFolder(path.join(install.nativeModsDir, d), 'native')
    if (m.decl) push(m) // NML ignores native folders without mod.json silently
  }
  for (const d of await listDirs(install.workshopDir)) {
    const m = await readModFolder(path.join(install.workshopDir, d), 'workshop')
    if (m.decl) push(m)
  }
  for (const d of await listDirs(install.legacyDisabledDir)) push(await readModFolder(path.join(install.legacyDisabledDir, d), 'legacy-disabled'))

  let pendingArchives: string[] = []
  try {
    pendingArchives = (await fs.readdir(install.modsDir)).filter(f => ARCHIVE_RE.test(f)).map(f => path.join(install.modsDir, f))
  } catch { /* no Mods folder */ }
  return { mods, pendingArchives, records }
}

// ---------- bundled suite packs ----------

const TEXT_EXT = new Set(['.cs', '.json', '.txt', '.md', '.html', '.htm', '.css', '.js', '.xml', '.csv'])

async function hashTree(root: string, rel: string, h: ReturnType<typeof createHash>): Promise<void> {
  const abs = path.join(root, rel)
  let st
  try { st = await fs.stat(abs) } catch { return }
  if (st.isDirectory()) {
    const names = (await fs.readdir(abs)).sort()
    for (const n of names) await hashTree(root, rel ? `${rel}/${n}` : n, h)
    return
  }
  let data = await fs.readFile(abs)
  // NML rewrites mod.json itself (Workshop id, tags, AI disclosure, its own key order); only
  // what the mod declares counts
  if (rel === 'mod.json') data = Buffer.from(canonicalModJson(data.toString('utf8')))
  // git can check out text with CRLF on Windows; don't let that count as a change
  else if (TEXT_EXT.has(path.extname(abs).toLowerCase())) data = Buffer.from(data.toString('utf8').replace(/\r\n/g, '\n'))
  h.update(`${rel}\0${data.length}\0`)
  h.update(data)
}

/**
 * Keys NML's in-game uploader writes into mod.json (ModDeclare.Save after an upload, a tag
 * toggle or the AI disclosure window). They belong to the installed copy, not to the release.
 */
export const NML_OWNED_MOD_JSON_KEYS = ['steam_id', 'tags', 'ai_attribution', 'ai_badge_corner', 'ai_badge_style', 'ai_check_code', 'ai_check_art', 'ai_check_translation', 'ai_check_audio']

/**
 * mod.json reduced to what the mod declares, in a fixed order, so the same declaration hashes the
 * same whether it's the repo's file or NML's rewrite of it (which normalizes GUID and adds
 * defaults like "ModType": 0). Unreadable text is hashed as it is.
 */
export function canonicalModJson(text: string): string {
  try {
    const d = parseModJson(text)
    return JSON.stringify([d.name, d.author, d.version, d.description, d.uid, d.repoUrl ?? '', d.iconPath ?? '', d.dependencies, d.optionalDependencies, d.incompatibleWith, d.modType, d.targetGameBuild || 0])
  } catch {
    return text.replace(/\r\n/g, '\n')
  }
}

/** sha256 over the managed items of a mod folder (configs, chronicles etc. excluded) */
export async function hashManagedContent(modDir: string): Promise<string> {
  const h = createHash('sha256')
  for (const item of MANAGED_ITEMS) await hashTree(modDir, item, h)
  return h.digest('hex')
}

/**
 * The suite mods shipped with the app. `resourcesDir` is shaped like the repo:
 * resourcesDir/mods/<Folder>/mod.json and resourcesDir/expansions/<Folder>/mod.json.
 */
export async function listBundledMods(resourcesDir: string): Promise<BundledMod[]> {
  const out: BundledMod[] = []
  for (const [sub, tier] of [['mods', 'core'], ['expansions', 'expansion']] as const) {
    for (const folder of await listDirs(path.join(resourcesDir, sub))) {
      const dir = path.join(resourcesDir, sub, folder)
      try {
        const decl = parseModJson(await fs.readFile(path.join(dir, 'mod.json'), 'utf8'))
        out.push({ folder, tier, path: dir, decl, contentHash: await hashManagedContent(dir) })
      } catch { /* not a mod folder */ }
    }
  }
  return out
}

export async function suiteState(inventory: ModInventory, bundled: BundledMod[]): Promise<SuiteModState[]> {
  const out: SuiteModState[] = []
  for (const b of bundled) {
    const installed = inventory.mods.find(m => m.uid === b.decl.uid && !m.shadowedBy && m.source !== 'workshop')
      ?? inventory.mods.find(m => m.uid === b.decl.uid && m.source !== 'workshop')
      ?? inventory.mods.find(m => m.uid === b.decl.uid)
    // a newer copy (put there by a newer app or the old updater) is never replaced with this one,
    // and Steam owns Workshop copies
    const newer = !!installed && compareVersions(installed.decl?.version ?? '', b.decl.version ?? '') > 0
    const outdated = installed && !newer && installed.source !== 'workshop' ? (await hashManagedContent(installed.declDir)) !== b.contentHash : false
    const workshopCopies = inventory.mods.filter(m => m.uid === b.decl.uid && m.source === 'workshop')
    out.push({ bundled: b, installed, outdated, workshopCopies })
  }
  return out
}

// ---------- dependency checks ----------

export interface DependencyProblem {
  uid: string
  kind: 'missing' | 'disabled' | 'incompatible'
  other: string
}

/** Problems NML would hit with the given set of enabled UIDs. */
export function dependencyProblems(mods: FoundMod[], enabled: Set<string>): DependencyProblem[] {
  const byUid = new Map<string, FoundMod>()
  for (const m of mods) if (!m.shadowedBy && m.decl && !byUid.has(m.uid)) byUid.set(m.uid, m)
  const out: DependencyProblem[] = []
  for (const uid of enabled) {
    const m = byUid.get(uid)
    if (!m?.decl) continue
    for (const dep of m.decl.dependencies) {
      if (!byUid.has(dep)) out.push({ uid, kind: 'missing', other: dep })
      else if (!enabled.has(dep)) out.push({ uid, kind: 'disabled', other: dep })
    }
    for (const inc of m.decl.incompatibleWith) if (enabled.has(inc)) out.push({ uid, kind: 'incompatible', other: inc })
  }
  return out
}

/** Required dependencies of `uid`, transitively (what must also be switched on). */
export function requiredDependencies(mods: FoundMod[], uid: string): string[] {
  const byUid = new Map(mods.filter(m => m.decl && !m.shadowedBy).map(m => [m.uid, m]))
  const out: string[] = []
  const visit = (u: string) => {
    for (const d of byUid.get(u)?.decl?.dependencies ?? []) {
      if (out.includes(d) || d === uid) continue
      out.push(d)
      visit(d)
    }
  }
  visit(uid)
  return out
}

/** Mods that require `uid` (what breaks if it's switched off), transitively. */
export function dependents(mods: FoundMod[], uid: string): string[] {
  const out: string[] = []
  const visit = (u: string) => {
    for (const m of mods) {
      if (m.shadowedBy || !m.decl?.dependencies.includes(u) || out.includes(m.uid) || m.uid === uid) continue
      out.push(m.uid)
      visit(m.uid)
    }
  }
  visit(uid)
  return out
}
