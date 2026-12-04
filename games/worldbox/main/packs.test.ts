// Getting the suite from its GitHub release: the mods zip attached to the release, checked
// against its sha256 before anything is unpacked, and the source zip only for older releases
// without one. Release pages are fixtures in __fixtures__ (GitHub's API shape); the zips are
// built here.

import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync } from 'fs'
import os from 'os'
import path from 'path'
import { afterEach, describe, expect, it } from 'vitest'
import { writeZip } from '../../../shared/mods/thunderstore/zip'
import {
  ChecksumError, availablePacks, fetchLatestPack, modsShaName, modsZipName, packSource, parseRelease, parseShaFile, sha256Hex,
  type PackFetch,
} from './packs'
import { wbPaths } from './env'

const FIX = path.join(__dirname, '__fixtures__')
const ASSET_BASE = 'https://github.com/Naftaliro/worldbox-suite/releases/download/v1.3.0/'
const ZIPBALL = 'https://api.github.com/repos/Naftaliro/worldbox-suite/zipball/v1.3.0'

let dirs: string[] = []
afterEach(() => { for (const d of dirs) rmSync(d, { recursive: true, force: true }); dirs = [] })
const tmp = () => { const d = mkdtempSync(path.join(os.tmpdir(), 'wbpacks-')); dirs.push(d); return d }

const hub = (version: string) => JSON.stringify({ name: 'SuiteHub', author: 'x', version, description: '', GUID: 'dev.3hz.worldbox.suitehub' })
// the mods zip as the suite's workflow builds it: mods/ and expansions/ at the top
function modsZip(version = '1.3.0') {
  return writeZip([
    { name: 'mods/SuiteHub/mod.json', data: Buffer.from(hub(version)) },
    { name: 'mods/SuiteHub/Code/Main.cs', data: Buffer.from('// hub') },
    { name: 'expansions/ModernAge/mod.json', data: Buffer.from(JSON.stringify({ name: 'ModernAge', version, GUID: 'dev.3hz.worldbox.modernage' })) },
  ])
}
// GitHub's source zip: one top folder, the whole repo
function sourceZip(version = '1.3.0') {
  return writeZip([
    { name: 'Naftaliro-worldbox-suite-abc123/mods/SuiteHub/mod.json', data: Buffer.from(hub(version)) },
    { name: 'Naftaliro-worldbox-suite-abc123/mods/SuiteHub/Code/Main.cs', data: Buffer.from('// hub') },
    { name: 'Naftaliro-worldbox-suite-abc123/app/package.json', data: Buffer.from('{}') },
  ])
}

function releaseWithAsset(zip: Uint8Array, opts: { digest?: string | null; size?: number; noSha?: boolean } = {}) {
  const text = readFileSync(path.join(FIX, 'release-with-mods-asset.json'), 'utf-8')
  const json = JSON.parse(text)
  for (const a of json.assets) {
    if (a.size === '{{ZIP_SIZE}}') a.size = opts.size ?? zip.byteLength
    if (a.digest === '{{ZIP_DIGEST}}') {
      if (opts.digest === null || opts.digest === undefined) delete a.digest
      else a.digest = `sha256:${opts.digest}`
    }
  }
  if (opts.noSha) json.assets = json.assets.filter((a: { name: string }) => !a.name.endsWith('.sha256'))
  return json
}

// a pretend GitHub that serves exactly these URLs and remembers what was asked
function github(release: unknown, files: Record<string, Uint8Array | string>): PackFetch & { asked: string[] } {
  const asked: string[] = []
  return {
    asked,
    json: async (url) => { asked.push(url); return release },
    bytes: async (url) => {
      asked.push(url)
      const f = files[url]
      if (f === undefined) throw new Error(`The download answered 404 (${url}).`)
      return typeof f === 'string' ? Buffer.from(f) : f
    },
  }
}

describe('the release page', () => {
  it('finds the mods zip and its sha256 for the release\'s own version, and nothing else', () => {
    const rel = parseRelease(releaseWithAsset(modsZip(), { digest: 'a'.repeat(64) }))
    expect(rel.tag).toBe('v1.3.0')
    expect(rel.modsZip).toMatchObject({ name: 'WorldBoxSuite-mods-1.3.0.zip', url: `${ASSET_BASE}WorldBoxSuite-mods-1.3.0.zip`, digest: 'a'.repeat(64) })
    expect(rel.modsSha?.name).toBe('WorldBoxSuite-mods-1.3.0.zip.sha256')
    const old = parseRelease(JSON.parse(readFileSync(path.join(FIX, 'release-old.json'), 'utf-8')))
    expect(old.modsZip).toBeUndefined()
    expect(old.modsSha).toBeUndefined()
    expect(old.zipUrl).toBe(ZIPBALL)
  })

  it('ignores assets that are not on https', () => {
    const json = releaseWithAsset(modsZip())
    for (const a of json.assets) a.browser_download_url = a.browser_download_url.replace('https://', 'http://')
    expect(parseRelease(json).modsZip).toBeUndefined()
  })

  it('reads sha256sum files', () => {
    const h = 'ABCDEF0123456789'.repeat(4)
    expect(parseShaFile(`${h}  WorldBoxSuite-mods-1.3.0.zip\n`, 'WorldBoxSuite-mods-1.3.0.zip')).toBe(h.toLowerCase())
    expect(parseShaFile(`﻿${h} *dist/WorldBoxSuite-mods-1.3.0.zip\r\n`, 'WorldBoxSuite-mods-1.3.0.zip')).toBe(h.toLowerCase())
    expect(parseShaFile(h, 'x.zip')).toBe(h.toLowerCase())
    expect(parseShaFile(`${h}  other.zip`, 'WorldBoxSuite-mods-1.3.0.zip')).toBeNull()
    expect(parseShaFile('not a hash  WorldBoxSuite-mods-1.3.0.zip', 'WorldBoxSuite-mods-1.3.0.zip')).toBeNull()
    expect(modsZipName('1.3.0')).toBe('WorldBoxSuite-mods-1.3.0.zip')
    expect(modsShaName('1.3.0')).toBe('WorldBoxSuite-mods-1.3.0.zip.sha256')
  })
})

describe('downloading the suite', () => {
  it('uses the mods zip when its sha256 matches, checked against the file and GitHub\'s digest', async () => {
    const zip = modsZip()
    const sha = sha256Hex(zip)
    const gh = github(releaseWithAsset(zip, { digest: sha }), {
      [`${ASSET_BASE}WorldBoxSuite-mods-1.3.0.zip`]: zip,
      [`${ASSET_BASE}WorldBoxSuite-mods-1.3.0.zip.sha256`]: `${sha}  WorldBoxSuite-mods-1.3.0.zip\n`,
    })
    const data = tmp()
    const r = await fetchLatestPack(data, gh)
    expect(r.fresh).toBe(true)
    expect(r.pack).toMatchObject({ from: 'download', version: '1.3.0', tag: 'v1.3.0' })
    expect(r.source).toMatchObject({ from: 'asset', file: 'WorldBoxSuite-mods-1.3.0.zip', sha256: sha, bytes: zip.byteLength, checkedWith: ['WorldBoxSuite-mods-1.3.0.zip.sha256', 'GitHub'] })
    expect(gh.asked).not.toContain(ZIPBALL)
    expect(existsSync(path.join(r.pack.dir, 'expansions', 'ModernAge', 'mod.json'))).toBe(true)
    expect(packSource(r.pack)?.sha256).toBe(sha)
    expect(availablePacks(wbPaths({}, 'linux', tmp()), data)[0]).toMatchObject({ version: '1.3.0', checked: 'sha256' })
    // there already: nothing downloaded again
    const again = github(releaseWithAsset(zip, { digest: sha }), {})
    expect((await fetchLatestPack(data, again)).fresh).toBe(false)
    expect(again.asked).toHaveLength(1)
  })

  it('works with only the .sha256 file, or only GitHub\'s digest', async () => {
    const zip = modsZip()
    const sha = sha256Hex(zip)
    const a = github(releaseWithAsset(zip), { [`${ASSET_BASE}WorldBoxSuite-mods-1.3.0.zip`]: zip, [`${ASSET_BASE}WorldBoxSuite-mods-1.3.0.zip.sha256`]: sha })
    expect((await fetchLatestPack(tmp(), a)).source).toMatchObject({ from: 'asset', checkedWith: ['WorldBoxSuite-mods-1.3.0.zip.sha256'] })
    const b = github(releaseWithAsset(zip, { digest: sha, noSha: true }), { [`${ASSET_BASE}WorldBoxSuite-mods-1.3.0.zip`]: zip })
    expect((await fetchLatestPack(tmp(), b)).source).toMatchObject({ from: 'asset', checkedWith: ['GitHub'] })
  })

  it('refuses a mods zip that does not match its sha256, and does not fall back to the source zip', async () => {
    const zip = modsZip()
    const tampered = modsZip('6.6.6')
    const gh = github(releaseWithAsset(zip), {
      [`${ASSET_BASE}WorldBoxSuite-mods-1.3.0.zip`]: tampered,
      [`${ASSET_BASE}WorldBoxSuite-mods-1.3.0.zip.sha256`]: `${sha256Hex(zip)}  WorldBoxSuite-mods-1.3.0.zip`,
      [ZIPBALL]: sourceZip(),
    })
    const data = tmp()
    // the size in the release page is the real zip's: make the tampered one the same size
    const sameSize = github(releaseWithAsset(zip, { size: tampered.byteLength }), {
      [`${ASSET_BASE}WorldBoxSuite-mods-1.3.0.zip`]: tampered,
      [`${ASSET_BASE}WorldBoxSuite-mods-1.3.0.zip.sha256`]: `${sha256Hex(zip)}  WorldBoxSuite-mods-1.3.0.zip`,
      [ZIPBALL]: sourceZip(),
    })
    await expect(fetchLatestPack(data, sameSize)).rejects.toThrow(/doesn't match its sha256/)
    expect(sameSize.asked).not.toContain(ZIPBALL)
    // a different size is caught before the hash
    await expect(fetchLatestPack(data, gh)).rejects.toBeInstanceOf(ChecksumError)
    // nothing was kept
    expect(existsSync(path.join(data, 'suite-packs')) ? readdirSync(path.join(data, 'suite-packs')) : []).toEqual([])
  })

  it('refuses when the .sha256 file and GitHub disagree, or the .sha256 file names another file', async () => {
    const zip = modsZip()
    const sha = sha256Hex(zip)
    const files = { [`${ASSET_BASE}WorldBoxSuite-mods-1.3.0.zip`]: zip, [`${ASSET_BASE}WorldBoxSuite-mods-1.3.0.zip.sha256`]: `${sha}  WorldBoxSuite-mods-1.3.0.zip` }
    await expect(fetchLatestPack(tmp(), github(releaseWithAsset(zip, { digest: 'b'.repeat(64) }), files))).rejects.toThrow(/disagree/)
    await expect(fetchLatestPack(tmp(), github(releaseWithAsset(zip), { ...files, [`${ASSET_BASE}WorldBoxSuite-mods-1.3.0.zip.sha256`]: `${sha}  something-else.zip` }))).rejects.toThrow(/doesn't give a sha256/)
  })

  it('falls back to the source zip for an older release without the mods zip, checked by its contents', async () => {
    const zb = sourceZip()
    const gh = github(JSON.parse(readFileSync(path.join(FIX, 'release-old.json'), 'utf-8')), { [ZIPBALL]: zb })
    const data = tmp()
    const r = await fetchLatestPack(data, gh)
    expect(r.source).toMatchObject({ from: 'zipball', sha256: sha256Hex(zb) })
    expect(existsSync(path.join(r.pack.dir, 'app'))).toBe(false)
    expect(availablePacks(wbPaths({}, 'linux', tmp()), data)[0]).toMatchObject({ version: '1.3.0', checked: 'contents' })
    // and a source zip without the mods is still refused
    const empty = github(JSON.parse(readFileSync(path.join(FIX, 'release-old.json'), 'utf-8')), { [ZIPBALL]: writeZip([{ name: 'x-y-z/README.md', data: Buffer.from('hi') }]) })
    await expect(fetchLatestPack(tmp(), empty)).rejects.toThrow(/didn't have the mods/)
  })

  it('treats a mods zip with nothing to check it against like an older release', async () => {
    const zip = modsZip()
    const zb = sourceZip()
    const gh = github(releaseWithAsset(zip, { noSha: true }), { [`${ASSET_BASE}WorldBoxSuite-mods-1.3.0.zip`]: zip, [ZIPBALL]: zb })
    const r = await fetchLatestPack(tmp(), gh)
    expect(r.source?.from).toBe('zipball')
    expect(gh.asked).not.toContain(`${ASSET_BASE}WorldBoxSuite-mods-1.3.0.zip`)
  })
})
