// Modlets for a server (<data folder>/Mods, which the server loads before the program's own
// Mods folder: checked on V3.4.0) and for the player's own game (the game's user folder, Mods).
// Installing from a zip or a folder someone downloaded (Nexus, 7daystodiemods.com, the author's
// page): every ModInfo.xml marks one mod, each lands in its own folder named after the mod.
// Turning a mod off moves it to Mods.disabled-by-kestrels-nest next to Mods (the game loads every
// folder in Mods). All changes go through the core's plan executor: allowed folders only, an
// undo folder per change, rollback if anything fails half way.

import { existsSync, readFileSync, readdirSync, statSync } from 'fs'
import { join, relative } from 'path'
import type { CoreContext, PreStartProblem } from '../../../shared/games/types'
import { executePlan, undoLatestPlan } from '../../../core/main/mods/planExecutor'
import { listZip, readZipEntry, safeRelativePath } from '../../../shared/mods/thunderstore/zip'
import type { ModFileOp } from '../../../shared/games/types'
import { DISABLED_MODS_DIR, MODS_DIR, MOD_INFO_FILE } from '../shared/constants'
import { eacLine, modContents, modFolderName, modRoots, modVerdict, parseModInfo, type ModContents, type ModInfo, type ModVerdict } from '../shared/mods'
import type { StoredServer } from '../shared/storedServer'
import { readConfigValues } from './serverConfig'
import { undoDir } from './paths'

export interface ModView {
  folder: string
  enabled: boolean
  info?: ModInfo
  problem?: string
  contents: ModContents
  verdict: ModVerdict
  sizeBytes: number
}

const MAX_FILES = 20_000

function walk(dir: string, base = dir, out: string[] = []): string[] {
  let entries
  try { entries = readdirSync(dir, { withFileTypes: true }) } catch { return out }
  for (const e of entries) {
    if (out.length >= MAX_FILES) break
    const p = join(dir, e.name)
    if (e.isDirectory()) walk(p, base, out)
    else if (e.isFile()) out.push(relative(base, p).replace(/\\/g, '/'))
  }
  return out
}

function modInfoFile(dir: string): string | null {
  try { const f = readdirSync(dir).find(n => n.toLowerCase() === MOD_INFO_FILE.toLowerCase()); return f ? join(dir, f) : null } catch { return null }
}

export function readModFolder(dir: string, folder: string, enabled: boolean): ModView {
  const files = walk(dir)
  const contents = modContents(files)
  const infoPath = modInfoFile(dir)
  const parsed = infoPath ? parseModInfo(readFileSync(infoPath, 'utf-8')) : { ok: false as const, problem: 'There\'s no ModInfo.xml in it, so the game skips it.' }
  let size = 0
  for (const f of files.slice(0, 5000)) { try { size += statSync(join(dir, f)).size } catch { /* gone */ } }
  return {
    folder, enabled, contents, sizeBytes: size,
    ...(parsed.ok ? { info: parsed.info } : { problem: parsed.problem }),
    verdict: modVerdict(contents, parsed.ok ? parsed.info : undefined),
  }
}

/** The mods in a Mods folder (and the ones turned off next to it). */
export function listModsIn(root: string): ModView[] {
  const out: ModView[] = []
  for (const [dir, enabled] of [[join(root, MODS_DIR), true], [join(root, DISABLED_MODS_DIR), false]] as const) {
    let names: string[] = []
    try { names = readdirSync(dir, { withFileTypes: true }).filter(e => e.isDirectory()).map(e => e.name) } catch { continue }
    for (const n of names) out.push(readModFolder(join(dir, n), n, enabled))
  }
  return out.sort((a, b) => (a.info?.displayName || a.folder).localeCompare(b.info?.displayName || b.folder))
}

/** The mods the server program itself ships (TFP_Harmony and friends): always on, made by the game's makers. */
export function builtInMods(installDir: string): ModView[] {
  if (!installDir || !existsSync(join(installDir, MODS_DIR))) return []
  return listModsIn(installDir).filter(m => m.enabled)
}

export function serverMods(s: StoredServer): ModView[] {
  return s.dataDir ? listModsIn(s.dataDir) : []
}

/** Warnings before a start: program-code mods with the anti-cheat on, mods the game won't load. */
export function modProblemsFor(_ctx: CoreContext, s: StoredServer): PreStartProblem[] {
  const mods = serverMods(s).filter(m => m.enabled)
  if (!mods.length) return []
  const out: PreStartProblem[] = []
  const eacOn = !/^false$/i.test(readConfigValues(s).EACEnabled ?? 'true')
  const dll = mods.filter(m => m.verdict.needsEacOff).map(m => m.info?.displayName || m.folder)
  const line = eacLine({ eacOn, dllMods: dll })
  if (line && eacOn) out.push({ id: 'eac-dll-mods', level: 'warning', title: 'Some mods won\'t load with the anti-cheat on', message: line.text, details: dll })
  const broken = mods.filter(m => m.problem)
  if (broken.length) out.push({ id: 'broken-mods', level: 'warning', title: 'The game will skip some mods', message: 'They have no usable ModInfo.xml. The Mods tab says why.', details: broken.map(m => `${m.folder}: ${m.problem}`) })
  return out
}

// ── installing ──

export interface Found { root: string; info: ModInfo; folder: string; verdict: ModVerdict; files: string[] }
export interface InstallResult { installed: Array<{ name: string; folder: string; replaced: boolean; verdict: ModVerdict }>; skipped: string[]; undoId?: string }

function foundIn(paths: string[], readInfo: (rootRel: string) => string | null): { found: Found[]; skipped: string[] } {
  const found: Found[] = []
  const skipped: string[] = []
  for (const root of modRoots(paths)) {
    const text = readInfo(root)
    const parsed = text === null ? { ok: false as const, problem: 'no ModInfo.xml' } : parseModInfo(text)
    const label = root || '(top folder)'
    if (!parsed.ok) { skipped.push(`${label}: ${parsed.problem}`); continue }
    const prefix = root ? `${root}/` : ''
    const files = paths.filter(p => p.startsWith(prefix) && !p.endsWith('/')).map(p => p.slice(prefix.length))
    found.push({ root, info: parsed.info, folder: modFolderName(parsed.info), verdict: modVerdict(modContents(files), parsed.info), files })
  }
  return { found, skipped }
}

/** What a zip holds (each mod and who needs it), before anything is written. */
export function inspectZip(zipPath: string) {
  const zip = new Uint8Array(readFileSync(zipPath))
  const entries = listZip(zip, { maxTotalBytes: 4 * 1024 ** 3, maxEntries: 100_000 })
  const byName = new Map<string, (typeof entries)[number]>()
  for (const e of entries) { const p = safeRelativePath(e.name); if (p && !e.isDirectory) byName.set(p, e) }
  const paths = [...byName.keys()]
  const { found, skipped } = foundIn(paths, root => {
    const want = (root ? `${root}/` : '') + MOD_INFO_FILE
    const key = paths.find(p => p.toLowerCase() === want.toLowerCase())
    return key ? new TextDecoder().decode(readZipEntry(zip, byName.get(key)!)) : null
  })
  return { zip, byName, found, skipped }
}

export function inspectFolder(dir: string) {
  const paths = walk(dir)
  const { found, skipped } = foundIn(paths, root => {
    const f = modInfoFile(root ? join(dir, root) : dir)
    return f ? readFileSync(f, 'utf-8') : null
  })
  return { paths, found, skipped }
}

const allowedRootsOf = (root: string) => [join(root, MODS_DIR), join(root, DISABLED_MODS_DIR)]

/** Installs every mod in a zip or folder into <root>/Mods (replacing an older copy of the same mod, wherever it was). */
export async function installMods(root: string, source: { zip: string } | { folder: string }, undo: string, label: string): Promise<InstallResult> {
  const ops: ModFileOp[] = []
  const installed: InstallResult['installed'] = []
  let skipped: string[]
  let sourceRoots: string[] = []
  const placeFor = (folder: string) => {
    const on = join(root, MODS_DIR, folder)
    const off = join(root, DISABLED_MODS_DIR, folder)
    const replaced = existsSync(on) || existsSync(off)
    if (existsSync(on)) ops.push({ op: 'delete', path: on })
    if (existsSync(off)) ops.push({ op: 'delete', path: off })
    return { dest: on, replaced }
  }
  if ('zip' in source) {
    const z = inspectZip(source.zip)
    skipped = z.skipped
    for (const f of z.found) {
      const { dest, replaced } = placeFor(f.folder)
      ops.push({ op: 'mkdir', path: dest })
      for (const rel of f.files) {
        const entry = z.byName.get((f.root ? `${f.root}/` : '') + rel)!
        // the game wants ModInfo.xml spelled exactly so on Linux
        const name = rel.toLowerCase() === MOD_INFO_FILE.toLowerCase() ? MOD_INFO_FILE : rel
        ops.push({ op: 'writeBytes', path: join(dest, ...name.split('/')), bytes: readZipEntry(z.zip, entry) })
      }
      installed.push({ name: f.info.displayName, folder: f.folder, replaced, verdict: f.verdict })
    }
  } else {
    const dir = source.folder
    const s = inspectFolder(dir)
    skipped = s.skipped
    sourceRoots = [dir]
    for (const f of s.found) {
      const { dest, replaced } = placeFor(f.folder)
      ops.push({ op: 'mkdir', path: dest })
      const from = f.root ? join(dir, ...f.root.split('/')) : dir
      for (const rel of f.files) {
        const name = rel.toLowerCase() === MOD_INFO_FILE.toLowerCase() ? MOD_INFO_FILE : rel
        ops.push({ op: 'copy', from: join(from, ...rel.split('/')), to: join(dest, ...name.split('/')) })
      }
      installed.push({ name: f.info.displayName, folder: f.folder, replaced, verdict: f.verdict })
    }
  }
  if (!installed.length) return { installed, skipped }
  const r = await executePlan({ target: { kind: 'game', dir: join(root, MODS_DIR) }, ops }, { allowedRoots: allowedRootsOf(root), sourceRoots, undoDir: undo, label })
  return { installed, skipped, undoId: r.undoId }
}

const folderOk = (f: unknown): f is string => typeof f === 'string' && /^[^\\/:*?"<>|]{1,120}$/.test(f) && f !== '.' && f !== '..'

export async function setModEnabled(root: string, folder: unknown, on: boolean, undo: string): Promise<void> {
  if (!folderOk(folder)) throw new Error('Pick a mod.')
  const enabledPath = join(root, MODS_DIR, folder)
  const disabledPath = join(root, DISABLED_MODS_DIR, folder)
  const [from, to] = on ? [disabledPath, enabledPath] : [enabledPath, disabledPath]
  if (!existsSync(from)) { if (existsSync(to)) return; throw new Error('That mod is gone.') }
  if (existsSync(to)) throw new Error('There are two copies of that mod. Remove one first.')
  await executePlan({ target: { kind: 'game', dir: join(root, MODS_DIR) }, ops: [{ op: 'rename', from, to }] }, { allowedRoots: allowedRootsOf(root), undoDir: undo, label: `${on ? 'Turn on' : 'Turn off'} ${folder}` })
}

export async function removeMod(root: string, folder: unknown, undo: string): Promise<string> {
  if (!folderOk(folder)) throw new Error('Pick a mod.')
  const path = [join(root, MODS_DIR, folder), join(root, DISABLED_MODS_DIR, folder)].find(p => existsSync(p))
  if (!path) throw new Error('That mod is gone.')
  const r = await executePlan({ target: { kind: 'game', dir: join(root, MODS_DIR) }, ops: [{ op: 'delete', path }] }, { allowedRoots: allowedRootsOf(root), undoDir: undo, label: `Remove ${folder}` })
  return r.undoId
}

export async function undoModChange(ctx: CoreContext, undoId: unknown) {
  if (typeof undoId !== 'string' || !/^[A-Za-z0-9_-]{1,80}$/.test(undoId)) throw new Error('Nothing to undo.')
  await undoLatestPlan(undoDir(ctx), undoId)
}

/** The client's game folder for user data (saves, Mods), from the OS conventions; Proton uses the prefix's AppData. */
export function clientUserDir(ctx: CoreContext, env: NodeJS.ProcessEnv = process.env, protonUserDir?: string): string | null {
  if (protonUserDir) return join(protonUserDir, 'AppData', 'Roaming', '7DaysToDie')
  if (ctx.os === 'win32') return env.APPDATA ? join(env.APPDATA, '7DaysToDie') : null
  if (ctx.os === 'linux') {
    const base = env.HOME ? join(env.HOME, '.local', 'share') : null
    return base ? join(base, '7DaysToDie') : null
  }
  return null
}
