// Where the WorldBox Suite mods come from: a folder with mods/ and expansions/ (the layout of
// the suite repo and of WorldBox Studio's resources/mod-packs). Two sources, newest wins:
//   - WorldBox Studio's own copy, when Studio is installed (read only: never written);
//   - the suite's latest GitHub release, downloaded into <game data>/suite-packs/<tag>/
//     (only the mods/ and expansions/ folders of the release's source zip).
// With the test hook on, the "release" is <test root>/suite-release/release.json + <tag>.zip.

import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'fs'
import path from 'path'
import { compareVersions, listBundledMods, type BundledMod } from '../shared/mods'
import { readZip, safeRelativePath } from '../../../shared/mods/thunderstore/zip'
import { SUITE_REPO } from '../shared/constants'
import type { WbPaths } from './env'

export interface SuitePack {
  dir: string
  from: 'studio' | 'download'
  // SuiteHub's version: the suite's version
  version: string
  tag?: string
}

export const GITHUB_HOSTS = /^(api\.github\.com|github\.com|codeload\.github\.com|objects\.githubusercontent\.com|release-assets\.githubusercontent\.com)$/
const SUITEHUB = 'SuiteHub'
const MAX_ZIP = 64 * 1024 * 1024

export const packsRoot = (dataDir: string) => path.join(dataDir, 'suite-packs')

function suiteVersionIn(dir: string): string | null {
  try {
    const text = readFileSync(path.join(dir, 'mods', SUITEHUB, 'mod.json'), 'utf-8')
    const m = text.match(/"version"\s*:\s*"([^"]+)"/)
    return m ? m[1] : null
  } catch { return null }
}

export function studioPackDirs(paths: WbPaths): string[] {
  const out: string[] = []
  for (const d of paths.studioProgramDirs) {
    // macOS bundles say Resources; on a case-blind drive both names are the same folder
    for (const c of [path.join(d, 'resources', 'mod-packs'), path.join(d, 'Resources', 'mod-packs')]) if (existsSync(path.join(c, 'mods')) && !out.some(o => o.toLowerCase() === c.toLowerCase())) out.push(c)
  }
  return out
}

export function availablePacks(paths: WbPaths, dataDir: string): SuitePack[] {
  const out: SuitePack[] = []
  for (const dir of studioPackDirs(paths)) {
    const v = suiteVersionIn(dir)
    if (v) out.push({ dir, from: 'studio', version: v })
  }
  const root = packsRoot(dataDir)
  if (existsSync(root)) {
    for (const tag of readdirSync(root)) {
      if (tag.startsWith('.')) continue
      const dir = path.join(root, tag)
      const v = suiteVersionIn(dir)
      if (v) out.push({ dir, from: 'download', version: v, tag })
    }
  }
  // newest first; Studio's copy first on a tie (nothing to download)
  return out.sort((a, b) => compareVersions(b.version, a.version) || (a.from === 'studio' ? -1 : 1))
}

export function bestPack(paths: WbPaths, dataDir: string): SuitePack | null {
  return availablePacks(paths, dataDir)[0] ?? null
}

const bundledMemo = new Map<string, BundledMod[]>()
export async function packMods(pack: SuitePack | null): Promise<BundledMod[]> {
  if (!pack) return []
  const hit = bundledMemo.get(pack.dir)
  if (hit) return hit
  const mods = await listBundledMods(pack.dir)
  bundledMemo.set(pack.dir, mods)
  return mods
}
export function forgetPackMods() { bundledMemo.clear() }

export interface ReleaseInfo { tag: string; zipUrl: string; publishedAt?: string }

export function parseRelease(json: unknown): ReleaseInfo {
  const o = (json && typeof json === 'object' ? json : {}) as Record<string, unknown>
  const tag = typeof o.tag_name === 'string' ? o.tag_name : ''
  if (!/^v?\d+\.\d+(\.\d+)?[A-Za-z0-9.-]*$/.test(tag)) throw new Error("The suite's release page didn't name a version.")
  const zipUrl = typeof o.zipball_url === 'string' && o.zipball_url.startsWith('https://') ? o.zipball_url : `https://api.github.com/repos/${SUITE_REPO}/zipball/${tag}`
  return { tag, zipUrl, ...(typeof o.published_at === 'string' ? { publishedAt: o.published_at } : {}) }
}

export interface PackFetch {
  json(url: string): Promise<unknown>
  bytes(url: string): Promise<Uint8Array>
}

// the fake release in the test tree
export function testFetch(releaseDir: string): PackFetch {
  return {
    json: async () => JSON.parse(readFileSync(path.join(releaseDir, 'release.json'), 'utf-8')),
    bytes: async (url) => {
      const tag = url.split('/').pop() || ''
      return readFileSync(path.join(releaseDir, `${tag.replace(/[^A-Za-z0-9.-]/g, '')}.zip`))
    },
  }
}

// mods/ and expansions/ out of a GitHub source zip (one top folder: <owner>-<repo>-<sha>/)
export function extractSuite(zip: Uint8Array, dest: string): number {
  const entries = readZip(zip, { maxTotalBytes: 256 * 1024 * 1024, maxEntries: 20000 })
  let files = 0
  for (const [name, data] of entries) {
    const rel = safeRelativePath(name)
    if (!rel || name.endsWith('/')) continue
    const parts = rel.split('/')
    const inner = parts.length > 1 && parts[0] !== 'mods' && parts[0] !== 'expansions' ? parts.slice(1) : parts
    if (inner[0] !== 'mods' && inner[0] !== 'expansions') continue
    if (inner.length < 3) continue
    const out = path.join(dest, ...inner)
    mkdirSync(path.dirname(out), { recursive: true })
    writeFileSync(out, data)
    files++
  }
  return files
}

// The latest release into the cache, unless it's there already. Returns the pack and whether
// it was new
export async function fetchLatestPack(dataDir: string, f: PackFetch): Promise<{ pack: SuitePack; fresh: boolean }> {
  const rel = parseRelease(await f.json(`https://api.github.com/repos/${SUITE_REPO}/releases/latest`))
  const root = packsRoot(dataDir)
  const dir = path.join(root, rel.tag)
  const have = suiteVersionIn(dir)
  if (have) return { pack: { dir, from: 'download', version: have, tag: rel.tag }, fresh: false }
  const zip = await f.bytes(rel.zipUrl)
  if (zip.byteLength > MAX_ZIP) throw new Error('The suite download is bigger than expected, so it was not used.')
  const tmp = path.join(root, `.incoming-${process.pid}-${Date.now()}`)
  rmSync(tmp, { recursive: true, force: true })
  mkdirSync(tmp, { recursive: true })
  try {
    const files = extractSuite(zip, tmp)
    const v = suiteVersionIn(tmp)
    if (!files || !v) throw new Error("The suite download didn't have the mods in it.")
    rmSync(dir, { recursive: true, force: true })
    renameSync(tmp, dir)
    // keep the newest two downloads
    const others = readdirSync(root).filter(t => !t.startsWith('.') && t !== rel.tag)
      .map(t => ({ t, v: suiteVersionIn(path.join(root, t)) || '0' }))
      .sort((a, b) => compareVersions(b.v, a.v))
    for (const o of others.slice(1)) rmSync(path.join(root, o.t), { recursive: true, force: true })
    forgetPackMods()
    return { pack: { dir, from: 'download', version: v, tag: rel.tag }, fresh: true }
  } finally {
    rmSync(tmp, { recursive: true, force: true })
  }
}
