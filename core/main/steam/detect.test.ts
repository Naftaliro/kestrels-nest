import { describe, it, expect, vi } from 'vitest'
import { mkdtempSync, mkdirSync, writeFileSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'

vi.mock('electron', () => ({ app: { getPath: () => tmpdir() } }))
const { findSteamApp, detectFromDescriptor } = await import('./detect')
const { gameById } = await import('../../../games/index')

// a pretend Steam library on disk
function library(apps: Array<{ appId: number; folder: string; files: string[]; buildId?: string; manifestFolder?: string }>) {
  const lib = mkdtempSync(join(tmpdir(), 'gh-steam-'))
  for (const a of apps) {
    const dir = join(lib, 'steamapps', 'common', a.folder)
    mkdirSync(dir, { recursive: true })
    for (const f of a.files) writeFileSync(join(dir, f), 'x')
    if (a.manifestFolder !== undefined || a.buildId) {
      writeFileSync(join(lib, 'steamapps', `appmanifest_${a.appId}.acf`),
        `"AppState"\n{\n\t"appid"\t\t"${a.appId}"\n\t"installdir"\t\t"${a.manifestFolder ?? a.folder}"\n\t"buildid"\t\t"${a.buildId || '1'}"\n\t"StateFlags"\t\t"4"\n}`)
    }
  }
  return lib
}

describe('finding a game from its descriptor', () => {
  it('uses the folder from the app manifest, and the build', () => {
    const lib = library([{ appId: 108600, folder: 'PZ Renamed', files: ['ProjectZomboid64.exe'], buildId: '26486631', manifestFolder: 'PZ Renamed' }])
    expect(findSteamApp([lib], 108600, 'ProjectZomboid', ['ProjectZomboid64.exe'])).toEqual({ dir: join(lib, 'steamapps', 'common', 'PZ Renamed'), library: lib, buildId: '26486631' })
  })

  it('falls back to the usual folder without a manifest, and needs a marker file', () => {
    const lib = library([{ appId: 108600, folder: 'ProjectZomboid', files: ['readme.txt'] }])
    expect(findSteamApp([lib], 108600, 'ProjectZomboid', ['ProjectZomboid64.exe'])).toBeNull()
    writeFileSync(join(lib, 'steamapps', 'common', 'ProjectZomboid', 'ProjectZomboid64.exe'), 'x')
    expect(findSteamApp([lib], 108600, 'ProjectZomboid', ['ProjectZomboid64.exe'])?.dir).toBe(join(lib, 'steamapps', 'common', 'ProjectZomboid'))
  })

  it('finds the client and the dedicated server across libraries', async () => {
    const a = library([{ appId: 892970, folder: 'Valheim', files: ['valheim.exe'] }])
    const b = library([{ appId: 896660, folder: 'Valheim dedicated server', files: ['valheim_server.exe'], manifestFolder: 'Valheim dedicated server' }])
    const found = await detectFromDescriptor(gameById('valheim')!, 'win32', [a, b])
    expect(found).toEqual({ dir: join(a, 'steamapps', 'common', 'Valheim'), library: a, serverDir: join(b, 'steamapps', 'common', 'Valheim dedicated server') })
    expect(await detectFromDescriptor(gameById('valheim')!, 'win32', [mkdtempSync(join(tmpdir(), 'gh-empty-'))])).toBeNull()
  })

  it('says so when only the dedicated server is there (a headless box)', async () => {
    const b = library([{ appId: 896660, folder: 'Valheim dedicated server', files: ['valheim_server.exe'], manifestFolder: 'Valheim dedicated server' }])
    const dir = join(b, 'steamapps', 'common', 'Valheim dedicated server')
    expect(await detectFromDescriptor(gameById('valheim')!, 'win32', [b])).toEqual({ dir, library: b, serverDir: dir, serverOnly: true })
  })
})
