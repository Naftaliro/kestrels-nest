// Lethal Company's facts and paths: the descriptor, its Thunderstore community, and where the
// game and its saves are on Windows and on Linux (the Windows build through Proton), on fake
// trees. The game isn't needed on this PC.
import { describe, expect, it } from 'vitest'
import { capabilitySupport, descriptorProblems } from '../index'
import { communityProblems, loaderAliasMap } from '../../shared/mods/thunderstore/community'
import { detectSteamClientInstalls, type FsProbe } from '../../shared/mods/thunderstore/launch'
import { steamRootCandidates } from '../../shared/steam/roots'
import { protonPrefixIn, windowsUserPath } from '../../core/main/steam/locations'
import { lethalCompanyGame } from './module'
import { LC_APP_ID, LC_COMMUNITY, LC_PROCESSES, LC_SAVE_FOLDER, LC_STEAM } from './shared/constants'
import { lethalCompanyMain } from './main'

const probe = (files: string[]): FsProbe => {
  const all = new Set<string>()
  for (const f of files) { const parts = f.split(/[\\/]/); for (let i = 1; i <= parts.length; i++) all.add(parts.slice(0, i).join(f.includes('\\') ? '\\' : '/')) }
  return { exists: p => all.has(p), readText: p => (p.endsWith('.acf') && all.has(p) ? '"AppState"\n{\n\t"appid"\t"1966720"\n\t"installdir"\t"Lethal Company"\n}\n' : undefined) }
}

describe('Lethal Company', () => {
  it('is a ready, mods-first game with no server, and the facts checked against Steam and Thunderstore', () => {
    expect(descriptorProblems(lethalCompanyGame)).toEqual([])
    expect(lethalCompanyGame).toMatchObject({ id: 'lethalcompany', status: 'ready', steamAppId: 1966720 })
    expect(lethalCompanyGame.capabilities).toEqual(['launch', 'mods', 'configs', 'saves', 'share'])
    expect(lethalCompanyGame.serverSteamAppId).toBeUndefined()
    expect(LC_COMMUNITY).toMatchObject({ id: 'lethal-company', loader: { fullName: 'BepInEx-BepInExPack', rootFolder: 'BepInExPack' } })
    expect(communityProblems(LC_COMMUNITY)).toEqual([])
    expect(loaderAliasMap(LC_COMMUNITY)['bbepis-bepinexpack']).toBe('BepInEx-BepInExPack')
    expect(LC_STEAM).toEqual({ appId: LC_APP_ID, installDir: 'Lethal Company', exe: { win32: 'Lethal Company.exe' }, name: 'Lethal Company' })
    expect(LC_PROCESSES).toEqual(['Lethal Company.exe'])
    expect(lethalCompanyMain.id).toBe('lethalcompany')
  })

  it('Windows: everything works', () => {
    for (const cap of lethalCompanyGame.capabilities) expect(capabilitySupport(lethalCompanyGame, 'win32', cap).usable).toBe(true)
  })

  it('Linux: plays through Proton; mods need our fix (labeled, opt-in), which makes the Mods tab work', () => {
    expect(capabilitySupport(lethalCompanyGame, 'linux', 'launch')).toMatchObject({ usable: true, level: 'proton' })
    const off = capabilitySupport(lethalCompanyGame, 'linux', 'mods')
    expect(off.usable).toBe(false)
    expect(off.fixes.map(f => f.id)).toEqual(['proton-mod-loader'])
    const fix = off.fixes[0]
    expect(fix.status).toBe('experimental')
    expect(fix.explanation).toMatch(/^Mods don't normally load under Proton/)
    expect(fix.changes.join(' ')).toContain('steamapps/compatdata/1966720/pfx/user.reg')
    expect(fix.changes.join(' ')).toContain('WINEDLLOVERRIDES="winhttp=n,b" %command%')
    expect(capabilitySupport(lethalCompanyGame, 'linux', 'mods', ['proton-mod-loader'])).toMatchObject({ usable: true, level: 'proton' })
    expect(capabilitySupport(lethalCompanyGame, 'darwin', 'launch').usable).toBe(false)
  })

  it('finds the game and its saves on Windows', () => {
    const lib = 'E:\\Games\\SteamLibrary'
    const fs = probe([`${lib}\\steamapps\\appmanifest_1966720.acf`, `${lib}\\steamapps\\common\\Lethal Company\\Lethal Company.exe`])
    const [c] = detectSteamClientInstalls('win32', [{ path: lib, flavor: 'windows' }], fs, LC_STEAM)
    expect(c).toMatchObject({ runtime: 'windows', gameDir: `${lib}\\steamapps\\common\\Lethal Company` })
    expect(windowsUserPath(LC_SAVE_FOLDER, { os: 'windows', home: 'C:\\Users\\me' })).toBe('C:\\Users\\me\\AppData\\LocalLow\\ZeekerssRBLX\\Lethal Company')
  })

  it('finds the Windows build on Linux (Proton), with its saves inside the Proton prefix', () => {
    const lib = '/home/me/.local/share/Steam'
    const fs = probe([`${lib}/steamapps/appmanifest_1966720.acf`, `${lib}/steamapps/common/Lethal Company/Lethal Company.exe`])
    const [c] = detectSteamClientInstalls('linux', steamRootCandidates('linux', { HOME: '/home/me' }), fs, LC_STEAM)
    expect(c).toMatchObject({ runtime: 'proton', library: lib })
    const pfx = protonPrefixIn(c.library, LC_APP_ID)
    expect(pfx.prefix).toBe(`${lib}/steamapps/compatdata/1966720/pfx`)
    expect(windowsUserPath(LC_SAVE_FOLDER, { os: 'linux', home: '/home/me', proton: pfx }))
      .toBe(`${lib}/steamapps/compatdata/1966720/pfx/drive_c/users/steamuser/AppData/LocalLow/ZeekerssRBLX/Lethal Company`)
    // a native Linux tree (no .exe) is not the game: there is no Linux build
    expect(detectSteamClientInstalls('linux', [{ path: lib, flavor: 'native' }], probe([`${lib}/steamapps/appmanifest_1966720.acf`, `${lib}/steamapps/common/Lethal Company/Lethal Company.x86_64`]), LC_STEAM)).toEqual([])
  })
})
