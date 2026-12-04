import { existsSync, readFileSync } from 'fs'
import path from 'path'
import { afterEach, describe, expect, it } from 'vitest'
import { layoutFromRoot } from './detect'
import { installNml, nmlUpdateState, parseNmlRelease, readNmlStatus, readPeVersion, restoreNmlBackup, sha256, verifyNmlDownload, type NmlRelease } from './nml'
import { cleanupTemp, makeGame, REAL_GAME, tempDir, write } from './testUtil'

afterEach(cleanupTemp)

const REAL_DLL = path.join(layoutFromRoot('win32', REAL_GAME).nmlDll)
const hasRealDll = !!REAL_GAME && existsSync(REAL_DLL)

// Shape of api.github.com/repos/WorldBoxOpenMods/ModLoader/releases/latest (trimmed)
function releaseJson(over: Record<string, unknown> = {}, asset: Record<string, unknown> = {}) {
  return {
    tag_name: 'latest',
    name: 'v1.2.1.1-BugFix',
    body: '1.2.1.1\r\nThis is always the latest release. No changelog here.',
    published_at: '2026-10-19T15:15:13Z',
    html_url: 'https://github.com/WorldBoxOpenMods/ModLoader/releases/tag/latest',
    assets: [
      { name: 'NeoModLoader.pdb', browser_download_url: 'https://github.com/WorldBoxOpenMods/ModLoader/releases/download/latest/NeoModLoader.pdb', digest: 'sha256:6c9e142007a8f9cd67f5f2548413c5022f09d129378cd97ddfba29c2b23fa7ba', size: 223952 },
      {
        name: 'NeoModLoader.dll',
        browser_download_url: 'https://github.com/WorldBoxOpenMods/ModLoader/releases/download/latest/NeoModLoader.dll',
        digest: 'sha256:1dfa185fb9632877698332fd4f8949f14adae30bfbb1941b7b87e81e9f69665c',
        size: 22753792,
        ...asset,
      },
    ],
    ...over,
  }
}

describe('parseNmlRelease', () => {
  it('reads version, url and checksum', () => {
    expect(parseNmlRelease(releaseJson())).toMatchObject({
      version: '1.2.1.1', tag: 'latest', sha256: '1dfa185fb9632877698332fd4f8949f14adae30bfbb1941b7b87e81e9f69665c', sizeBytes: 22753792,
    })
  })

  it('refuses releases it cannot verify or that point elsewhere', () => {
    expect(() => parseNmlRelease(releaseJson({}, { digest: undefined }))).toThrow(/checksum/)
    expect(() => parseNmlRelease(releaseJson({}, { browser_download_url: 'https://evil.example/NeoModLoader.dll' }))).toThrow(/Unexpected download/)
    expect(() => parseNmlRelease(releaseJson({}, { browser_download_url: 'http://github.com/WorldBoxOpenMods/ModLoader/releases/download/latest/NeoModLoader.dll' }))).toThrow(/Unexpected download/)
    expect(() => parseNmlRelease(releaseJson({}, { size: 10 }))).toThrow(/size/)
    expect(() => parseNmlRelease({ assets: [] })).toThrow()
  })

  it('falls back to the release name for the version', () => {
    expect(parseNmlRelease(releaseJson({ body: 'notes' })).version).toBe('1.2.1.1')
  })
})

describe('status and install with a fake loader', () => {
  it('reports not installed, NCMS and memload variants', async () => {
    const g = makeGame(tempDir())
    expect((await readNmlStatus(g)).installed).toBe(false)
    write(path.join(g.nativeModsDir, 'NCMS_memload.dll'), 'x')
    write(path.join(g.nativeModsDir, 'NeoModLoader_memload.dll'), 'MZ-not-really')
    write(path.join(g.nmlDir, 'commit'), 'abc123\n')
    const s = await readNmlStatus(g)
    expect(s).toMatchObject({ installed: true, ncmsPresent: true, memloadVariant: true, lastRunCommit: 'abc123' })
    expect(nmlUpdateState(s, null)).toBe('unknown')
  })

  it('refuses a download that does not match', () => {
    const rel: NmlRelease = { version: '1', tag: 'latest', downloadUrl: 'x', sha256: sha256(Buffer.from('abc')), sizeBytes: 3 }
    expect(verifyNmlDownload(Buffer.from('abd'), rel)).toMatch(/checksum/)
    expect(verifyNmlDownload(Buffer.from('abcd'), rel)).toMatch(/bytes/)
    expect(verifyNmlDownload(Buffer.from('abc'), rel)).toMatch(/library/)
  })

  it('does not install while the game runs', async () => {
    const g = makeGame(tempDir())
    let fetched = false
    const res = await installNml({
      install: g, release: parseNmlRelease(releaseJson()), isGameRunning: async () => true,
      fetchBytes: async () => { fetched = true; return Buffer.alloc(0) },
    })
    expect(res.installed).toBe(false)
    expect(fetched).toBe(false)
  })

  it('leaves the memload build alone instead of adding a second loader next to it', async () => {
    const g = makeGame(tempDir())
    write(path.join(g.nativeModsDir, 'NeoModLoader_memload.dll'), 'MZ-not-really')
    let fetched = false
    const res = await installNml({
      install: g, release: parseNmlRelease(releaseJson()), isGameRunning: async () => false,
      fetchBytes: async () => { fetched = true; return Buffer.alloc(0) },
    })
    expect(res).toMatchObject({ installed: false, message: expect.stringMatching(/memload/) })
    expect(fetched).toBe(false)
    expect(existsSync(g.nmlDll)).toBe(false)
  })
})

describe.skipIf(!hasRealDll)('with the real NeoModLoader.dll (read-only)', () => {
  const real = hasRealDll ? readFileSync(REAL_DLL) : Buffer.alloc(0)

  it('reads the main version block, not an embedded assembly', () => {
    const v = readPeVersion(real)!
    expect(v.strings.ProductName).toBe('NeoModLoader')
    expect(v.fileVersion).toMatch(/^\d+\.\d+\.\d+\.\d+$/)
  })

  it('installs a verified download, keeps a backup, and can restore it', async () => {
    const g = makeGame(tempDir())
    write(g.nmlDll, 'old loader')
    const release: NmlRelease = { version: 'test', tag: 'latest', downloadUrl: 'https://github.com/x', sha256: sha256(real), sizeBytes: real.length }
    const res = await installNml({ install: g, release, isGameRunning: async () => false, fetchBytes: async () => real })
    expect(res.installed).toBe(true)
    expect(sha256(readFileSync(g.nmlDll))).toBe(release.sha256)
    expect(readFileSync(`${g.nmlDll}.bak`, 'utf8')).toBe('old loader')
    const status = await readNmlStatus(g)
    expect(nmlUpdateState(status, release)).toBe('up-to-date')
    expect(status.version).toBe(readPeVersion(real)!.strings.FileVersion)
    expect(status.hasBackup).toBe(true)
    expect(await restoreNmlBackup(g, async () => false)).toBe(true)
    expect(readFileSync(g.nmlDll, 'utf8')).toBe('old loader')
    // moved, not copied: nothing left to "go back" to until the next install
    expect((await readNmlStatus(g)).hasBackup).toBe(false)
    expect(await restoreNmlBackup(g, async () => false)).toBe(false)
  })
})
