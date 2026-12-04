// R.E.P.O.'s facts and paths: the descriptor, its Thunderstore community, and where the game
// and its saves are on Windows and on Linux (the Windows build through Proton), on fake trees.
// The game isn't needed on this PC.
import { describe, expect, it } from 'vitest'
import { capabilitySupport, descriptorProblems } from '../index'
import { communityProblems, loaderAliasMap } from '../../shared/mods/thunderstore/community'
import { detectSteamClientInstalls, type FsProbe } from '../../shared/mods/thunderstore/launch'
import { steamRootCandidates } from '../../shared/steam/roots'
import { protonPrefixIn, windowsUserPath } from '../../core/main/steam/locations'
import { repoGame } from './module'
import { REPO_APP_ID, REPO_COMMUNITY, REPO_PROCESSES, REPO_SAVE_FOLDER, REPO_STEAM } from './shared/constants'
import { repoMain } from './main'

const probe = (files: string[]): FsProbe => {
  const all = new Set<string>()
  for (const f of files) { const parts = f.split(/[\\/]/); for (let i = 1; i <= parts.length; i++) all.add(parts.slice(0, i).join(f.includes('\\') ? '\\' : '/')) }
  return { exists: p => all.has(p), readText: p => (p.endsWith('.acf') && all.has(p) ? '"AppState"\n{\n\t"appid"\t"3241660"\n\t"installdir"\t"REPO"\n}\n' : undefined) }
}

describe('R.E.P.O.', () => {
  it('is a ready, mods-first game with no server, and the facts checked against Steam and Thunderstore', () => {
    expect(descriptorProblems(repoGame)).toEqual([])
    expect(repoGame).toMatchObject({ id: 'repo', name: 'R.E.P.O.', shortName: 'REPO', status: 'ready', steamAppId: 3241660 })
    expect(repoGame.capabilities).toEqual(['launch', 'mods', 'configs', 'saves', 'share'])
    expect(repoGame.serverSteamAppId).toBeUndefined()
    expect(REPO_COMMUNITY).toMatchObject({ id: 'repo', loader: { fullName: 'BepInEx-BepInExPack', rootFolder: 'BepInExPack' } })
    expect(communityProblems(REPO_COMMUNITY)).toEqual([])
    expect(loaderAliasMap(REPO_COMMUNITY)['bbepis-bepinexpack']).toBe('BepInEx-BepInExPack')
    expect(REPO_STEAM).toEqual({ appId: REPO_APP_ID, installDir: 'REPO', exe: { win32: 'REPO.exe' }, name: 'R.E.P.O.' })
    expect(REPO_PROCESSES).toEqual(['REPO.exe'])
    expect(repoMain.id).toBe('repo')
  })

  it('Windows: everything works', () => {
    for (const cap of repoGame.capabilities) expect(capabilitySupport(repoGame, 'win32', cap).usable).toBe(true)
  })

  it('Linux: plays through Proton; mods need our fix (labeled, opt-in), which makes the Mods tab work', () => {
    expect(capabilitySupport(repoGame, 'linux', 'launch')).toMatchObject({ usable: true, level: 'proton' })
    const off = capabilitySupport(repoGame, 'linux', 'mods')
    expect(off.usable).toBe(false)
    expect(off.fixes[0].changes.join(' ')).toContain('steamapps/compatdata/3241660/pfx/user.reg')
    expect(off.fixes[0].changes.join(' ')).toContain('protontricks 3241660 winecfg')
    expect(capabilitySupport(repoGame, 'linux', 'mods', ['proton-mod-loader'])).toMatchObject({ usable: true, level: 'proton' })
  })

  it('finds the game and its saves on Windows', () => {
    const lib = 'C:\\Program Files (x86)\\Steam'
    const fs = probe([`${lib}\\steamapps\\appmanifest_3241660.acf`, `${lib}\\steamapps\\common\\REPO\\REPO.exe`])
    const [c] = detectSteamClientInstalls('win32', steamRootCandidates('win32', {}), fs, REPO_STEAM)
    expect(c).toMatchObject({ runtime: 'windows', gameDir: `${lib}\\steamapps\\common\\REPO`, exe: `${lib}\\steamapps\\common\\REPO\\REPO.exe` })
    expect(windowsUserPath(REPO_SAVE_FOLDER, { os: 'windows', home: 'C:\\Users\\me' })).toBe('C:\\Users\\me\\AppData\\LocalLow\\semiwork\\Repo\\saves')
  })

  it('finds the Windows build on Linux (Proton, Flatpak Steam too), with its saves inside the Proton prefix', () => {
    const lib = '/home/me/.var/app/com.valvesoftware.Steam/.local/share/Steam'
    const fs = probe([`${lib}/steamapps/appmanifest_3241660.acf`, `${lib}/steamapps/common/REPO/REPO.exe`])
    const [c] = detectSteamClientInstalls('linux', steamRootCandidates('linux', { HOME: '/home/me' }), fs, REPO_STEAM)
    expect(c).toMatchObject({ runtime: 'proton', library: lib })
    expect(c.steamRoot.flavor).toBe('flatpak')
    expect(windowsUserPath(REPO_SAVE_FOLDER, { os: 'linux', home: '/home/me', proton: protonPrefixIn(c.library, REPO_APP_ID) }))
      .toBe(`${lib}/steamapps/compatdata/3241660/pfx/drive_c/users/steamuser/AppData/LocalLow/semiwork/Repo/saves`)
  })
})
