// Where the WorldBox Suite mods come from: a folder with mods/ and expansions/ (the layout of
// the suite repo and of WorldBox Studio's resources/mod-packs). Two sources, newest wins:
//   - WorldBox Studio's own copy, when Studio is installed (read only: never written);
//   - the suite's latest GitHub release, downloaded into <game data>/suite-packs/<tag>/
//     (only the mods/ and expansions/ folders).
//
// From a release, the mods zip the suite attaches to it comes first: WorldBoxSuite-mods-<version>.zip
// with WorldBoxSuite-mods-<version>.zip.sha256 next to it (sha256sum's format: "<hex>  <name>").
// The zip is checked against that sha256 (and against GitHub's own digest of the file, when the
// release lists one) before anything is unpacked; a mismatch stops there and nothing is used.
// Older releases without those two files fall back to the release's source zip, which GitHub
// makes on the fly and publishes no checksum for, so it is only checked by size and contents
// (a version in SuiteHub's mod.json, and mods in it). What was used is written next to the
// mods in .source.json.
// Signed releases: the suite's release workflow also signs the .sha256 file with the publisher's
// release key (the same Ed25519 key as Kestrel's Nest's own Linux updates, CHECKSUMS_SIGNING_KEY):
// WorldBoxSuite-mods-<version>.zip.sha256.sig. Once this app carries that key's public half
// (BRAND.checksumsKey), a download is used only with a valid signature by it: no unsigned release,
// and no falling back to the source zip, so whoever could change the release's files still can't
// get mods installed that the publisher didn't put out. Packs already downloaded stay usable.
// With the test hook on, the "release" is <test root>/suite-release/release.json plus its files
// (<tag>.zip for the source zip, the assets by their own names).

import { createHash } from 'crypto'
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'fs'
import path from 'path'
import { compareVersions, listBundledMods, type BundledMod } from '../shared/mods'
import { readZip, safeRelativePath } from '../../../shared/mods/thunderstore/zip'
import { SUITE_REPO } from '../shared/constants'
import type { WbPaths } from './env'
import { BRAND } from '../../../shared/brand'
import { checksumsSignedBy, isChecksumsKey } from '../../../core/main/updater/checksumSignature'

export interface SuitePack {
  dir: string
  from: 'studio' | 'download'
  // SuiteHub's version: the suite's version
  version: string
  tag?: string
  // downloads: signed by the publisher's key and checked against its sha256, only the sha256, or
  // (older releases) only by contents
  checked?: 'signed' | 'sha256' | 'contents'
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
      if (!v) continue
      const src = packSource({ dir, from: 'download', version: v })
      out.push({ dir, from: 'download', version: v, tag, checked: src?.signed ? 'signed' : src?.from === 'asset' ? 'sha256' : 'contents' })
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

export interface ReleaseAsset { name: string; url: string; size: number; digest?: string }

export interface ReleaseInfo {
  tag: string
  zipUrl: string
  publishedAt?: string
  // the mods zip and its checksum file, when the release has them
  modsZip?: ReleaseAsset
  modsSha?: ReleaseAsset
  // the publisher's signature of the .sha256 file
  modsSig?: ReleaseAsset
}

// What the suite attaches to a release (its .github/workflows; docs/suite-release-asset)
export const modsZipName = (version: string) => `WorldBoxSuite-mods-${version}.zip`
export const modsShaName = (version: string) => `${modsZipName(version)}.sha256`
export const modsSigName = (version: string) => `${modsShaName(version)}.sig`
export const versionOfTag = (tag: string) => tag.replace(/^v/, '')

function parseAsset(a: unknown): ReleaseAsset | null {
  const o = (a && typeof a === 'object' ? a : {}) as Record<string, unknown>
  if (typeof o.name !== 'string' || typeof o.browser_download_url !== 'string' || !o.browser_download_url.startsWith('https://')) return null
  const digest = typeof o.digest === 'string' && /^sha256:[0-9a-f]{64}$/i.test(o.digest) ? o.digest.slice(7).toLowerCase() : undefined
  return { name: o.name, url: o.browser_download_url, size: typeof o.size === 'number' ? o.size : -1, ...(digest ? { digest } : {}) }
}

export function parseRelease(json: unknown): ReleaseInfo {
  const o = (json && typeof json === 'object' ? json : {}) as Record<string, unknown>
  const tag = typeof o.tag_name === 'string' ? o.tag_name : ''
  if (!/^v?\d+\.\d+(\.\d+)?[A-Za-z0-9.-]*$/.test(tag)) throw new Error("The suite's release page didn't name a version.")
  const zipUrl = typeof o.zipball_url === 'string' && o.zipball_url.startsWith('https://') ? o.zipball_url : `https://api.github.com/repos/${SUITE_REPO}/zipball/${tag}`
  const assets = Array.isArray(o.assets) ? o.assets.map(parseAsset).filter((a): a is ReleaseAsset => !!a) : []
  const v = versionOfTag(tag)
  const modsZip = assets.find(a => a.name === modsZipName(v))
  const modsSha = assets.find(a => a.name === modsShaName(v))
  const modsSig = assets.find(a => a.name === modsSigName(v))
  return {
    tag, zipUrl,
    ...(typeof o.published_at === 'string' ? { publishedAt: o.published_at } : {}),
    ...(modsZip ? { modsZip } : {}),
    ...(modsSha ? { modsSha } : {}),
    ...(modsSig ? { modsSig } : {}),
  }
}

// "<64 hex>  <name>" (sha256sum), "<64 hex> *<name>" (binary mode) or just the hex. A line that
// names another file doesn't count
export function parseShaFile(text: string, fileName: string): string | null {
  for (const raw of text.replace(/^﻿/, '').split(/\r?\n/)) {
    const line = raw.trim()
    if (!line) continue
    const m = line.match(/^([0-9a-fA-F]{64})(?:\s+\*?(.+))?$/)
    if (!m) continue
    if (m[2] && path.basename(m[2].trim()) !== fileName) continue
    return m[1].toLowerCase()
  }
  return null
}

export const sha256Hex = (b: Uint8Array) => createHash('sha256').update(b).digest('hex')

export interface PackFetch {
  json(url: string): Promise<unknown>
  bytes(url: string): Promise<Uint8Array>
}

// the fake release in the test tree: release.json, <tag>.zip for the source zip, assets by name
export function testFetch(releaseDir: string): PackFetch {
  return {
    json: async () => JSON.parse(readFileSync(path.join(releaseDir, 'release.json'), 'utf-8')),
    bytes: async (url) => {
      const last = (url.split('/').pop() || '').replace(/[^A-Za-z0-9.-]/g, '')
      const asIs = path.join(releaseDir, last)
      if (last && existsSync(asIs)) return readFileSync(asIs)
      return readFileSync(path.join(releaseDir, `${last}.zip`))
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

export interface PackSource {
  tag: string
  // asset: the release's mods zip, checked against its sha256; zipball: the source zip (older releases)
  from: 'asset' | 'zipball'
  file: string
  bytes: number
  sha256: string
  // where the expected sha256 came from (asset only)
  checkedWith?: string[]
  // the .sha256 file was signed by the publisher's key (BRAND.checksumsKey)
  signed?: boolean
  at: string
}

export class ChecksumError extends Error {}

const UNSIGNED = "The suite's latest release isn't signed by its publisher, so it was not used. The mods you have keep working."

// The mods zip and the sha256 it must have. null: the release doesn't have both (an older one),
// so the source zip is used instead. With a key, the .sha256 file must be signed by it, and
// there is no null (nothing unsigned is used)
async function checkedAsset(rel: ReleaseInfo, f: PackFetch, key: string | null): Promise<{ zip: Uint8Array; source: Omit<PackSource, 'at'> } | null> {
  const zip = rel.modsZip
  if (key && (!zip || !rel.modsSha || !rel.modsSig)) throw new ChecksumError(UNSIGNED)
  if (!zip) return null
  const expected: Array<{ from: string; sha: string }> = []
  let signedBy: string | null = null
  if (rel.modsSha) {
    const shaBytes = await f.bytes(rel.modsSha.url)
    if (shaBytes.byteLength > 4096) throw new ChecksumError("The suite's checksum file is bigger than a checksum, so the download was not used.")
    if (key && rel.modsSig) {
      const sig = await f.bytes(rel.modsSig.url)
      if (sig.byteLength > 1024 || !checksumsSignedBy(Buffer.from(shaBytes), Buffer.from(sig).toString('utf-8'), key)) {
        throw new ChecksumError("The suite's checksum isn't signed by its publisher, so the download was not used.")
      }
      signedBy = rel.modsSig.name
    }
    const sha = parseShaFile(Buffer.from(shaBytes).toString('utf-8'), zip.name)
    if (!sha) throw new ChecksumError(`The suite's checksum file doesn't give a sha256 for ${zip.name}, so the download was not used.`)
    expected.push({ from: rel.modsSha.name, sha })
  }
  if (zip.digest) expected.push({ from: 'GitHub', sha: zip.digest })
  // a zip with nothing to check it against is treated like an older release
  if (!expected.length) return null
  if (new Set(expected.map(e => e.sha)).size > 1) throw new ChecksumError("The suite's checksum file and GitHub disagree about the download, so it was not used.")
  if (zip.size > MAX_ZIP) throw new Error('The suite download is bigger than expected, so it was not used.')
  const bytes = await f.bytes(zip.url)
  if (bytes.byteLength > MAX_ZIP) throw new Error('The suite download is bigger than expected, so it was not used.')
  if (zip.size >= 0 && bytes.byteLength !== zip.size) throw new ChecksumError(`The suite download is ${bytes.byteLength} bytes, but the release says ${zip.size}. It was not used.`)
  const got = sha256Hex(bytes)
  if (got !== expected[0].sha) throw new ChecksumError("The suite download doesn't match its sha256, so it was not used. Try again later.")
  return { zip: bytes, source: { tag: rel.tag, from: 'asset', file: zip.name, bytes: bytes.byteLength, sha256: got, checkedWith: [...(signedBy ? [signedBy] : []), ...expected.map(e => e.from)], ...(signedBy ? { signed: true } : {}) } }
}

// The latest release into the cache, unless it's there already. Returns the pack, whether it was
// new, and what it came from. key: the publisher's public key (BRAND.checksumsKey; null until
// it's made, and then releases are only checked by their sha256)
export async function fetchLatestPack(dataDir: string, f: PackFetch, key: string | null = BRAND.checksumsKey): Promise<{ pack: SuitePack; fresh: boolean; source?: PackSource }> {
  // a key that isn't one is a broken build: refuse rather than quietly not check
  if (key !== null && !isChecksumsKey(key)) throw new ChecksumError("This copy of the app has a damaged release key, so it can't check the suite's downloads.")
  const rel = parseRelease(await f.json(`https://api.github.com/repos/${SUITE_REPO}/releases/latest`))
  const root = packsRoot(dataDir)
  const dir = path.join(root, rel.tag)
  const have = suiteVersionIn(dir)
  if (have) return { pack: { dir, from: 'download', version: have, tag: rel.tag }, fresh: false }
  let got = await checkedAsset(rel, f, key)
  if (!got) {
    const zip = await f.bytes(rel.zipUrl)
    if (zip.byteLength > MAX_ZIP) throw new Error('The suite download is bigger than expected, so it was not used.')
    got = { zip, source: { tag: rel.tag, from: 'zipball', file: `${rel.tag}.zip`, bytes: zip.byteLength, sha256: sha256Hex(zip) } }
  }
  const tmp = path.join(root, `.incoming-${process.pid}-${Date.now()}`)
  rmSync(tmp, { recursive: true, force: true })
  mkdirSync(tmp, { recursive: true })
  try {
    const files = extractSuite(got.zip, tmp)
    const v = suiteVersionIn(tmp)
    if (!files || !v) throw new Error("The suite download didn't have the mods in it.")
    const source: PackSource = { ...got.source, at: new Date().toISOString() }
    writeFileSync(path.join(tmp, '.source.json'), JSON.stringify(source, null, 2))
    rmSync(dir, { recursive: true, force: true })
    renameSync(tmp, dir)
    // keep the newest two downloads
    const others = readdirSync(root).filter(t => !t.startsWith('.') && t !== rel.tag)
      .map(t => ({ t, v: suiteVersionIn(path.join(root, t)) || '0' }))
      .sort((a, b) => compareVersions(b.v, a.v))
    for (const o of others.slice(1)) rmSync(path.join(root, o.t), { recursive: true, force: true })
    forgetPackMods()
    return { pack: { dir, from: 'download', version: v, tag: rel.tag }, fresh: true, source }
  } finally {
    rmSync(tmp, { recursive: true, force: true })
  }
}

export function packSource(pack: SuitePack | null): PackSource | null {
  if (!pack || pack.from !== 'download') return null
  try { return JSON.parse(readFileSync(path.join(pack.dir, '.source.json'), 'utf-8')) as PackSource } catch { return null }
}
