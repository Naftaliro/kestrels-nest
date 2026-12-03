// A Thunderstore package's zip, downloaded once and kept in the cache (checked to be a zip
// before it's kept, and again when it's read back).

import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'fs'
import { join } from 'path'
import { httpRequest } from '../../../core/main/net/http'
import { downloadUrl, parseDependencyString } from '../shared/thunderstore'
import { listZip } from '../shared/zip'
import { THUNDERSTORE_HOSTS } from './modIndex'

export async function downloadPackage(dir: string, fullName: string, version: string, userAgent: string): Promise<Uint8Array> {
  const ref = parseDependencyString(`${fullName}-${version}`)
  if (!ref?.version) throw new Error(`"${fullName}" isn't a mod name.`)
  const file = join(dir, `${ref.fullName}-${ref.version}.zip`)
  if (existsSync(file)) {
    const b = new Uint8Array(readFileSync(file))
    try { listZip(b); return b } catch { rmSync(file, { force: true }) }
  }
  const r = await httpRequest(downloadUrl({ owner: ref.owner, name: ref.name, version: ref.version }), {
    headers: { 'User-Agent': userAgent }, allowHosts: THUNDERSTORE_HOSTS, maxBytes: 1024 * 1024 * 1024, timeoutMs: 300_000,
  })
  if (r.status !== 200) throw new Error(`Downloading ${fullName} ${version} failed (${r.status}).`)
  listZip(r.body)
  mkdirSync(dir, { recursive: true })
  writeFileSync(`${file}.tmp`, r.body)
  renameSync(`${file}.tmp`, file)
  return r.body
}
