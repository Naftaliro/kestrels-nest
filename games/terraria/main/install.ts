// Installing and updating the server programs. Neither comes from SteamCMD: the vanilla
// server's Steam app needs a login, and tModLoader's (1281930) answers an anonymous login with
// "Success! App '1281930' fully installed." and no files at all (checked 2026-12-03). So:
//
//   vanilla     terraria.org's own zip (its list says which is newest), the folder for this OS
//               unpacked into <server>/server; on Windows also the few files of the Linux
//               build that make up the portable server (our fix for PCs without XNA)
//   tModLoader  its official GitHub release zip, checked against the sha256 GitHub publishes,
//               plus the exact .NET runtime it asks for from Microsoft, checked against
//               Microsoft's sha512, in <server>/server/dotnet (what tModLoader's own start
//               script would download on its first start)
//
// Everything is unpacked next to the old program first and swapped in with renames, so a
// failed update leaves the old one working. Worlds, mods and settings live outside the
// program folder and are never touched.

import { createHash } from 'crypto'
import { chmodSync, existsSync, mkdirSync, readFileSync, renameSync, rmSync, statfsSync, writeFileSync } from 'fs'
import { dirname, join } from 'path'
import { execFile } from 'child_process'
import { inflateRawSync } from 'zlib'
import type { CoreContext } from '../../../shared/games/types'
import { httpRequest, type HttpRequest, type HttpResult } from '../../../core/main/net/http'
import {
  DOTNET_HOSTS, DOTNET_METADATA_URL, KNOWN_DOTNET, TML_HOSTS, TML_RELEASES_URL, VANILLA_DOWNLOAD_BASE, VANILLA_HOSTS, VANILLA_INDEX_URL,
  type ServerPlatform, type Variant,
} from '../shared/constants'
import { dotnetChannel, dotnetRuntimeFile, latestVanilla, PORTABLE_FILES, runtimeVersion, tmlReleases, vanillaZipFolder, type TmlRelease, type VanillaRelease } from '../shared/release'
import { layoutOf, parseInstallRecord, requiredProgramFiles, type InstallRecord, type StoredServer } from '../shared/storedServer'
import { listZip, readItem, selectUnder } from '../shared/unzip'

export interface InstallDeps {
  http: (url: string, req?: HttpRequest) => Promise<HttpResult>
  userAgent: string
  /** Linux: unpack a .tar.gz into a folder (the system's tar) */
  untar: (archive: string, dir: string) => Promise<void>
}

export function realInstallDeps(userAgent: string): InstallDeps {
  return {
    http: httpRequest,
    userAgent,
    untar: (archive, dir) => new Promise((resolve, reject) => {
      execFile('tar', ['-xzf', archive, '-C', dir], { timeout: 300_000 }, err => (err ? reject(new Error(`tar couldn't unpack it (${err.message})`)) : resolve()))
    }),
  }
}

export interface InstallState {
  installed: boolean
  missing: string[]
  record: InstallRecord | null
}

export function installState(platform: ServerPlatform, s: StoredServer): InstallState {
  const l = layoutOf(platform, s)
  const record = parseInstallRecord(existsSync(l.installRecord) ? readFileSync(l.installRecord, 'utf-8') : undefined)
  const missing = requiredProgramFiles(platform, s.variant, { portable: !!s.portable && platform === 'win32' }).filter(f => !existsSync(join(l.programDir, ...f.split('/'))))
  return { installed: !missing.length, missing, record }
}

const pct = (got: number, total: number | null) => (total ? ` ${Math.min(100, Math.round((got / total) * 100))}%` : ` ${(got / 1048576).toFixed(0)} MB`)

async function getJson(deps: InstallDeps, url: string, hosts: RegExp): Promise<unknown> {
  const r = await deps.http(url, { headers: { 'User-Agent': deps.userAgent, Accept: 'application/json' }, allowHosts: hosts, maxBytes: 8 * 1024 * 1024, timeoutMs: 30_000 })
  if (r.status !== 200) throw new Error(`${new URL(url).hostname} answered ${r.status}.`)
  return JSON.parse(Buffer.from(r.body).toString('utf-8').replace(/^﻿/, ''))
}

async function download(deps: InstallDeps, url: string, hosts: RegExp, what: string, say: (l: string) => void, maxMb = 300): Promise<Uint8Array> {
  let last = -1
  const r = await deps.http(url, {
    headers: { 'User-Agent': deps.userAgent },
    allowHosts: hosts, maxBytes: maxMb * 1024 * 1024, timeoutMs: 120_000,
    onProgress: (got, total) => {
      const step = total ? Math.floor((got / total) * 20) : Math.floor(got / (5 * 1048576))
      if (step !== last) { last = step; say(`Downloading ${what}:${pct(got, total)}`) }
    },
  })
  if (r.status !== 200) throw new Error(`The download of ${what} failed (${new URL(url).hostname} answered ${r.status}).`)
  return r.body
}

function writeFiles(zip: Uint8Array, picks: ReturnType<typeof selectUnder>, dir: string) {
  for (const { item, rel } of picks) {
    const to = join(dir, ...rel.split('/'))
    mkdirSync(dirname(to), { recursive: true })
    writeFileSync(to, readItem(zip, item, d => inflateRawSync(d)))
    if (item.mode & 0o111) { try { chmodSync(to, 0o755) } catch { /* Windows */ } }
  }
}

// the new program folder takes the old one's place; the old one goes only once the new is in
function swapIn(staging: string, programDir: string) {
  const old = `${programDir}.old`
  rmSync(old, { recursive: true, force: true })
  if (existsSync(programDir)) renameSync(programDir, old)
  try {
    renameSync(staging, programDir)
  } catch (e) {
    if (existsSync(old) && !existsSync(programDir)) renameSync(old, programDir)
    throw e
  }
  rmSync(old, { recursive: true, force: true })
}

export interface InstallResult { success: boolean; message?: string; version?: string; updated?: boolean; upToDate?: boolean }

export async function latestFor(variant: Variant, deps: InstallDeps, pinned?: string): Promise<{ vanilla?: VanillaRelease; tml?: TmlRelease }> {
  if (variant === 'vanilla') {
    const v = latestVanilla(await getJson(deps, VANILLA_INDEX_URL, VANILLA_HOSTS), VANILLA_DOWNLOAD_BASE)
    if (!v) throw new Error("terraria.org didn't list a server download.")
    return { vanilla: v }
  }
  const all = tmlReleases(await getJson(deps, TML_RELEASES_URL, TML_HOSTS), { preview: !!pinned })
  const r = pinned ? all.find(x => x.tag === pinned) : all[0]
  if (!r) throw new Error(pinned ? `tModLoader ${pinned} isn't on its release page any more.` : "tModLoader's release page didn't list a release.")
  return { tml: r }
}

export async function installVanilla(platform: ServerPlatform, s: StoredServer, deps: InstallDeps, say: (l: string) => void, o: { force?: boolean } = {}): Promise<InstallResult> {
  const l = layoutOf(platform, s)
  say('Looking up the newest Terraria server...')
  const { vanilla } = await latestFor('vanilla', deps)
  const rel = vanilla!
  const before = installState(platform, s)
  if (!o.force && before.installed && before.record?.code === rel.code && (platform !== 'win32' || before.record.portable)) {
    return { success: true, version: rel.version, upToDate: true }
  }
  const zip = await download(deps, rel.url, VANILLA_HOSTS, `the Terraria ${rel.version} server`, say, 200)
  say('Unpacking...')
  const items = listZip(zip)
  const picks = selectUnder(items, vanillaZipFolder(rel.code, platform))
  if (!picks.some(p => p.rel === (platform === 'win32' ? 'TerrariaServer.exe' : 'TerrariaServer.bin.x86_64'))) throw new Error("The download doesn't have the server for this system in it.")
  const staging = `${l.programDir}.new`
  rmSync(staging, { recursive: true, force: true })
  mkdirSync(staging, { recursive: true })
  writeFiles(zip, picks, staging)
  let portable = false
  if (platform === 'win32') {
    const p = selectUnder(items, vanillaZipFolder(rel.code, 'linux'), PORTABLE_FILES)
    if (p.some(x => x.rel === 'TerrariaServer.exe') && p.some(x => x.rel === 'FNA.dll')) { writeFiles(zip, p, join(staging, 'portable')); portable = true }
  } else {
    for (const f of ['TerrariaServer.bin.x86_64', 'TerrariaServer']) { const p = join(staging, f); if (existsSync(p)) chmodSync(p, 0o755) }
  }
  const record: InstallRecord = { variant: 'vanilla', version: rel.version, source: 'terraria.org', code: rel.code, installedAt: new Date().toISOString(), ...(portable ? { portable: true } : {}) }
  writeFileSync(join(staging, 'kestrels-nest-install.json'), JSON.stringify(record, null, 2))
  swapIn(staging, l.programDir)
  return { success: true, version: rel.version, updated: !!before.record && before.record.code !== rel.code }
}

function sha(alg: 'sha256' | 'sha512', data: Uint8Array) { return createHash(alg).update(data).digest('hex') }

function haveRuntime(dotnetDir: string, version: string, platform: ServerPlatform): boolean {
  return existsSync(join(dotnetDir, platform === 'win32' ? 'dotnet.exe' : 'dotnet')) && existsSync(join(dotnetDir, 'shared', 'Microsoft.NETCore.App', version))
}

export async function installTml(platform: ServerPlatform, s: StoredServer, deps: InstallDeps, say: (l: string) => void, scratch: string, o: { force?: boolean } = {}): Promise<InstallResult> {
  const l = layoutOf(platform, s)
  say('Looking up tModLoader...')
  const { tml } = await latestFor('tmodloader', deps, s.pinnedVersion)
  const rel = tml!
  const before = installState(platform, s)
  if (!o.force && before.installed && before.record?.code === rel.tag) return { success: true, version: rel.version, upToDate: true }
  const zip = await download(deps, rel.url, TML_HOSTS, `tModLoader ${rel.version}`, say, 300)
  if (rel.sha256) {
    if (sha('sha256', zip) !== rel.sha256) throw new Error("The tModLoader download doesn't match the checksum on its release page. Nothing was changed; try again.")
  } else say('(tModLoader\'s release page has no checksum for this file.)')
  say('Unpacking...')
  const items = listZip(zip)
  const staging = `${l.programDir}.new`
  rmSync(staging, { recursive: true, force: true })
  mkdirSync(staging, { recursive: true })
  writeFiles(zip, selectUnder(items, ''), staging)
  const runtime = runtimeVersion(readFileSync(join(staging, 'tModLoader.runtimeconfig.json'), 'utf-8'))
  if (!runtime) throw new Error("This tModLoader doesn't say which .NET it needs.")
  // the runtime: keep the one already there when it's the same version
  const oldDotnet = join(l.programDir, 'dotnet')
  const newDotnet = join(staging, 'dotnet')
  if (haveRuntime(oldDotnet, runtime, platform)) {
    renameSync(oldDotnet, newDotnet)
  } else {
    let file = KNOWN_DOTNET[runtime]?.[platform] || null
    try { file = dotnetRuntimeFile(await getJson(deps, DOTNET_METADATA_URL(dotnetChannel(runtime)), DOTNET_HOSTS), runtime, platform) || file } catch { /* the known one */ }
    if (!file) throw new Error(`Couldn't find .NET ${runtime} for this system on Microsoft's site.`)
    const archive = await download(deps, file.url, DOTNET_HOSTS, `.NET ${runtime} (tModLoader needs it)`, say, 200)
    if (sha('sha512', archive) !== file.sha512) throw new Error(`The .NET ${runtime} download doesn't match Microsoft's checksum. Nothing was changed; try again.`)
    mkdirSync(newDotnet, { recursive: true })
    if (platform === 'win32') {
      writeFiles(archive, selectUnder(listZip(archive), ''), newDotnet)
    } else {
      mkdirSync(scratch, { recursive: true })
      const tgz = join(scratch, `dotnet-${runtime}.tar.gz`)
      writeFileSync(tgz, archive)
      try { await deps.untar(tgz, newDotnet) } finally { rmSync(tgz, { force: true }) }
      chmodSync(join(newDotnet, 'dotnet'), 0o755)
    }
    if (!haveRuntime(newDotnet, runtime, platform)) throw new Error(`.NET ${runtime} didn't unpack properly.`)
  }
  // tModLoader's own scripts and the old Steam-only files aren't used by the app, but stay
  const record: InstallRecord = { variant: 'tmodloader', version: rel.version, source: 'github', code: rel.tag, ...(rel.sha256 ? { sha256: rel.sha256 } : {}), installedAt: new Date().toISOString(), dotnet: runtime }
  writeFileSync(join(staging, 'kestrels-nest-install.json'), JSON.stringify(record, null, 2))
  swapIn(staging, l.programDir)
  return { success: true, version: rel.version, updated: !!before.record && before.record.code !== rel.tag }
}

/** Free bytes where the server goes (null: unknown). */
export function freeBytes(dir: string): number | null {
  let at = dir
  for (let i = 0; i < 40 && !existsSync(at); i++) { const up = dirname(at); if (up === at) break; at = up }
  try { const st = statfsSync(at); return Number(st.bavail) * Number(st.bsize) } catch { return null }
}

/** Remove leftovers of an install that was cut off (a .new or .old next to the program). */
export function cleanLeftovers(platform: ServerPlatform, s: StoredServer) {
  const l = layoutOf(platform, s)
  for (const x of [`${l.programDir}.new`, `${l.programDir}.old`]) if (existsSync(x)) rmSync(x, { recursive: true, force: true })
}
