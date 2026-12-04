// A Thunderstore package's zip, downloaded once and kept in the game's download cache (checked
// to be a zip before it's kept, and again when it's read back). The cache is capped: past the
// cap, the zips used longest ago go (they download again if needed). A zip that's read is
// touched, so "used" means installed or reinstalled, not only downloaded.

import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, utimesSync, writeFileSync } from 'fs'
import { join } from 'path'
import { httpRequest } from '../../net/http'
import { downloadUrl, parseDependencyString } from '../../../../shared/mods/thunderstore/packages'
import { listZip } from '../../../../shared/mods/thunderstore/zip'
import { THUNDERSTORE_HOSTS, trimFolder } from './indexHost'

export const PACKAGE_CACHE_MAX_BYTES = 2 * 1024 * 1024 * 1024

export async function downloadPackage(dir: string, fullName: string, version: string, userAgent: string, maxCacheBytes = PACKAGE_CACHE_MAX_BYTES): Promise<Uint8Array> {
  const ref = parseDependencyString(`${fullName}-${version}`)
  if (!ref?.version) throw new Error(`"${fullName}" isn't a mod name.`)
  const name = `${ref.fullName}-${ref.version}.zip`
  const file = join(dir, name)
  if (existsSync(file)) {
    const b = new Uint8Array(readFileSync(file))
    try {
      listZip(b)
      try { const now = new Date(); utimesSync(file, now, now) } catch { /* read-only: fine */ }
      return b
    } catch { rmSync(file, { force: true }) }
  }
  const r = await httpRequest(downloadUrl({ owner: ref.owner, name: ref.name, version: ref.version }), {
    headers: { 'User-Agent': userAgent }, allowHosts: THUNDERSTORE_HOSTS, maxBytes: 1024 * 1024 * 1024, timeoutMs: 300_000,
  })
  if (r.status !== 200) throw new Error(`Downloading ${fullName} ${version} failed (${r.status}).`)
  listZip(r.body)
  mkdirSync(dir, { recursive: true })
  writeFileSync(`${file}.tmp`, r.body)
  renameSync(`${file}.tmp`, file)
  // never the one just written
  trimFolder(dir, Math.max(0, maxCacheBytes - r.body.length), f => f.endsWith('.zip') && f !== name)
  return r.body
}
