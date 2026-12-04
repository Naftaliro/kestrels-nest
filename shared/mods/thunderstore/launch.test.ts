// Finding a Windows-only Steam game and starting it with a BepInEx profile, on fake trees:
// Windows, Linux (the Windows build through Proton), a second library, and Flatpak Steam.
import { describe, expect, it } from 'vitest'
import { clientLaunch, detectSteamClientInstalls, toWinePath, type FsProbe, type SteamClientGame } from './launch'
import { steamRootCandidates } from '../../steam/roots'

const LC: SteamClientGame = { appId: 1966720, installDir: 'Lethal Company', exe: { win32: 'Lethal Company.exe' }, name: 'Lethal Company' }

const manifest = (installDir: string, buildId = '16935172', flags = 4) =>
  `"AppState"\n{\n\t"appid"\t\t"1966720"\n\t"name"\t\t"Lethal Company"\n\t"StateFlags"\t\t"${flags}"\n\t"installdir"\t\t"${installDir}"\n\t"buildid"\t\t"${buildId}"\n}\n`
const libraries = (...paths: string[]) => `"libraryfolders"\n{\n${paths.map((p, i) => `\t"${i}"\n\t{\n\t\t"path"\t\t"${p.replace(/\\/g, '\\\\')}"\n\t\t"apps"\n\t\t{\n\t\t}\n\t}\n`).join('')}}\n`

function tree(files: Record<string, string>): FsProbe {
  const all = new Set<string>()
  for (const f of Object.keys(files)) {
    const parts = f.split(/[\\/]/)
    for (let i = 1; i <= parts.length; i++) all.add(parts.slice(0, i).join(f.includes('\\') ? '\\' : '/'))
  }
  return { exists: p => all.has(p), readText: p => files[p] }
}

describe('finding the game', () => {
  it('Windows: in a second library on another drive', () => {
    const fs = tree({
      'C:\\Program Files (x86)\\Steam\\steamapps\\libraryfolders.vdf': libraries('C:\\Program Files (x86)\\Steam', 'D:\\SteamLibrary'),
      'D:\\SteamLibrary\\steamapps\\appmanifest_1966720.acf': manifest('Lethal Company'),
      'D:\\SteamLibrary\\steamapps\\common\\Lethal Company\\Lethal Company.exe': 'MZ',
    })
    const found = detectSteamClientInstalls('win32', steamRootCandidates('win32', {}), fs, LC)
    expect(found).toHaveLength(1)
    expect(found[0]).toMatchObject({ runtime: 'windows', library: 'D:\\SteamLibrary', gameDir: 'D:\\SteamLibrary\\steamapps\\common\\Lethal Company', buildId: '16935172', fullyInstalled: true })
  })

  it('Linux: the Windows build is played through Proton (there is no Linux build)', () => {
    const fs = tree({
      '/home/u/.local/share/Steam/steamapps/libraryfolders.vdf': libraries('/home/u/.local/share/Steam'),
      '/home/u/.local/share/Steam/steamapps/appmanifest_1966720.acf': manifest('Lethal Company', '1', 6),
      '/home/u/.local/share/Steam/steamapps/common/Lethal Company/Lethal Company.exe': 'MZ',
    })
    const found = detectSteamClientInstalls('linux', steamRootCandidates('linux', { HOME: '/home/u' }), fs, LC)
    expect(found).toHaveLength(1)
    expect(found[0]).toMatchObject({ runtime: 'proton', exe: '/home/u/.local/share/Steam/steamapps/common/Lethal Company/Lethal Company.exe', fullyInstalled: true })
  })

  it('Linux: Flatpak Steam, and an install Steam is still downloading', () => {
    const root = '/home/u/.var/app/com.valvesoftware.Steam/.local/share/Steam'
    const fs = tree({
      [`${root}/steamapps/libraryfolders.vdf`]: libraries(root),
      [`${root}/steamapps/appmanifest_1966720.acf`]: manifest('Lethal Company', '2', 1026),
      [`${root}/steamapps/common/Lethal Company/Lethal Company.exe`]: 'MZ',
    })
    const found = detectSteamClientInstalls('linux', steamRootCandidates('linux', { HOME: '/home/u' }), fs, LC)
    expect(found[0]).toMatchObject({ runtime: 'proton', fullyInstalled: false })
    expect(found[0].steamRoot.flavor).toBe('flatpak')
  })

  it('nothing when only the manifest is there (uninstalled files)', () => {
    const fs = tree({ 'C:\\Program Files (x86)\\Steam\\steamapps\\appmanifest_1966720.acf': manifest('Lethal Company') })
    expect(detectSteamClientInstalls('win32', steamRootCandidates('win32', {}), fs, LC)).toEqual([])
  })
})

describe('starting it with a mod profile', () => {
  const win = { steamRoot: { path: 'C:\\Program Files (x86)\\Steam', flavor: 'windows' as const }, library: 'C:\\Program Files (x86)\\Steam', gameDir: 'C:\\x', exe: 'C:\\x\\Lethal Company.exe', runtime: 'windows' as const, fullyInstalled: true }
  const proton = { steamRoot: { path: '/home/u/.local/share/Steam', flavor: 'native' as const }, library: '/home/u/.local/share/Steam', gameDir: '/g', exe: '/g/Lethal Company.exe', runtime: 'proton' as const, fullyInstalled: true }

  it('Windows: through steam.exe with the doorstop switches, no launch option needed', () => {
    const s = clientLaunch(win, LC, { modded: true, profileDir: 'C:\\Users\\me\\AppData\\Roaming\\GameHub\\games\\lethalcompany\\profiles\\p-abc123' })
    expect(s.exe).toBe('C:\\Program Files (x86)\\Steam\\steam.exe')
    expect(s.args).toEqual(['-applaunch', '1966720', '--doorstop-enabled', 'true', '--doorstop-target-assembly', 'C:\\Users\\me\\AppData\\Roaming\\GameHub\\games\\lethalcompany\\profiles\\p-abc123\\BepInEx\\core\\BepInEx.Preloader.dll'])
    expect(s.launchOptions).toBeUndefined()
    expect(clientLaunch(win, LC, { modded: false }).args).toEqual(['-applaunch', '1966720', '--doorstop-enabled', 'false'])
  })

  it('Proton: the profile as a Z:\\ path, and the launch option unless our fix is in the prefix', () => {
    const s = clientLaunch(proton, LC, { modded: true, profileDir: '/home/u/.config/GameHub/games/lethalcompany/profiles/p-abc123' })
    expect(s.exe).toBe('steam')
    expect(s.args.slice(-1)[0]).toBe('Z:\\home\\u\\.config\\GameHub\\games\\lethalcompany\\profiles\\p-abc123\\BepInEx\\core\\BepInEx.Preloader.dll')
    expect(s.launchOptions).toBe('WINEDLLOVERRIDES="winhttp=n,b" %command%')
    expect(s.warnings[0]).toContain('Set Steam launch options for Lethal Company')
    const fixed = clientLaunch(proton, LC, { modded: true, profileDir: '/p', protonOverrideInPrefix: true })
    expect(fixed.launchOptions).toBeUndefined()
    expect(fixed.warnings).toEqual([])
    expect(clientLaunch(proton, LC, { modded: false }).launchOptions).toBeUndefined()
    expect(toWinePath('/a/b')).toBe('Z:\\a\\b')
  })

  it('Flatpak Steam: says when it cannot see the profile folder', () => {
    const fp = { ...proton, steamRoot: { path: '/home/u/.var/app/com.valvesoftware.Steam/.local/share/Steam', flavor: 'flatpak' as const }, library: '/home/u/.var/app/com.valvesoftware.Steam/.local/share/Steam' }
    const s = clientLaunch(fp, LC, { modded: true, profileDir: '/mnt/data/profiles/p-abc123', protonOverrideInPrefix: true })
    expect(s.exe).toBe('flatpak')
    expect(s.args.slice(0, 4)).toEqual(['run', 'com.valvesoftware.Steam', '-applaunch', '1966720'])
    expect(s.warnings.join(' ')).toContain('flatpak override --user --filesystem=/mnt/data/profiles/p-abc123')
  })
})
