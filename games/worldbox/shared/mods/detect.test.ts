import { existsSync, mkdirSync } from 'fs'
import path from 'path'
import { afterEach, describe, expect, it } from 'vitest'
import {
  detectUserData, findGameInstalls, gameInstallFromPath, gameRootFromPicked, layoutFromRoot, steamRootCandidates, userDataCandidates,
} from './detect'
import { defaultHost } from './host'
import { cleanupTemp, fakeHost, REAL_GAME, tempDir, write } from './testUtil'

afterEach(cleanupTemp)

function libraryVdf(paths: string[], withApp: string[]): string {
  const entries = paths.map((p, i) => `"${i}"\n{\n"path" "${p.replace(/\\/g, '\\\\')}"\n"apps"\n{\n${withApp.includes(p) ? '"1206560" "1"' : '"730" "1"'}\n}\n}`)
  return `"libraryfolders"\n{\n${entries.join('\n')}\n}\n`
}

function makeWbAt(library: string, installDir = 'worldbox', buildId = '123'): string {
  const root = path.join(library, 'steamapps', 'common', installDir)
  mkdirSync(path.join(root, 'worldbox_Data', 'StreamingAssets'), { recursive: true })
  write(path.join(library, 'steamapps', 'appmanifest_1206560.acf'), `"AppState"\n{\n"appid" "1206560"\n"installdir" "${installDir}"\n"buildid" "${buildId}"\n}\n`)
  return root
}

describe('layout', () => {
  it('matches NML paths on Windows', () => {
    const g = layoutFromRoot('win32', 'D:\\S\\steamapps\\common\\worldbox')
    expect(g.nmlDll).toBe('D:\\S\\steamapps\\common\\worldbox\\worldbox_Data\\StreamingAssets\\mods\\NeoModLoader.dll')
    expect(g.compileRecordsPath).toBe('D:\\S\\steamapps\\common\\worldbox\\worldbox_Data\\StreamingAssets\\mods\\NML\\mod_compile_records.json')
    expect(g.modsDir).toBe('D:\\S\\steamapps\\common\\worldbox\\Mods')
    expect(g.workshopDir).toBe('D:\\S\\steamapps\\workshop\\content\\1206560')
  })

  it('uses worldbox.app on macOS', () => {
    const g = layoutFromRoot('darwin', '/Users/a/Library/Application Support/Steam/steamapps/common/worldbox')
    expect(g.streamingAssets).toBe('/Users/a/Library/Application Support/Steam/steamapps/common/worldbox/worldbox.app/Contents/Resources/Data/StreamingAssets')
    expect(g.modsDir).toBe('/Users/a/Library/Application Support/Steam/steamapps/common/worldbox/Mods')
  })

  it('turns any picked folder into the game root', () => {
    const root = 'D:\\S\\steamapps\\common\\worldbox'
    for (const picked of [root, `${root}\\`, `${root}\\worldbox_Data`, `${root}\\worldbox_Data\\StreamingAssets`, `${root}\\worldbox_Data\\StreamingAssets\\mods`, `${root}\\Mods`, `${root}\\Mods_Disabled`]) {
      expect(gameRootFromPicked('win32', picked)).toBe(root)
    }
    const mac = '/x/steamapps/common/worldbox'
    for (const picked of [`${mac}/worldbox.app`, `${mac}/worldbox.app/Contents`, `${mac}/worldbox.app/Contents/Resources/Data`, `${mac}/worldbox.app/Contents/Resources/Data/StreamingAssets`, `${mac}/Mods`]) {
      expect(gameRootFromPicked('darwin', picked)).toBe(mac)
    }
  })
})

describe('findGameInstalls', () => {
  // Windows layouts on the real file system only line up on Windows
  it.skipIf(process.platform !== 'win32')('follows the registry Steam path and libraryfolders.vdf to another library', async () => {
    const t = tempDir()
    const steam = path.join(t, 'Steam')
    const lib2 = path.join(t, 'Lib2')
    mkdirSync(path.join(steam, 'steamapps'), { recursive: true })
    write(path.join(steam, 'steamapps', 'libraryfolders.vdf'), libraryVdf([steam, lib2], [lib2]))
    const root = makeWbAt(lib2, 'worldbox', '19962337')
    const host = fakeHost({
      platform: 'win32', home: t,
      env: { 'ProgramFiles(x86)': path.join(t, 'none86'), ProgramFiles: path.join(t, 'none') },
      readRegistry: async (key, value) => (key.startsWith('HKCU') && value === 'SteamPath' ? steam.replace(/\\/g, '/') : null),
    })
    const found = await findGameInstalls(host)
    // drive-letter fallbacks may also find a real install on this machine; ours must be first
    expect(found[0].root).toBe(root)
    expect(found[0].manifest?.buildId).toBe('19962337')
    expect(found[0].steamRoot).toBe(path.normalize(steam))
  })

  // Windows layouts on the real file system only line up on Windows
  it.skipIf(process.platform !== 'win32')('honours a custom installdir from the manifest', async () => {
    const t = tempDir()
    const steam = path.join(t, 'Steam')
    mkdirSync(path.join(steam, 'steamapps'), { recursive: true })
    const root = makeWbAt(steam, 'WorldBox Renamed')
    const host = fakeHost({ platform: 'win32', home: t, env: { 'ProgramFiles(x86)': t, ProgramFiles: t } })
    const found = await findGameInstalls(host)
    expect(found[0].root).toBe(root)
  })

  it('finds Flatpak Steam on Linux', async () => {
    const home = tempDir()
    const steam = path.join(home, '.var', 'app', 'com.valvesoftware.Steam', '.local', 'share', 'Steam')
    mkdirSync(path.join(steam, 'steamapps'), { recursive: true })
    makeWbAt(steam)
    const host = fakeHost({ platform: 'linux', home })
    const cands = await steamRootCandidates(host)
    expect(cands.some(c => c.includes('com.valvesoftware.Steam'))).toBe(true)
    const found = await findGameInstalls(host)
    expect(found).toHaveLength(1)
    expect(found[0].steamRoot).toContain('com.valvesoftware.Steam')
  })

  // Windows layouts on the real file system only line up on Windows
  it.skipIf(process.platform !== 'win32')('accepts a folder the user picked and reads its manifest', async () => {
    const t = tempDir()
    const root = makeWbAt(t, 'worldbox', '42')
    const g = await gameInstallFromPath('win32', path.join(root, 'worldbox_Data'))
    expect(g?.root).toBe(root)
    expect(g?.manifest?.buildId).toBe('42')
    expect(await gameInstallFromPath('win32', t)).toBeNull()
  })
})

describe('user data', () => {
  // Windows layouts on the real file system only line up on Windows
  it.skipIf(process.platform !== 'win32')('uses LocalLow on Windows', async () => {
    const t = tempDir()
    const dir = path.join(t, 'AppData', 'LocalLow', 'mkarpenko', 'WorldBox')
    mkdirSync(dir, { recursive: true })
    const u = await detectUserData(fakeHost({ platform: 'win32', home: 'unused', env: { USERPROFILE: t } }))
    expect(u.exists).toBe(true)
    expect(u.playerLog).toBe(path.join(dir, 'Player.log'))
    expect(u.saves).toBe(path.join(dir, 'saves'))
  })

  it('puts the macOS log under Library/Logs', () => {
    const [c] = userDataCandidates(fakeHost({ platform: 'darwin', home: '/Users/a' }))
    expect(c.dir).toBe('/Users/a/Library/Application Support/mkarpenko/WorldBox')
    expect(c.playerLog).toBe('/Users/a/Library/Logs/mkarpenko/WorldBox/Player.log')
  })

  it('uses XDG_CONFIG_HOME on Linux and offers the Proton prefix', () => {
    const host = fakeHost({ platform: 'linux', home: '/home/a', env: { XDG_CONFIG_HOME: '/cfg' } })
    const install = { ...layoutFromRoot('linux', '/lib/steamapps/common/worldbox'), libraryDir: '/lib' }
    const c = userDataCandidates(host, [install])
    expect(c[0].dir).toBe('/cfg/unity3d/mkarpenko/WorldBox')
    expect(c[1].dir).toBe('/lib/steamapps/compatdata/1206560/pfx/drive_c/users/steamuser/AppData/LocalLow/mkarpenko/WorldBox')
  })

  // Linux, both folders there: which build is installed decides (Steam's "Force compatibility
  // tool" swaps the build, an older folder of the other one stays)
  function bothFolders(exe: string) {
    const t = tempDir()
    const lib = path.join(t, 'lib')
    const root = path.join(lib, 'steamapps', 'common', 'worldbox')
    write(path.join(root, exe), '')
    const install = { ...layoutFromRoot('linux', root), libraryDir: lib }
    const host = fakeHost({ platform: 'linux', home: path.join(t, 'home') })
    const [native, pfx] = userDataCandidates(host, [install])
    return { host, install, native: native.dir, pfx: pfx.dir }
  }

  it('the Linux build uses ~/.config/unity3d even when an old Proton prefix is there', async () => {
    const b = bothFolders('worldbox.x86_64')
    mkdirSync(b.native, { recursive: true })
    mkdirSync(b.pfx, { recursive: true })
    expect((await detectUserData(b.host, [b.install])).dir).toBe(b.native)
  })

  it('the Windows build through Proton uses the prefix even when an old ~/.config/unity3d is there', async () => {
    const b = bothFolders('worldbox.exe')
    mkdirSync(b.native, { recursive: true })
    mkdirSync(b.pfx, { recursive: true })
    expect(await detectUserData(b.host, [b.install])).toMatchObject({ dir: b.pfx, exists: true })
  })

  it('the Windows build through Proton points at the prefix before the game made it', async () => {
    const b = bothFolders('worldbox.exe')
    expect(await detectUserData(b.host, [b.install])).toMatchObject({ dir: b.pfx, exists: false })
  })

  it('falls back to the first candidate when nothing exists', async () => {
    const u = await detectUserData(fakeHost({ platform: 'linux', home: tempDir() }))
    expect(u.exists).toBe(false)
  })
})

describe.skipIf(!existsSync(REAL_GAME))('this machine (read-only)', () => {
  it('finds the real Steam install', async () => {
    const found = await findGameInstalls(defaultHost())
    expect(found.some(f => f.root.toLowerCase() === REAL_GAME.toLowerCase())).toBe(true)
    expect(found[0].manifest?.appId).toBe('1206560')
  })
})
