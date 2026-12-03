// Steam on Linux (native, Flatpak, Snap), library folders and Proton prefixes, on fake folder
// trees. The trees are real folders in the temp folder, but every path is built the way the OS
// under test builds them, so this runs the Linux logic on Windows and the other way round.

import { describe, it, expect, vi } from 'vitest'
import { mkdtempSync, mkdirSync, writeFileSync, existsSync, readFileSync, realpathSync, symlinkSync } from 'fs'
import { tmpdir } from 'os'
import { join, sep } from 'path'
import {
  linuxSteamRootCandidates, existingSteamRoots, libraryFolders, findProtonPrefix, protonPrefixIn,
  windowsUserPath, isFlatpakSteam, type FsLike,
} from './locations'

vi.mock('electron', () => ({ app: { getPath: () => tmpdir() } }))

const realFs: FsLike = {
  exists: p => existsSync(p),
  readText: p => { try { return readFileSync(p, 'utf-8') } catch { return null } },
  realPath: p => realpathSync.native(p),
}

// a fake home folder; `dirs` are made under it, written with / like on Linux
function fakeHome(dirs: string[], files: Record<string, string> = {}): string {
  const home = mkdtempSync(join(tmpdir(), 'gh-home-'))
  for (const d of dirs) mkdirSync(join(home, ...d.split('/')), { recursive: true })
  for (const [f, text] of Object.entries(files)) {
    mkdirSync(join(home, ...f.split('/').slice(0, -1)), { recursive: true })
    writeFileSync(join(home, ...f.split('/')), text)
  }
  return home
}

const vdf = (paths: string[]) => `"libraryfolders"
{
${paths.map((p, i) => `\t"${i}"\n\t{\n\t\t"path"\t\t"${p.replace(/\\/g, '\\\\')}"\n\t\t"apps"\n\t\t{\n\t\t\t"108600"\t\t"1"\n\t\t}\n\t}`).join('\n')}
}`

describe('Steam on Linux', () => {
  it('knows the native, Flatpak and Snap places, native first', () => {
    const c = linuxSteamRootCandidates('/home/sam')
    expect(c).toEqual([
      '/home/sam/.local/share/Steam',
      '/home/sam/.steam/steam',
      '/home/sam/.steam/root',
      '/home/sam/.steam/debian-installation',
      '/home/sam/.var/app/com.valvesoftware.Steam/.local/share/Steam',
      '/home/sam/.var/app/com.valvesoftware.Steam/data/Steam',
      '/home/sam/snap/steam/common/.local/share/Steam',
    ])
    expect(isFlatpakSteam(c[4])).toBe(true)
    expect(isFlatpakSteam(c[0])).toBe(false)
    // XDG_DATA_HOME moves the native one
    expect(linuxSteamRootCandidates('/home/sam', '/data/sam')[0]).toBe('/data/sam/Steam')
  })

  it('finds the Flatpak Steam when it is the only one', () => {
    const home = fakeHome(['.var/app/com.valvesoftware.Steam/.local/share/Steam/steamapps'])
    const roots = existingSteamRoots(linuxSteamRootCandidates(home), realFs)
    expect(roots).toHaveLength(1)
    expect(isFlatpakSteam(roots[0])).toBe(true)
  })

  it('counts ~/.steam/steam once when it links to ~/.local/share/Steam', () => {
    // (the native folder comes first in the list, so it's the one kept)
    const home = fakeHome(['.local/share/Steam/steamapps', '.steam'])
    let linked = true
    try { symlinkSync(join(home, '.local', 'share', 'Steam'), join(home, '.steam', 'steam'), 'junction') } catch { linked = false }
    const roots = existingSteamRoots(linuxSteamRootCandidates(home), realFs)
    // where links can't be made (some Windows setups) there's only the one folder anyway
    expect(roots).toHaveLength(1)
    if (linked) expect(roots[0].split(sep).join('/')).toContain('.local/share/Steam')
  })

  it("reads every library from libraryfolders.vdf, skipping ones that aren't there", () => {
    const home = fakeHome(['.local/share/Steam/steamapps', 'games/SteamLibrary/steamapps'])
    const second = join(home, 'games', 'SteamLibrary')
    writeFileSync(join(home, '.local', 'share', 'Steam', 'steamapps', 'libraryfolders.vdf'), vdf([join(home, '.local', 'share', 'Steam'), second, '/mnt/unplugged/SteamLibrary']))
    const roots = existingSteamRoots(linuxSteamRootCandidates(home), realFs)
    const libs = libraryFolders(roots, realFs)
    expect(libs.map(l => l.replace(/\\/g, '/'))).toEqual([
      `${home.replace(/\\/g, '/')}/.local/share/Steam`,
      second.replace(/\\/g, '/'),
    ])
  })

  it('reads a Windows libraryfolders.vdf (escaped backslashes)', () => {
    const text = vdf(['C:\\Program Files (x86)\\Steam', 'D:\\SteamLibrary'])
    const fs: FsLike = { exists: () => true, readText: () => text, realPath: p => p }
    expect(libraryFolders(['C:\\Program Files (x86)\\Steam'], fs)).toEqual(['C:\\Program Files (x86)\\Steam', 'D:\\SteamLibrary'])
  })
})

describe('Proton prefixes', () => {
  it('puts the prefix under compatdata/<appid>/pfx with steamuser inside', () => {
    expect(protonPrefixIn('/home/sam/.local/share/Steam', 892970)).toEqual({
      prefix: '/home/sam/.local/share/Steam/steamapps/compatdata/892970/pfx',
      userDir: '/home/sam/.local/share/Steam/steamapps/compatdata/892970/pfx/drive_c/users/steamuser',
    })
  })

  it("finds the prefix in the game's library first, else in any other", () => {
    const home = fakeHome([
      'lib1/steamapps/compatdata/892970/pfx/drive_c/users/steamuser',
      'lib2/steamapps/compatdata/892970/pfx/drive_c/users/steamuser',
      'lib2/steamapps/compatdata/108600/pfx/drive_c/users/steamuser',
    ])
    const lib1 = join(home, 'lib1'), lib2 = join(home, 'lib2')
    expect(findProtonPrefix([lib1, lib2], 892970, realFs, lib2)?.prefix).toContain('lib2')
    expect(findProtonPrefix([lib1, lib2], 892970, realFs)?.prefix).toContain('lib1')
    expect(findProtonPrefix([lib1], 108600, realFs)).toBeNull()
    expect(findProtonPrefix([lib1, lib2], 108600, realFs)?.prefix).toContain('lib2')
  })

  it("maps a Windows game's home-folder path into the prefix on Linux", () => {
    const proton = protonPrefixIn('/home/sam/.local/share/Steam', 892970)
    expect(windowsUserPath(['AppData', 'LocalLow', 'IronGate', 'Valheim'], { os: 'linux', home: '/home/sam', proton }))
      .toBe('/home/sam/.local/share/Steam/steamapps/compatdata/892970/pfx/drive_c/users/steamuser/AppData/LocalLow/IronGate/Valheim')
    expect(windowsUserPath(['Zomboid'], { os: 'windows', home: 'C:\\Users\\sam' })).toBe('C:\\Users\\sam\\Zomboid')
    // a Linux build without Proton: no Windows home folder at all
    expect(windowsUserPath(['Zomboid'], { os: 'linux', home: '/home/sam' })).toBeNull()
  })
})

describe('detection with Proton', () => {
  it('reports the prefix for a game played through Proton on Linux', async () => {
    const { detectFromDescriptor } = await import('./detect')
    const { gameById } = await import('../../../games/index')
    const home = fakeHome([
      'lib/steamapps/common/Valheim',
      'lib/steamapps/compatdata/892970/pfx/drive_c/users/steamuser',
    ], { 'lib/steamapps/common/Valheim/valheim.x86_64': 'x' })
    const lib = join(home, 'lib')
    const found = await detectFromDescriptor(gameById('valheim')!, 'linux', [lib], realFs)
    expect(found?.proton?.userDir.replace(/\\/g, '/')).toMatch(/compatdata\/892970\/pfx\/drive_c\/users\/steamuser$/)
    // the same install checked as Windows has no prefix
    writeFileSync(join(lib, 'steamapps', 'common', 'Valheim', 'valheim.exe'), 'x')
    expect((await detectFromDescriptor(gameById('valheim')!, 'win32', [lib], realFs))?.proton).toBeUndefined()
  })
})

describe('Steam library art', () => {
  it('finds the header and capsule in old and new cache layouts', async () => {
    const { findLibraryArt } = await import('./art')
    const home = fakeHome([], {
      'steam/appcache/librarycache/108600_header.jpg': 'x',
      'steam/appcache/librarycache/892970/abc123/library_600x900.jpg': 'x',
      'steam/appcache/librarycache/892970/header.jpg': 'x',
    })
    const root = join(home, 'steam')
    const pz = findLibraryArt([root], 108600, realFs)
    expect(pz.header).toContain('108600_header.jpg')
    expect(pz.capsule).toBeUndefined()
    const vh = findLibraryArt([root], 892970, realFs)
    expect(vh.header?.split(sep).join('/')).toMatch(/892970\/header\.jpg$/)
    expect(vh.capsule?.split(sep).join('/')).toMatch(/abc123\/library_600x900\.jpg$/)
  })
})
