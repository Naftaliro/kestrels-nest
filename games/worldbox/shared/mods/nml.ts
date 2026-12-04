// NeoModLoader: what's installed, what's the newest release, and installing it safely.
//
// NML ships as one file, StreamingAssets/mods/NeoModLoader.dll. Its GitHub "latest" release
// (tag "latest", the version is the first line of the notes) lists each asset with a sha256
// digest, which we check before the file goes anywhere near the game. The new file is written
// next to the old one and renamed over it; the old one is kept as NeoModLoader.dll.bak.
// NML re-extracts its bundled assemblies itself when the dll is newer than its cache.

import { createHash } from 'crypto'
import { promises as fs } from 'fs'
import path from 'path'
import type { GameInstall } from './detect'

export const NML_REPO = 'WorldBoxOpenMods/ModLoader'
export const NML_LATEST_RELEASE_API = `https://api.github.com/repos/${NML_REPO}/releases/latest`
export const NML_ASSET_NAME = 'NeoModLoader.dll'
/** NML also publishes itself on the Workshop; subscribers get it through Steam */
export const NML_WORKSHOP_ID = '3080294469'
const MIN_NML_BYTES = 1_000_000
const MAX_NML_BYTES = 200_000_000

// ---------- PE version resource ----------

export interface PeVersionInfo {
  fileVersion?: string
  productVersion?: string
  strings: Record<string, string>
}

function rvaToOffset(buf: Buffer, sections: { va: number; size: number; raw: number }[], rva: number): number {
  for (const s of sections) if (rva >= s.va && rva < s.va + s.size) return rva - s.va + s.raw
  return -1
}

/**
 * Read the main VS_VERSIONINFO of a PE file (the .rsrc RT_VERSION entry). Embedded assemblies
 * inside NML carry their own version blocks, so a plain byte search would find the wrong one.
 */
export function readPeVersion(buf: Buffer): PeVersionInfo | null {
  try {
    if (buf.readUInt16LE(0) !== 0x5a4d) return null
    const pe = buf.readUInt32LE(0x3c)
    if (buf.readUInt32LE(pe) !== 0x4550) return null
    const numSections = buf.readUInt16LE(pe + 6)
    const optSize = buf.readUInt16LE(pe + 20)
    const opt = pe + 24
    const magic = buf.readUInt16LE(opt)
    const dataDirs = opt + (magic === 0x20b ? 112 : 96)
    const rsrcRva = buf.readUInt32LE(dataDirs + 2 * 8)
    if (!rsrcRva) return null
    const secTable = opt + optSize
    const sections: { va: number; size: number; raw: number }[] = []
    for (let i = 0; i < numSections; i++) {
      const s = secTable + i * 40
      sections.push({ va: buf.readUInt32LE(s + 12), size: Math.max(buf.readUInt32LE(s + 8), buf.readUInt32LE(s + 16)), raw: buf.readUInt32LE(s + 20) })
    }
    const base = rvaToOffset(buf, sections, rsrcRva)
    if (base < 0) return null
    // Resource directory: type -> name -> language -> data entry
    const findEntry = (dirOff: number, id?: number): number => {
      const named = buf.readUInt16LE(dirOff + 12)
      const ids = buf.readUInt16LE(dirOff + 14)
      for (let i = 0; i < named + ids; i++) {
        const e = dirOff + 16 + i * 8
        const nameOrId = buf.readUInt32LE(e)
        const target = buf.readUInt32LE(e + 4)
        if (id === undefined || (!(nameOrId & 0x80000000) && nameOrId === id)) return target
      }
      return -1
    }
    const t = findEntry(base, 16) // RT_VERSION
    if (t < 0 || !(t & 0x80000000)) return null
    const n = findEntry(base + (t & 0x7fffffff))
    if (n < 0 || !(n & 0x80000000)) return null
    const l = findEntry(base + (n & 0x7fffffff))
    if (l < 0 || l & 0x80000000) return null
    const dataRva = buf.readUInt32LE(base + l)
    const dataSize = buf.readUInt32LE(base + l + 4)
    const off = rvaToOffset(buf, sections, dataRva)
    if (off < 0) return null
    const block = buf.subarray(off, off + dataSize)
    return parseVersionBlock(block)
  } catch {
    return null
  }
}

function parseVersionBlock(block: Buffer): PeVersionInfo {
  const info: PeVersionInfo = { strings: {} }
  const sig = block.indexOf(Buffer.from([0xbd, 0x04, 0xef, 0xfe]))
  if (sig >= 0) {
    const ms = block.readUInt32LE(sig + 8)
    const ls = block.readUInt32LE(sig + 12)
    info.fileVersion = `${ms >>> 16}.${ms & 0xffff}.${ls >>> 16}.${ls & 0xffff}`
    const pms = block.readUInt32LE(sig + 16)
    const pls = block.readUInt32LE(sig + 20)
    info.productVersion = `${pms >>> 16}.${pms & 0xffff}.${pls >>> 16}.${pls & 0xffff}`
  }
  // StringFileInfo entries: key (UTF-16, NUL) padded to 4, value (UTF-16, NUL)
  for (const key of ['ProductName', 'FileDescription', 'InternalName', 'OriginalFilename', 'FileVersion', 'ProductVersion', 'CompanyName']) {
    const k = Buffer.from(`${key}\0`, 'utf16le')
    const at = block.indexOf(k)
    if (at < 0) continue
    let v = at + k.length
    while (v % 4 !== 0) v++
    let end = v
    while (end + 1 < block.length && block.readUInt16LE(end) !== 0) end += 2
    info.strings[key] = block.subarray(v, end).toString('utf16le')
  }
  return info
}

export function sha256(buf: Buffer): string {
  return createHash('sha256').update(buf).digest('hex')
}

// ---------- installed state ----------

export interface NmlStatus {
  installed: boolean
  path: string
  version?: string
  sha256?: string
  sizeBytes?: number
  /** Commit NML wrote to NML/commit the last time it ran */
  lastRunCommit?: string
  /** Old NCMS loader present (NML README says to remove it) */
  ncmsPresent: boolean
  /** A memload variant instead of the plain dll */
  memloadVariant: boolean
  /** NeoModLoader.dll.bak (the copy from before the last install) is there to go back to */
  hasBackup?: boolean
}

export async function readNmlStatus(install: GameInstall): Promise<NmlStatus> {
  const status: NmlStatus = { installed: false, path: install.nmlDll, ncmsPresent: false, memloadVariant: false }
  let entries: string[] = []
  try { entries = await fs.readdir(install.nativeModsDir) } catch { /* no mods dir yet */ }
  status.ncmsPresent = entries.some(e => /^NCMS.*\.dll$/i.test(e))
  status.hasBackup = entries.includes('NeoModLoader.dll.bak')
  let dllPath = install.nmlDll
  if (!entries.includes('NeoModLoader.dll') && entries.includes('NeoModLoader_memload.dll')) {
    dllPath = path.join(install.nativeModsDir, 'NeoModLoader_memload.dll')
    status.memloadVariant = true
  }
  try {
    const buf = await fs.readFile(dllPath)
    status.installed = true
    status.path = dllPath
    status.sizeBytes = buf.length
    status.sha256 = sha256(buf)
    const v = readPeVersion(buf)
    status.version = v?.strings.FileVersion || v?.fileVersion
  } catch { /* not installed */ }
  try { status.lastRunCommit = (await fs.readFile(path.join(install.nmlDir, 'commit'), 'utf8')).trim() || undefined } catch { /* never ran */ }
  return status
}

// ---------- latest release ----------

export interface NmlRelease {
  version: string
  tag: string
  publishedAt?: string
  downloadUrl: string
  sha256: string
  sizeBytes: number
  pageUrl?: string
}

export type FetchJson = (url: string) => Promise<unknown>
export type FetchBytes = (url: string) => Promise<Buffer>

/** Pull what we need out of the GitHub releases API response. Throws if anything's off. */
export function parseNmlRelease(json: unknown): NmlRelease {
  const r = json as { tag_name?: string; body?: string; name?: string; published_at?: string; html_url?: string; assets?: { name?: string; browser_download_url?: string; digest?: string; size?: number; state?: string }[] }
  if (!r || !Array.isArray(r.assets)) throw new Error('Unexpected release data from GitHub')
  const asset = r.assets.find(a => a.name === NML_ASSET_NAME)
  if (!asset || !asset.browser_download_url) throw new Error(`The latest NeoModLoader release has no ${NML_ASSET_NAME}`)
  const digest = asset.digest?.match(/^sha256:([0-9a-f]{64})$/i)?.[1]
  if (!digest) throw new Error('The NeoModLoader release has no checksum to verify against')
  const url = new URL(asset.browser_download_url)
  if (url.protocol !== 'https:' || url.hostname !== 'github.com' || !url.pathname.startsWith(`/${NML_REPO}/releases/download/`)) {
    throw new Error(`Unexpected download location: ${asset.browser_download_url}`)
  }
  const size = Number(asset.size)
  if (!Number.isFinite(size) || size < MIN_NML_BYTES || size > MAX_NML_BYTES) throw new Error('Unexpected NeoModLoader file size')
  // The tag is always "latest"; the version is the first line of the release notes
  const fromBody = (r.body ?? '').split(/\r?\n/)[0].trim().match(/^v?(\d+(?:\.\d+){1,3})$/)?.[1]
  const fromName = (r.name ?? '').match(/v?(\d+(?:\.\d+){1,3})/)?.[1]
  return {
    version: fromBody ?? fromName ?? r.tag_name ?? 'unknown',
    tag: r.tag_name ?? '',
    publishedAt: r.published_at,
    downloadUrl: asset.browser_download_url,
    sha256: digest.toLowerCase(),
    sizeBytes: size,
    pageUrl: r.html_url,
  }
}

export async function fetchLatestNmlRelease(fetchJson: FetchJson): Promise<NmlRelease> {
  return parseNmlRelease(await fetchJson(NML_LATEST_RELEASE_API))
}

export type NmlUpdateState = 'not-installed' | 'up-to-date' | 'update-available' | 'unknown'

export function nmlUpdateState(status: NmlStatus, release: NmlRelease | null): NmlUpdateState {
  if (!status.installed) return 'not-installed'
  if (!release) return 'unknown'
  if (status.sha256 === release.sha256) return 'up-to-date'
  return 'update-available'
}

/** Check a downloaded file before installing it. Returns a problem, or null if it's fine. */
export function verifyNmlDownload(buf: Buffer, release: NmlRelease): string | null {
  if (buf.length !== release.sizeBytes) return `Download is ${buf.length} bytes, expected ${release.sizeBytes}`
  if (sha256(buf) !== release.sha256) return "Download doesn't match the checksum GitHub published"
  const v = readPeVersion(buf)
  if (!v) return "Download isn't a Windows/.NET library"
  const product = `${v.strings.ProductName ?? ''} ${v.strings.InternalName ?? ''} ${v.strings.OriginalFilename ?? ''}`
  if (!/NeoModLoader/i.test(product)) return "Download doesn't identify itself as NeoModLoader"
  return null
}

export interface NmlInstallResult {
  installed: boolean
  version?: string
  backupPath?: string
  message: string
}

/**
 * Download, verify and install NeoModLoader.dll. Refuses while the game runs (the dll is loaded
 * and Windows locks it). The pdb is optional and only fetched when `pdbUrl` is given.
 */
export async function installNml(opts: {
  install: GameInstall
  release: NmlRelease
  fetchBytes: FetchBytes
  isGameRunning: () => Promise<boolean>
}): Promise<NmlInstallResult> {
  const { install, release } = opts
  if (await opts.isGameRunning()) return { installed: false, message: 'Close WorldBox first, then try again.' }
  // the memload build is a different file; putting NeoModLoader.dll next to it would load two loaders
  if ((await readNmlStatus(install)).memloadVariant) {
    return { installed: false, message: 'The memload version of NeoModLoader is installed, so it was left alone. Update it the way you installed it.' }
  }
  const buf = await opts.fetchBytes(release.downloadUrl)
  const problem = verifyNmlDownload(buf, release)
  if (problem) return { installed: false, message: `Didn't install NeoModLoader: ${problem}.` }

  await fs.mkdir(install.nativeModsDir, { recursive: true })
  const target = install.nmlDll
  const tmp = `${target}.download-${process.pid}-${Date.now()}`
  await fs.writeFile(tmp, buf)
  let backupPath: string | undefined
  try {
    try {
      await fs.access(target)
      backupPath = `${target}.bak`
      await fs.copyFile(target, backupPath)
    } catch { /* fresh install */ }
    await fs.rename(tmp, target)
  } catch (e) {
    await fs.rm(tmp, { force: true })
    return { installed: false, message: `Couldn't replace NeoModLoader.dll: ${(e as Error).message}` }
  }
  return { installed: true, version: release.version, backupPath, message: `NeoModLoader ${release.version} installed.` }
}

/**
 * Put the previous NeoModLoader.dll back (after an update that broke something). The .bak is
 * moved into place, not copied: left behind it would be the same file as the dll, and "go back"
 * would be offered again with nothing to go back to. Installing again is the way forward.
 */
export async function restoreNmlBackup(install: GameInstall, isGameRunning: () => Promise<boolean>): Promise<boolean> {
  if (await isGameRunning()) return false
  const bak = `${install.nmlDll}.bak`
  try { await fs.access(bak) } catch { return false }
  await fs.rename(bak, install.nmlDll)
  return true
}
