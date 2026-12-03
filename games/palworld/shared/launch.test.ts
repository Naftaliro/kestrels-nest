import { describe, it, expect } from 'vitest'
import { PROFILE_DEFAULTS, buildArgs, buildLaunch, validateProfile } from './launch'
import { checkServerInstall, clientInstallDir, clientModDirs, clientSaveRoots, detectClientInstall, joinPath, listClientAccounts, protonSaveRoot, serverPaths, workshopContentDir } from './paths'
import { fakeFs } from './fakeFs'

describe('buildArgs', () => {
  it('builds a private server line by default (what the real test used)', () => {
    expect(buildArgs(PROFILE_DEFAULTS)).toEqual(['Pal', '-port=8211', '-players=8', '-stdout', '-FullStdOutLogOutput'])
  })

  it('adds community, public address, perf threads, no-mods and extra args in a fixed order', () => {
    expect(buildArgs({ ...PROFILE_DEFAULTS, community: true, publicIp: '203.0.113.7', publicPort: 18211, perfThreads: true, workerThreads: 8, noMods: true, extraArgs: [' -logformat=json ', ''] })).toEqual([
      'Pal', '-port=8211', '-players=8', '-publiclobby', '-publicip=203.0.113.7', '-publicport=18211',
      '-useperfthreads', '-NoAsyncLoadingThread', '-UseMultithreadForDS', '-NumberOfWorkerThreadsServer=8',
      '-NoMods', '-stdout', '-FullStdOutLogOutput', '-logformat=json',
    ])
  })

  it('leaves public address args out of a private server', () => {
    expect(buildArgs({ ...PROFILE_DEFAULTS, publicIp: '203.0.113.7' })).not.toContain('-publicip=203.0.113.7')
  })
})

describe('validateProfile', () => {
  const issues = (p: Partial<typeof PROFILE_DEFAULTS>, o = {}) => validateProfile({ ...PROFILE_DEFAULTS, ...p }, o).map(i => `${i.level}:${i.field}`)

  it('accepts the defaults', () => {
    expect(issues({})).toEqual([])
  })

  it('rejects bad ports and player counts', () => {
    expect(issues({ port: 80 })).toEqual(['error:port'])
    expect(issues({ port: 27015 })).toEqual(['error:port'])
    expect(issues({ players: 0 })).toEqual(['error:players'])
    expect(issues({ players: 33 })).toEqual(['error:players'])
    expect(issues({ players: 2.5 })).toEqual(['error:players'])
  })

  it('explains public address mistakes', () => {
    expect(issues({ community: true, publicIp: '192.168.1.5' }, { serverPassword: 'x' })).toEqual(['warning:publicIp'])
    expect(issues({ community: true, publicIp: '300.1.1.1' }, { serverPassword: 'x' })).toEqual(['error:publicIp'])
    expect(issues({ publicIp: '203.0.113.7' })).toEqual(['warning:publicIp'])
    expect(issues({ community: true, publicPort: 70000 }, { serverPassword: 'x' })).toEqual(['error:publicPort'])
  })

  it('warns about an open community server and odd thread settings', () => {
    expect(issues({ community: true })).toEqual(['warning:community'])
    expect(issues({ workerThreads: 4 })).toEqual(['warning:workerThreads'])
    expect(issues({ perfThreads: true, workerThreads: 0 })).toEqual(['error:workerThreads'])
    expect(issues({}, { restPort: 8211 })).toEqual(['warning:restPort'])
  })

  it('refuses extra args that fight the builder or break quoting', () => {
    expect(issues({ extraArgs: ['-port=9000'] })).toEqual(['error:extraArgs'])
    expect(issues({ extraArgs: ['-PublicLobby'] })).toEqual(['error:extraArgs'])
    expect(issues({ extraArgs: ['-workshopdir="C:\\x"'] })).toEqual(['error:extraArgs'])
    expect(issues({ extraArgs: ['-logformat=json'] })).toEqual([])
  })
})

describe('buildLaunch', () => {
  it('starts the Windows shipping binary directly and stops over the admin API', () => {
    const l = buildLaunch(PROFILE_DEFAULTS, { platform: 'win32', serverDir: 'C:\\GHTest\\palworld\\server' })
    expect(l.spec).toEqual({
      exe: 'C:\\GHTest\\palworld\\server\\Pal\\Binaries\\Win64\\PalServer-Win64-Shipping-Cmd.exe',
      args: ['Pal', '-port=8211', '-players=8', '-stdout', '-FullStdOutLogOutput'],
      cwd: 'C:\\GHTest\\palworld\\server',
      stop: { method: 'rcon' },
      needsOwnConsole: false,
    })
    expect(l.prepare).toEqual([])
    expect(l.stopTimeoutMs).toBe(40000)
  })

  it('does on Linux what PalServer.sh does before starting', () => {
    const l = buildLaunch(PROFILE_DEFAULTS, { platform: 'linux', serverDir: '/srv/pal/', shutdownWaitS: 0 })
    expect(l.spec.exe).toBe('/srv/pal/Pal/Binaries/Linux/PalServer-Linux-Shipping')
    expect(l.prepare).toEqual([
      { op: 'copy', from: '/srv/pal/linux64/steamclient.so', to: '/srv/pal/Pal/Binaries/Linux/steamclient.so' },
      { op: 'chmod', path: '/srv/pal/Pal/Binaries/Linux/PalServer-Linux-Shipping', mode: 0o755 },
    ])
    expect(l.stopTimeoutMs).toBe(30000)
  })

  it('refuses to build an invalid profile', () => {
    expect(() => buildLaunch({ ...PROFILE_DEFAULTS, players: 99 }, { platform: 'win32', serverDir: 'C:\\s' })).toThrow(/Max players/)
  })
})

describe('paths', () => {
  it('joins per OS', () => {
    expect(joinPath('win32', 'C:\\a\\', '/b/c', 'd.ini')).toBe('C:\\a\\b\\c\\d.ini')
    expect(joinPath('linux', '/a/', '/b', 'c')).toBe('/a/b/c')
  })

  it('lays out the server folder on both OSes', () => {
    const w = serverPaths('win32', 'D:\\PalServer')
    expect(w.settings).toBe('D:\\PalServer\\Pal\\Saved\\Config\\WindowsServer\\PalWorldSettings.ini')
    expect(w.gameUserSettings).toBe('D:\\PalServer\\Pal\\Saved\\Config\\WindowsServer\\GameUserSettings.ini')
    expect(w.saveRoot).toBe('D:\\PalServer\\Pal\\Saved\\SaveGames\\0')
    expect(w.modSettings).toBe('D:\\PalServer\\Mods\\PalModSettings.ini')
    expect(w.appManifest).toBe('D:\\PalServer\\steamapps\\appmanifest_2394010.acf')
    const l = serverPaths('linux', '/home/u/pal')
    expect(l.settings).toBe('/home/u/pal/Pal/Saved/Config/LinuxServer/PalWorldSettings.ini')
    expect(l.banlist).toBe('/home/u/pal/Pal/Saved/SaveGames/banlist.txt')
  })

  it('checks a server install against the real depot file lists', () => {
    const win = fakeFs({ 'C:/s/PalServer.exe': '', 'C:/s/DefaultPalWorldSettings.ini': '', 'C:/s/Pal/Binaries/Win64/PalServer-Win64-Shipping-Cmd.exe': '' })
    expect(checkServerInstall('win32', 'C:\\s', win)).toEqual({ ok: true, missing: [] })
    const lin = fakeFs({ '/s/PalServer.sh': '', '/s/DefaultPalWorldSettings.ini': '' })
    expect(checkServerInstall('linux', '/s', lin)).toEqual({ ok: false, missing: ['Pal/Binaries/Linux/PalServer-Linux-Shipping', 'linux64/steamclient.so'] })
  })

  it('finds the client and its saves on Windows', () => {
    const fs = fakeFs({
      'D:/SteamLibrary/steamapps/common/Palworld/Palworld.exe': '',
      'C:/Users/me/AppData/Local/Pal/Saved/SaveGames/76561198000000001/0A1B/Level.sav': '',
      'C:/Users/me/AppData/Local/Pal/Saved/SaveGames/UserOption.sav': '',
    })
    expect(detectClientInstall('win32', 'D:\\SteamLibrary', fs)).toEqual({ dir: 'D:\\SteamLibrary\\steamapps\\common\\Palworld', library: 'D:\\SteamLibrary', runtime: 'windows' })
    expect(detectClientInstall('win32', 'E:\\Other', fs)).toBeNull()
    const roots = clientSaveRoots('win32', { USERPROFILE: 'C:\\Users\\me' })
    expect(roots).toEqual([{ path: 'C:\\Users\\me\\AppData\\Local\\Pal\\Saved\\SaveGames', kind: 'windows' }])
    expect(clientSaveRoots('win32', { LOCALAPPDATA: 'X:\\Local' })[0].path).toBe('X:\\Local\\Pal\\Saved\\SaveGames')
    expect(listClientAccounts(roots[0].path, fs)).toEqual(['76561198000000001'])
  })

  it('finds the Proton client and its saves on Linux (native, Flatpak library)', () => {
    const lib = '/home/u/.var/app/com.valvesoftware.Steam/.local/share/Steam'
    const fs = fakeFs({ [`${lib}/steamapps/common/Palworld/Pal/Binaries/Win64/Palworld-Win64-Shipping.exe`]: '' })
    const inst = detectClientInstall('linux', lib, fs)!
    expect(inst.runtime).toBe('proton')
    expect(clientSaveRoots('linux', { HOME: '/home/u' }, [inst])).toEqual([{ path: `${lib}/steamapps/compatdata/1623730/pfx/drive_c/users/steamuser/AppData/Local/Pal/Saved/SaveGames`, kind: 'proton' }])
    expect(protonSaveRoot('/mnt/games')).toBe('/mnt/games/steamapps/compatdata/1623730/pfx/drive_c/users/steamuser/AppData/Local/Pal/Saved/SaveGames')
    expect(clientSaveRoots('linux', { HOME: '/home/u' })).toEqual([])
  })

  it('knows the Workshop and client mod folders', () => {
    expect(workshopContentDir('win32', 'C:\\Program Files (x86)\\Steam')).toBe('C:\\Program Files (x86)\\Steam\\steamapps\\workshop\\content\\1623730')
    const d = clientModDirs('linux', '/lib/steamapps/common/Palworld')
    expect(d.paks).toBe('/lib/steamapps/common/Palworld/Pal/Content/Paks/~mods')
    expect(d.ue4ssProxy).toBe('/lib/steamapps/common/Palworld/Pal/Binaries/Win64/dwmapi.dll')
    expect(clientInstallDir('linux', '/lib')).toBe('/lib/steamapps/common/Palworld')
  })
})
