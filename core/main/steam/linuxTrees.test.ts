// Steam detection on a real Linux file system (real symlinks, realpath, a throwaway HOME): native
// Steam reached through ~/.steam/steam and ~/.steam/root links, a second library on "another
// disk" from libraryfolders.vdf, the Flatpak's Steam, Proton prefixes, and every game's own
// detect(). Runs on Linux only; the same logic is tested with fake trees on any OS elsewhere.

import { describe, it, expect, vi, beforeAll, afterAll } from 'vitest'
import { mkdtempSync, mkdirSync, writeFileSync, symlinkSync, rmSync, realpathSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'

const onLinux = process.platform === 'linux'
let tmp = ''

vi.mock('electron', () => {
  const noop = () => undefined
  return {
    app: { getPath: () => join(tmp, 'userdata'), getVersion: () => '0.1.0', isPackaged: false, on: noop, whenReady: () => Promise.resolve() },
    ipcMain: { handle: noop, on: noop, removeHandler: noop },
    BrowserWindow: { getAllWindows: () => [] },
    shell: { openPath: async () => '', openExternal: async () => undefined },
    dialog: {},
    clipboard: { writeText: noop, readText: () => '' },
    safeStorage: { isEncryptionAvailable: () => false },
    Notification: { isSupported: () => false },
    nativeImage: { createFromPath: () => ({}) },
  }
})

const acf = (appId: number, installdir: string, buildid = '123') =>
  `"AppState"\n{\n\t"appid"\t\t"${appId}"\n\t"name"\t\t"${installdir}"\n\t"installdir"\t\t"${installdir}"\n\t"buildid"\t\t"${buildid}"\n\t"StateFlags"\t\t"4"\n}\n`

function game(lib: string, appId: number, folder: string, files: string[]) {
  mkdirSync(join(lib, 'steamapps', 'common', folder), { recursive: true })
  writeFileSync(join(lib, 'steamapps', `appmanifest_${appId}.acf`), acf(appId, folder))
  for (const f of files) {
    mkdirSync(join(lib, 'steamapps', 'common', folder, f, '..'), { recursive: true })
    writeFileSync(join(lib, 'steamapps', 'common', folder, f), 'x')
  }
}

const prefix = (lib: string, appId: number) => mkdirSync(join(lib, 'steamapps', 'compatdata', String(appId), 'pfx', 'drive_c', 'users', 'steamuser'), { recursive: true })

describe.skipIf(!onLinux)('Steam detection on a real Linux file tree', () => {
  let home = ''
  let native = ''
  let disk2 = ''
  let flatpak = ''
  const saved = { HOME: process.env.HOME, XDG_DATA_HOME: process.env.XDG_DATA_HOME }

  beforeAll(() => {
    tmp = realpathSync(mkdtempSync(join(tmpdir(), 'gh-steam-')))
    home = join(tmp, 'home')
    native = join(home, '.local', 'share', 'Steam')
    disk2 = join(tmp, 'run', 'media', 'me', 'Games', 'SteamLibrary')
    flatpak = join(home, '.var', 'app', 'com.valvesoftware.Steam', '.local', 'share', 'Steam')
    mkdirSync(join(native, 'steamapps'), { recursive: true })
    mkdirSync(join(home, '.steam'), { recursive: true })
    symlinkSync(native, join(home, '.steam', 'steam'))
    symlinkSync(native, join(home, '.steam', 'root'))
    mkdirSync(join(disk2, 'steamapps'), { recursive: true })
    writeFileSync(join(native, 'steamapps', 'libraryfolders.vdf'),
      `"libraryfolders"\n{\n\t"0"\n\t{\n\t\t"path"\t\t"${native}"\n\t}\n\t"1"\n\t{\n\t\t"path"\t\t"${disk2}"\n\t}\n\t"2"\n\t{\n\t\t"path"\t\t"/run/media/nobody/gone"\n\t}\n}\n`)
    // native Linux builds in the main library
    game(native, 892970, 'Valheim', ['valheim.x86_64'])
    game(native, 108600, 'ProjectZomboid', ['ProjectZomboid64', 'projectzomboid.sh'])
    // a dedicated server and a Proton game on the other disk
    game(disk2, 896660, 'Valheim dedicated server', ['valheim_server.x86_64'])
    game(disk2, 1623730, 'Palworld', ['Palworld.exe'])
    prefix(disk2, 1623730)
    game(disk2, 2394010, 'PalServer', ['PalServer.sh'])
    // the Flatpak's Steam with a Proton game
    mkdirSync(join(flatpak, 'steamapps'), { recursive: true })
    game(flatpak, 1966720, 'Lethal Company', ['Lethal Company.exe'])
    prefix(flatpak, 1966720)
    process.env.HOME = home
    delete process.env.XDG_DATA_HOME
  })

  afterAll(() => {
    process.env.HOME = saved.HOME
    if (saved.XDG_DATA_HOME !== undefined) process.env.XDG_DATA_HOME = saved.XDG_DATA_HOME
    rmSync(tmp, { recursive: true, force: true })
  })

  it('finds native Steam once through its links, the Flatpak, and the libraries they list', async () => {
    const { platform } = await import('../platform/index')
    const { steamLibraries } = await import('./steamcmd')
    const roots = await platform.steamRoots()
    expect(roots).toEqual([native, flatpak])
    const libs = await steamLibraries()
    expect(libs).toEqual([native, disk2, flatpak])
  })

  it('detects each game from its descriptor, with Proton prefixes for Windows builds', async () => {
    const { detectFromDescriptor } = await import('./detect')
    const { GAMES } = await import('../../../games/index')
    const byId = Object.fromEntries(await Promise.all(GAMES.map(async g => [g.id, await detectFromDescriptor(g, 'linux')] as const)))
    const common = (lib: string, f: string) => join(lib, 'steamapps', 'common', f)
    expect(byId.valheim).toMatchObject({ dir: common(native, 'Valheim'), library: native, buildId: '123', serverDir: common(disk2, 'Valheim dedicated server') })
    expect(byId.valheim?.proton).toBeUndefined()
    expect(byId.pz).toMatchObject({ dir: common(native, 'ProjectZomboid') })
    expect(byId.palworld).toMatchObject({ dir: common(disk2, 'Palworld'), serverDir: common(disk2, 'PalServer') })
    expect(byId.palworld?.proton?.userDir).toBe(join(disk2, 'steamapps', 'compatdata', '1623730', 'pfx', 'drive_c', 'users', 'steamuser'))
    expect(byId.lethalcompany).toMatchObject({ dir: common(flatpak, 'Lethal Company'), library: flatpak })
    expect(byId.lethalcompany?.proton?.prefix).toBe(join(flatpak, 'steamapps', 'compatdata', '1966720', 'pfx'))
    expect(byId.repo).toBeNull()
  })

  it("each game's own detect() agrees", async () => {
    const { GAME_MAINS } = await import('../../../games/main')
    const ctx = (id: string) => ({ os: 'linux' as const, dataDir: join(tmp, 'userdata', 'games', id), steamcmdDir: join(tmp, 'steamcmd'), log: { info: () => undefined, warn: () => undefined, error: () => undefined } })
    const out: Record<string, unknown> = {}
    for (const m of GAME_MAINS) out[m.id] = await m.detect(ctx(m.id)).catch((e: Error) => `threw: ${e.message}`)
    const common = (lib: string, f: string) => join(lib, 'steamapps', 'common', f)
    expect(out.valheim).toMatchObject({ dir: common(native, 'Valheim'), serverDir: common(disk2, 'Valheim dedicated server') })
    expect(out.palworld).toMatchObject({ dir: common(disk2, 'Palworld'), serverDir: common(disk2, 'PalServer') })
    expect((out.palworld as { proton?: { userDir: string } }).proton?.userDir).toContain('compatdata/1623730/pfx/drive_c/users/steamuser')
    expect(out.lethalcompany).toMatchObject({ dir: common(flatpak, 'Lethal Company') })
    expect(out.repo).toBeNull()
    expect(out.pz).toBeTruthy()
  })
})
