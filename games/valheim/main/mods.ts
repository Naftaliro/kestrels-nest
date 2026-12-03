// Valheim mod sets: client profiles (profiles/<id>) and each server's own set
// (servers/<id>/mods). Both use r2modman's folder layout, BepInEx/{core,plugins,config,...},
// so the game loads BepInEx from the set's folder and the game or server folder itself only
// gets the loader's small starter files (Windows: winhttp.dll + doorstop_config.ini).
//
// Every file change goes through the core's plan executor (allowed folders only, atomic
// writes, what was replaced kept for undo).

import { existsSync, mkdirSync, readdirSync, readFileSync, statSync } from 'fs'
import { join, relative, sep } from 'path'
import { randomBytes } from 'crypto'
import type { ModFileOp, ModInstallPlan } from '../../../shared/games/types'
import type { HostPlatform } from '../../../shared/games/types'
import { executePlan, type PlanResult } from '../../../core/main/mods/planExecutor'
import { BEPINEX_PACK_FULL_NAME } from '../shared/constants'
import { planLoaderInstall, planModInstall, toggleOps, detectLoader, type InstallOp } from '../shared/bepinexPlanner'
import { downloadUrl, parseDependencyString, compareVersions, type ResolvedPackage, type ResolveIssue } from '../shared/thunderstore'
import type { Side } from '../shared/types'
import { listZip, readZipEntry } from '../shared/zip'
import { readProfileZip, buildProfileZip, isExportableProfileFile, type Profile, type ReadProfileResult } from '../shared/r2modmanProfile'
import { readJson, writeJsonAtomic } from './store'
import type { IndexService } from './indexService'

export type SetRef = { kind: 'client'; id: string } | { kind: 'server'; id: string }

export interface ModEntry {
  fullName: string
  version: string
  enabled: boolean
  // asked for by the user (not only pulled in as something another mod needs)
  root: boolean
  side?: Side
  // folders that belong to it only (removing it removes these)
  dirs: string[]
}

export interface SetFile {
  name: string
  createdAt: string
  // BepInExPack version in the set
  loader?: string
  mods: ModEntry[]
  // a working copy made by "find the broken mod" (core/main/mods/diagnose.ts)
  temporary?: boolean
}

export const SET_FILE = 'gamehub-mods.json'

export interface ModDeps {
  os: HostPlatform
  // the set's folder
  dirOf(ref: SetRef): string
  // where the loader's starter files go: the server install, or the game's folder
  gameDirOf(ref: SetRef): string | null
  index: IndexService
  // a package's zip (cached by the caller)
  download(fullName: string, version: string): Promise<Uint8Array>
  undoDir: string
  onProgress?(msg: string): void
}

export function readSet(dir: string): SetFile {
  const raw = readJson<Partial<SetFile>>(join(dir, SET_FILE))
  return {
    name: typeof raw?.name === 'string' ? raw.name : 'Mods',
    createdAt: typeof raw?.createdAt === 'string' ? raw.createdAt : new Date().toISOString(),
    ...(typeof raw?.loader === 'string' ? { loader: raw.loader } : {}),
    ...(raw?.temporary === true ? { temporary: true } : {}),
    mods: Array.isArray(raw?.mods) ? raw!.mods.filter(m => m && typeof m.fullName === 'string' && typeof m.version === 'string').map(m => ({
      fullName: m.fullName, version: m.version, enabled: m.enabled !== false, root: m.root !== false,
      ...(m.side ? { side: m.side } : {}), dirs: Array.isArray(m.dirs) ? m.dirs.filter(d => typeof d === 'string') : [],
    })) : [],
  }
}

export function writeSet(dir: string, s: SetFile) {
  writeJsonAtomic(join(dir, SET_FILE), s)
}

export function newClientProfileId(): string {
  return `p-${randomBytes(5).toString('hex')}`
}

export function isProfileId(id: unknown): id is string {
  return typeof id === 'string' && /^p-[a-z0-9]{6,16}$/.test(id)
}

// the loader as it is in a set folder and its game folder
export function loaderState(d: ModDeps, ref: SetRef): { inSet: boolean; inGame: boolean | null; version?: string } {
  const dir = d.dirOf(ref)
  const game = d.gameDirOf(ref)
  const inSet = existsSync(join(dir, 'BepInEx', 'core', 'BepInEx.Preloader.dll'))
  let inGame: boolean | null = null
  if (game) {
    const det = detectLoader(rel => existsSync(join(game, rel)), d.os)
    inGame = !det.missing.some(m => (d.os === 'win32' ? ['winhttp.dll', 'doorstop_config.ini'] : ['doorstop_libs']).includes(m))
  }
  const v = readSet(dir).loader
  return { inSet, inGame, ...(v ? { version: v } : {}) }
}

// a planner op (paths relative to a folder, bytes from a zip) as a core file op
function toFileOps(ops: InstallOp[], base: string, zip: Uint8Array): ModFileOp[] {
  const entries = new Map(listZip(zip).map(e => [e.name, e]))
  const out: ModFileOp[] = []
  for (const op of ops) {
    const to = join(base, op.to)
    if (op.op === 'mkdir') out.push({ op: 'mkdir', path: to })
    else if (op.op === 'chmod') out.push({ op: 'chmod', path: to, mode: op.mode })
    else {
      const e = entries.get(op.from)
      if (!e) continue
      out.push({ op: 'writeBytes', path: to, bytes: readZipEntry(zip, e), ...(op.overwrite === 'ifMissing' ? { ifMissing: true } : {}) })
    }
  }
  return out
}

async function run(d: ModDeps, plan: ModInstallPlan, roots: string[], label: string): Promise<PlanResult> {
  return executePlan(plan, { allowedRoots: roots, undoDir: d.undoDir, label, os: d.os === 'darwin' ? 'linux' : d.os === 'win32' ? 'windows' : 'linux' })
}

// BepInExPack into the set (and its starter files into the game or server folder)
export async function installLoader(d: ModDeps, ref: SetRef, version?: string): Promise<string> {
  const dir = d.dirOf(ref)
  const game = d.gameDirOf(ref)
  if (!game) throw new Error(ref.kind === 'client' ? "Valheim wasn't found on this PC, so the mod loader can't be set up for it." : 'Install the server first.')
  let v = version
  if (!v) v = (await d.index.latest([BEPINEX_PACK_FULL_NAME]))[BEPINEX_PACK_FULL_NAME]
  if (!v) throw new Error("Couldn't find the mod loader on Thunderstore.")
  d.onProgress?.(`Downloading the mod loader (BepInExPack ${v})...`)
  const zip = await d.download(BEPINEX_PACK_FULL_NAME, v)
  const plan = planLoaderInstall(listZip(zip).map(e => e.name), { target: ref.kind, platform: d.os, mode: 'profile' })
  mkdirSync(dir, { recursive: true })
  const ops = [...toFileOps(plan.profileOps, dir, zip), ...toFileOps(plan.gameOps, game, zip)]
  await run(d, { target: { kind: 'profile', dir }, ops }, [dir, game], `Mod loader ${v}`)
  const s = readSet(dir)
  writeSet(dir, { ...s, loader: v })
  return v
}

export interface InstallResult {
  installed: Array<{ fullName: string; version: string }>
  skipped: string[]
  issues: ResolveIssue[]
  notes: string[]
}

function problemText(i: ResolveIssue): string | null {
  switch (i.kind) {
    case 'missingPackage': return `${i.fullName} isn't on Thunderstore (needed by ${i.requiredBy.join(', ') || 'you'}).`
    case 'missingVersion': return i.fallback ? null : `${i.fullName} ${i.version} isn't on Thunderstore anymore.`
    case 'invalid': return `"${i.input}" isn't a mod name.`
    case 'cycle': return `These mods need each other in a loop: ${i.path.join(' -> ')}.`
    default: return null
  }
}

// Mods with everything they need. roots: "Owner-Name" (newest) or "Owner-Name-1.2.3" (that
// exact version: share codes and profile imports)
export async function installMods(d: ModDeps, ref: SetRef, roots: string[], mode: 'exact' | 'latest', o: { asRoot?: boolean } = {}): Promise<InstallResult> {
  const dir = d.dirOf(ref)
  d.onProgress?.('Working out what the mods need...')
  const res = await d.index.resolve({ roots, mode })
  const blocking = res.issues.map(problemText).filter((x): x is string => !!x)
  if (blocking.length) throw new Error(blocking.join(' '))
  const rootNames = new Set(roots.map(r => parseDependencyString(r)?.fullName.toLowerCase()).filter(Boolean))
  const out: InstallResult = { installed: [], skipped: [], issues: res.issues, notes: [] }
  const loader = res.packages.find(p => p.fullName === BEPINEX_PACK_FULL_NAME)
  const st = loaderState(d, ref)
  if (!st.inSet || st.inGame === false || (loader && st.version !== loader.version && (mode === 'exact' || !st.version || compareVersions(loader.version, st.version) > 0))) {
    const v = await installLoader(d, ref, loader?.version)
    out.installed.push({ fullName: BEPINEX_PACK_FULL_NAME, version: v })
  }
  const sides = await d.index.sides(res.packages.map(p => ({ fullName: p.fullName, version: p.version }))).catch(() => ({} as Record<string, { side: Side }>))
  let n = 0
  const todo = res.packages.filter(p => p.fullName !== BEPINEX_PACK_FULL_NAME)
  for (const p of todo) {
    n++
    const cur = readSet(dir)
    const have = cur.mods.find(m => m.fullName.toLowerCase() === p.fullName.toLowerCase())
    const isRoot = rootNames.has(p.fullName.toLowerCase()) || p.root
    if (have && have.version === p.version) {
      if (isRoot && !have.root && o.asRoot !== false) { have.root = true; writeSet(dir, cur) }
      out.skipped.push(p.fullName)
      continue
    }
    // newer is fine when only pulled in; an exact request wins
    if (have && !isRoot && mode !== 'exact' && compareVersions(have.version, p.version) > 0) { out.skipped.push(p.fullName); continue }
    d.onProgress?.(`Downloading ${p.name} ${p.version} (${n} of ${todo.length})...`)
    await installPackage(d, ref, p, isRoot, sides[p.fullName]?.side)
    out.installed.push({ fullName: p.fullName, version: p.version })
  }
  return out
}

async function installPackage(d: ModDeps, ref: SetRef, p: Pick<ResolvedPackage, 'fullName' | 'version'>, root: boolean, side?: Side) {
  const dir = d.dirOf(ref)
  const zip = await d.download(p.fullName, p.version)
  const plan = planModInstall(p.fullName, listZip(zip).map(e => e.name))
  const set = readSet(dir)
  const old = set.mods.find(m => m.fullName.toLowerCase() === p.fullName.toLowerCase())
  // the old version's folders go first (a newer version may have dropped files)
  const ops: ModFileOp[] = [...(old?.dirs || []).filter(x => existsSync(join(dir, x))).map(x => ({ op: 'delete' as const, path: join(dir, x) })), ...toFileOps(plan.ops, dir, zip)]
  await run(d, { target: { kind: 'profile', dir }, ops }, [dir], `${p.fullName} ${p.version}`)
  const after = readSet(dir)
  const entry: ModEntry = { fullName: p.fullName, version: p.version, enabled: true, root: root || !!old?.root, dirs: plan.ownedDirs, ...(side ? { side } : {}) }
  writeSet(dir, { ...after, mods: [...after.mods.filter(m => m.fullName.toLowerCase() !== p.fullName.toLowerCase()), entry].sort((a, b) => a.fullName.localeCompare(b.fullName)) })
  // a disabled mod stays disabled after an update
  if (old && !old.enabled) await setEnabled(d, ref, p.fullName, false)
}

function filesUnder(dir: string, rel: string): string[] {
  const full = join(dir, rel)
  if (!existsSync(full)) return []
  if (statSync(full).isFile()) return [rel]
  const out: string[] = []
  const walk = (p: string) => {
    for (const e of readdirSync(p, { withFileTypes: true })) {
      const f = join(p, e.name)
      if (e.isDirectory()) walk(f)
      else out.push(relative(dir, f).split(sep).join('/'))
    }
  }
  walk(full)
  return out
}

// r2modman's way: every file of a disabled mod ends in .old, so BepInEx skips it
export async function setEnabled(d: ModDeps, ref: SetRef, fullName: string, enabled: boolean) {
  const dir = d.dirOf(ref)
  const set = readSet(dir)
  const m = set.mods.find(x => x.fullName === fullName)
  if (!m) throw new Error(`${fullName} isn't in this mod set.`)
  const files = m.dirs.flatMap(x => filesUnder(dir, x))
  const ops: ModFileOp[] = toggleOps(files, enabled).map(t => ({ op: 'rename', from: join(dir, t.from), to: join(dir, t.to) }))
  if (ops.length) await run(d, { target: { kind: 'profile', dir }, ops }, [dir], `${enabled ? 'Turn on' : 'Turn off'} ${fullName}`)
  const after = readSet(dir)
  writeSet(dir, { ...after, mods: after.mods.map(x => (x.fullName === fullName ? { ...x, enabled } : x)) })
}

// Removes a mod (its config files stay, like r2modman). Mods only it needed go too, unless
// something else needs them or the user added them themselves
export async function removeMod(d: ModDeps, ref: SetRef, fullName: string): Promise<{ removed: string[]; neededBy: string[] }> {
  const dir = d.dirOf(ref)
  const set = readSet(dir)
  const m = set.mods.find(x => x.fullName === fullName)
  if (!m) return { removed: [], neededBy: [] }
  const deps = await depsOf(d, set.mods)
  const neededBy = set.mods.filter(x => x.fullName !== fullName && (deps.get(x.fullName) || []).includes(fullName.toLowerCase())).map(x => x.fullName)
  const removed = [fullName]
  // orphans: pulled-in mods nobody else needs any more
  const keep = new Set(set.mods.filter(x => x.fullName !== fullName).map(x => x.fullName))
  let changed = true
  while (changed) {
    changed = false
    for (const x of set.mods) {
      if (!keep.has(x.fullName) || x.root) continue
      const users = set.mods.filter(y => keep.has(y.fullName) && y.fullName !== x.fullName && (deps.get(y.fullName) || []).includes(x.fullName.toLowerCase()))
      const wasNeededByRemoved = removed.some(r => (deps.get(r) || []).includes(x.fullName.toLowerCase()))
      if (!users.length && wasNeededByRemoved) { keep.delete(x.fullName); removed.push(x.fullName); changed = true }
    }
  }
  const gone = set.mods.filter(x => removed.includes(x.fullName))
  const ops: ModFileOp[] = gone.flatMap(x => x.dirs).filter(x => existsSync(join(dir, x))).map(x => ({ op: 'delete' as const, path: join(dir, x) }))
  if (ops.length) await run(d, { target: { kind: 'profile', dir }, ops }, [dir], `Remove ${fullName}`)
  const after = readSet(dir)
  writeSet(dir, { ...after, mods: after.mods.filter(x => !removed.includes(x.fullName)) })
  return { removed, neededBy }
}

async function depsOf(d: ModDeps, mods: ModEntry[]): Promise<Map<string, string[]>> {
  const out = new Map<string, string[]>()
  for (const m of mods) {
    const p = await d.index.package(m.fullName).catch(() => null)
    const v = p?.versions.find(x => x.version === m.version) || p?.versions[0]
    out.set(m.fullName, (v?.dependencies || []).map(x => parseDependencyString(x)?.fullName.toLowerCase()).filter((x): x is string => !!x))
  }
  return out
}

// newer versions of what's in a set
export async function updatesFor(d: ModDeps, ref: SetRef): Promise<Array<{ fullName: string; from: string; to: string }>> {
  const set = readSet(d.dirOf(ref))
  const latest = await d.index.latest([...set.mods.map(m => m.fullName), ...(set.loader ? [BEPINEX_PACK_FULL_NAME] : [])])
  const out = set.mods.filter(m => latest[m.fullName] && compareVersions(latest[m.fullName], m.version) > 0).map(m => ({ fullName: m.fullName, from: m.version, to: latest[m.fullName] }))
  if (set.loader && latest[BEPINEX_PACK_FULL_NAME] && compareVersions(latest[BEPINEX_PACK_FULL_NAME], set.loader) > 0) out.push({ fullName: BEPINEX_PACK_FULL_NAME, from: set.loader, to: latest[BEPINEX_PACK_FULL_NAME] })
  return out
}

export async function updateMods(d: ModDeps, ref: SetRef, only?: string[]): Promise<InstallResult> {
  const ups = (await updatesFor(d, ref)).filter(u => !only || only.includes(u.fullName))
  const loader = ups.find(u => u.fullName === BEPINEX_PACK_FULL_NAME)
  if (loader) await installLoader(d, ref, loader.to)
  const rest = ups.filter(u => u.fullName !== BEPINEX_PACK_FULL_NAME)
  if (!rest.length) return { installed: loader ? [{ fullName: loader.fullName, version: loader.to }] : [], skipped: [], issues: [], notes: [] }
  const r = await installMods(d, ref, rest.map(u => `${u.fullName}-${u.to}`), 'latest', { asRoot: false })
  if (loader) r.installed.unshift({ fullName: loader.fullName, version: loader.to })
  return r
}

// ── r2modman profiles ──

// the set as an r2modman profile (mods with versions, and the config files)
export function setAsProfile(dir: string): Profile {
  const s = readSet(dir)
  const files: Profile['files'] = []
  const cfg = join(dir, 'BepInEx', 'config')
  for (const rel of existsSync(cfg) ? filesUnder(dir, join('BepInEx', 'config')) : []) {
    if (isExportableProfileFile(rel)) files.push({ path: rel, data: new Uint8Array(readFileSync(join(dir, rel))) })
  }
  const mods = [...(s.loader ? [{ fullName: BEPINEX_PACK_FULL_NAME, version: s.loader, enabled: true }] : []), ...s.mods.map(m => ({ fullName: m.fullName, version: m.version, enabled: m.enabled }))]
  return { name: s.name, mods, files }
}

export function exportR2z(dir: string): Uint8Array {
  return buildProfileZip(setAsProfile(dir))
}

// An r2modman profile into a set: its mods at their exact versions, then its config files
// (over the mods' defaults), then the ones it had turned off
export async function importProfile(d: ModDeps, ref: SetRef, p: ReadProfileResult | Profile): Promise<InstallResult> {
  const dir = d.dirOf(ref)
  mkdirSync(dir, { recursive: true })
  const s = readSet(dir)
  writeSet(dir, { ...s, name: s.mods.length ? s.name : p.name })
  const roots = p.mods.map(m => `${m.fullName}-${m.version}`)
  const r = roots.length ? await installMods(d, ref, roots, 'exact') : { installed: [], skipped: [], issues: [], notes: [] }
  const ops: ModFileOp[] = p.files.map(f => ({ op: 'writeBytes' as const, path: join(dir, f.path), bytes: f.data }))
  if (ops.length) await run(d, { target: { kind: 'profile', dir }, ops }, [dir], `Settings from ${p.name}`)
  for (const m of p.mods) if (!m.enabled && m.fullName !== BEPINEX_PACK_FULL_NAME) { try { await setEnabled(d, ref, m.fullName, false) } catch { /* not installed */ } }
  if ('skipped' in p && p.skipped.length) r.notes.push(`${p.skipped.length} file(s) in the profile weren't settings files and were left out.`)
  return r
}

export function readR2z(bytes: Uint8Array): ReadProfileResult {
  return readProfileZip(bytes)
}

export { downloadUrl }
