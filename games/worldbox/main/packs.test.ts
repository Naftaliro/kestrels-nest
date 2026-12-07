// Getting the suite from its GitHub release: the mods zip attached to the release, checked
// against its sha256 before anything is unpacked, and the source zip only for older releases
// without one. Release pages are fixtures in __fixtures__ (GitHub's API shape); the zips are
// built here.

import { generateKeyPairSync, sign, type KeyObject } from 'crypto'
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync } from 'fs'
import os from 'os'
import path from 'path'
import { afterEach, describe, expect, it } from 'vitest'
import { writeZip } from '../../../shared/mods/thunderstore/zip'
import {
  ChecksumError, availablePacks, fetchLatestPack, modsShaName, modsSigName, modsZipName, packSource, parseRelease, parseShaFile, sha256Hex,
  type PackFetch,
} from './packs'
import { wbPaths } from './env'
import { BRAND } from '../../../shared/brand'
import { isChecksumsKey } from '../../../core/main/updater/checksumSignature'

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
    const r = await fetchLatestPack(data, gh, null)
    expect(r.fresh).toBe(true)
    expect(r.pack).toMatchObject({ from: 'download', version: '1.3.0', tag: 'v1.3.0' })
    expect(r.source).toMatchObject({ from: 'asset', file: 'WorldBoxSuite-mods-1.3.0.zip', sha256: sha, bytes: zip.byteLength, checkedWith: ['WorldBoxSuite-mods-1.3.0.zip.sha256', 'GitHub'] })
    expect(gh.asked).not.toContain(ZIPBALL)
    expect(existsSync(path.join(r.pack.dir, 'expansions', 'ModernAge', 'mod.json'))).toBe(true)
    expect(packSource(r.pack)?.sha256).toBe(sha)
    expect(availablePacks(wbPaths({}, 'linux', tmp()), data)[0]).toMatchObject({ version: '1.3.0', checked: 'sha256' })
    // there already: nothing downloaded again
    const again = github(releaseWithAsset(zip, { digest: sha }), {})
    expect((await fetchLatestPack(data, again, null)).fresh).toBe(false)
    expect(again.asked).toHaveLength(1)
  })

  it('works with only the .sha256 file, or only GitHub\'s digest', async () => {
    const zip = modsZip()
    const sha = sha256Hex(zip)
    const a = github(releaseWithAsset(zip), { [`${ASSET_BASE}WorldBoxSuite-mods-1.3.0.zip`]: zip, [`${ASSET_BASE}WorldBoxSuite-mods-1.3.0.zip.sha256`]: sha })
    expect((await fetchLatestPack(tmp(), a, null)).source).toMatchObject({ from: 'asset', checkedWith: ['WorldBoxSuite-mods-1.3.0.zip.sha256'] })
    const b = github(releaseWithAsset(zip, { digest: sha, noSha: true }), { [`${ASSET_BASE}WorldBoxSuite-mods-1.3.0.zip`]: zip })
    expect((await fetchLatestPack(tmp(), b, null)).source).toMatchObject({ from: 'asset', checkedWith: ['GitHub'] })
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
    await expect(fetchLatestPack(data, sameSize, null)).rejects.toThrow(/doesn't match its sha256/)
    expect(sameSize.asked).not.toContain(ZIPBALL)
    // a different size is caught before the hash
    await expect(fetchLatestPack(data, gh, null)).rejects.toBeInstanceOf(ChecksumError)
    // nothing was kept
    expect(existsSync(path.join(data, 'suite-packs')) ? readdirSync(path.join(data, 'suite-packs')) : []).toEqual([])
  })

  it('refuses when the .sha256 file and GitHub disagree, or the .sha256 file names another file', async () => {
    const zip = modsZip()
    const sha = sha256Hex(zip)
    const files = { [`${ASSET_BASE}WorldBoxSuite-mods-1.3.0.zip`]: zip, [`${ASSET_BASE}WorldBoxSuite-mods-1.3.0.zip.sha256`]: `${sha}  WorldBoxSuite-mods-1.3.0.zip` }
    await expect(fetchLatestPack(tmp(), github(releaseWithAsset(zip, { digest: 'b'.repeat(64) }), files), null)).rejects.toThrow(/disagree/)
    await expect(fetchLatestPack(tmp(), github(releaseWithAsset(zip), { ...files, [`${ASSET_BASE}WorldBoxSuite-mods-1.3.0.zip.sha256`]: `${sha}  something-else.zip` }), null)).rejects.toThrow(/doesn't give a sha256/)
  })

  it('falls back to the source zip for an older release without the mods zip, checked by its contents', async () => {
    const zb = sourceZip()
    const gh = github(JSON.parse(readFileSync(path.join(FIX, 'release-old.json'), 'utf-8')), { [ZIPBALL]: zb })
    const data = tmp()
    const r = await fetchLatestPack(data, gh, null)
    expect(r.source).toMatchObject({ from: 'zipball', sha256: sha256Hex(zb) })
    expect(existsSync(path.join(r.pack.dir, 'app'))).toBe(false)
    expect(availablePacks(wbPaths({}, 'linux', tmp()), data)[0]).toMatchObject({ version: '1.3.0', checked: 'contents' })
    // and a source zip without the mods is still refused
    const empty = github(JSON.parse(readFileSync(path.join(FIX, 'release-old.json'), 'utf-8')), { [ZIPBALL]: writeZip([{ name: 'x-y-z/README.md', data: Buffer.from('hi') }]) })
    await expect(fetchLatestPack(tmp(), empty, null)).rejects.toThrow(/didn't have the mods/)
  })

  it('treats a mods zip with nothing to check it against like an older release', async () => {
    const zip = modsZip()
    const zb = sourceZip()
    const gh = github(releaseWithAsset(zip, { noSha: true }), { [`${ASSET_BASE}WorldBoxSuite-mods-1.3.0.zip`]: zip, [ZIPBALL]: zb })
    const r = await fetchLatestPack(tmp(), gh, null)
    expect(r.source?.from).toBe('zipball')
    expect(gh.asked).not.toContain(`${ASSET_BASE}WorldBoxSuite-mods-1.3.0.zip`)
  })
})

describe('signed releases (the publisher key in the app)', () => {
  const keyPair = () => {
    const { privateKey, publicKey } = generateKeyPairSync('ed25519')
    return { privateKey, x: publicKey.export({ format: 'jwk' }).x as string }
  }
  const SIG_URL = `${ASSET_BASE}WorldBoxSuite-mods-1.3.0.zip.sha256.sig`
  const sigOf = (text: string, k: KeyObject) => sign(null, Buffer.from(text), k).toString('base64') + '\n'
  function signedRelease(zip: Uint8Array, opts: { noSig?: boolean } = {}) {
    const json = releaseWithAsset(zip, { digest: sha256Hex(zip) })
    if (!opts.noSig) json.assets.push({ name: 'WorldBoxSuite-mods-1.3.0.zip.sha256.sig', size: 89, content_type: 'text/plain', browser_download_url: SIG_URL })
    return json
  }

  it('uses a download whose checksum file is signed by the key, and says so', async () => {
    const { privateKey, x } = keyPair()
    const zip = modsZip()
    const shaText = `${sha256Hex(zip)}  WorldBoxSuite-mods-1.3.0.zip\n`
    const gh = github(signedRelease(zip), { [`${ASSET_BASE}WorldBoxSuite-mods-1.3.0.zip`]: zip, [`${ASSET_BASE}WorldBoxSuite-mods-1.3.0.zip.sha256`]: shaText, [SIG_URL]: sigOf(shaText, privateKey) })
    expect(parseRelease(signedRelease(zip)).modsSig?.name).toBe(modsSigName('1.3.0'))
    const data = tmp()
    const r = await fetchLatestPack(data, gh, x)
    expect(r.source).toMatchObject({ from: 'asset', signed: true, checkedWith: ['WorldBoxSuite-mods-1.3.0.zip.sha256.sig', 'WorldBoxSuite-mods-1.3.0.zip.sha256', 'GitHub'] })
    expect(availablePacks(wbPaths({}, 'linux', tmp()), data)[0]).toMatchObject({ version: '1.3.0', checked: 'signed' })
  })

  it('refuses a signature by another key, a missing one, and a changed checksum file under an old signature', async () => {
    const { privateKey, x } = keyPair()
    const other = keyPair()
    const zip = modsZip()
    const shaText = `${sha256Hex(zip)}  WorldBoxSuite-mods-1.3.0.zip\n`
    const files = { [`${ASSET_BASE}WorldBoxSuite-mods-1.3.0.zip`]: zip, [`${ASSET_BASE}WorldBoxSuite-mods-1.3.0.zip.sha256`]: shaText, [ZIPBALL]: sourceZip() }
    const byOther = github(signedRelease(zip), { ...files, [SIG_URL]: sigOf(shaText, other.privateKey) })
    await expect(fetchLatestPack(tmp(), byOther, x)).rejects.toThrow(/isn't signed by its publisher/)
    expect(byOther.asked).not.toContain(`${ASSET_BASE}WorldBoxSuite-mods-1.3.0.zip`)
    const noSig = github(signedRelease(zip, { noSig: true }), files)
    await expect(fetchLatestPack(tmp(), noSig, x)).rejects.toThrow(/isn't signed by its publisher/)
    // someone swaps the zip and writes its sha256 into the checksum file, keeping the old signature
    const swapped = modsZip('6.6.6')
    const swappedSha = `${sha256Hex(swapped)}  WorldBoxSuite-mods-1.3.0.zip\n`
    const replaced = github(releaseWithAsset(swapped, { digest: sha256Hex(swapped) }), {})
    replaced.json = async () => { const j = releaseWithAsset(swapped, { digest: sha256Hex(swapped) }); j.assets.push({ name: 'WorldBoxSuite-mods-1.3.0.zip.sha256.sig', size: 89, browser_download_url: SIG_URL }); return j }
    const swappedFetch = github(await replaced.json(''), { [`${ASSET_BASE}WorldBoxSuite-mods-1.3.0.zip`]: swapped, [`${ASSET_BASE}WorldBoxSuite-mods-1.3.0.zip.sha256`]: swappedSha, [SIG_URL]: sigOf(shaText, privateKey) })
    await expect(fetchLatestPack(tmp(), swappedFetch, x)).rejects.toBeInstanceOf(ChecksumError)
    for (const g of [byOther, noSig, swappedFetch]) expect(g.asked).not.toContain(ZIPBALL)
  })

  it('this build carries the key, so by default an unsigned release (like 1.2.6) is refused', async () => {
    expect(isChecksumsKey(BRAND.checksumsKey)).toBe(true)
    const zip = modsZip()
    const gh = github(signedRelease(zip, { noSig: true }), { [`${ASSET_BASE}WorldBoxSuite-mods-1.3.0.zip`]: zip, [`${ASSET_BASE}WorldBoxSuite-mods-1.3.0.zip.sha256`]: sha256Hex(zip), [ZIPBALL]: sourceZip() })
    await expect(fetchLatestPack(tmp(), gh)).rejects.toThrow(/isn't signed by its publisher/)
    expect(gh.asked).not.toContain(ZIPBALL)
  })

  it('never falls back to the source zip of an older release once the app has the key', async () => {
    const { x } = keyPair()
    const gh = github(JSON.parse(readFileSync(path.join(FIX, 'release-old.json'), 'utf-8')), { [ZIPBALL]: sourceZip() })
    const data = tmp()
    await expect(fetchLatestPack(data, gh, x)).rejects.toThrow(/isn't signed by its publisher/)
    expect(gh.asked).not.toContain(ZIPBALL)
    expect(existsSync(path.join(data, 'suite-packs')) ? readdirSync(path.join(data, 'suite-packs')) : []).toEqual([])
  })

  it('without a key (none made yet) a signature is not needed, and a broken key refuses everything', async () => {
    const zip = modsZip()
    const sha = sha256Hex(zip)
    const files = { [`${ASSET_BASE}WorldBoxSuite-mods-1.3.0.zip`]: zip, [`${ASSET_BASE}WorldBoxSuite-mods-1.3.0.zip.sha256`]: `${sha}  WorldBoxSuite-mods-1.3.0.zip` }
    const r = await fetchLatestPack(tmp(), github(signedRelease(zip, { noSig: true }), files), null)
    expect(r.source).toMatchObject({ from: 'asset', checkedWith: ['WorldBoxSuite-mods-1.3.0.zip.sha256', 'GitHub'] })
    expect(r.source?.signed).toBeUndefined()
    await expect(fetchLatestPack(tmp(), github(signedRelease(zip), files), 'not-a-key')).rejects.toThrow(/damaged release key/)
  })
})
