// The Thunderstore client game on a fake PC: a Steam library with the game (Windows here, the
// Windows build through Proton on Linux), its save folder, mod profiles, share codes, the
// .cfg settings and save copies. No network: nothing here installs from Thunderstore.
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, existsSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import type { CoreContext, GameDescriptor, GameIpcMain } from '../../../../shared/games/types'
import { BEPINEX_ROUTES, GENERIC_BEPINEX_ALIASES, GENERIC_BEPINEX_PACK } from '../../../../shared/mods/thunderstore/community'
import { bundleToSpec, isProfileBundle } from '../../../../shared/mods/profiles'
import { makeThunderstoreClientGame } from './clientGame'
import { readSet, writeSet } from './modSets'

const APP = 4242420
const os = process.platform === 'win32' ? 'win32' as const : 'linux' as const
const GAME: GameDescriptor = {
  id: 'fakegame', name: 'Fake Game', status: 'ready', art: { accent: 'blue', initials: 'FG' }, steamAppId: APP,
  platforms: { win32: { client: 'native', server: 'unsupported', mods: 'native' }, linux: { client: 'proton', server: 'unsupported', mods: 'unsupported' } },
  capabilities: ['launch', 'mods', 'configs', 'saves', 'share'],
}
const game = makeThunderstoreClientGame({
  game: GAME,
  community: { id: 'fake-game', gameName: 'Fake Game', loader: GENERIC_BEPINEX_PACK, loaderAliases: GENERIC_BEPINEX_ALIASES, routes: BEPINEX_ROUTES },
  steam: { appId: APP, installDir: 'Fake Game', exe: { win32: 'Fake Game.exe' }, name: 'Fake Game' },
  processNames: ['Fake Game Not Running.exe'],
  saves: { folder: ['AppData', 'LocalLow', 'FakeCo', 'Fake Game'], layout: 'folder', label: 'Your save files', skip: /\.log$/i },
  protonFixId: 'proton-mod-loader',
})

const saved: Record<string, string | undefined> = {}
let root = ''
let saveDir = ''
let prefix = ''
const ctx = (name = 'data'): CoreContext => ({ os, dataDir: join(root, name), steamcmdDir: join(root, 'steamcmd'), log: { info() {}, warn() {}, error() {} } })

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'gh-client-'))
  for (const k of ['HOME', 'USERPROFILE', 'ProgramFiles(x86)', 'ProgramFiles', 'XDG_DATA_HOME']) saved[k] = process.env[k]
  delete process.env.XDG_DATA_HOME
  let lib: string
  if (os === 'win32') {
    process.env['ProgramFiles(x86)'] = join(root, 'pf86')
    delete process.env.ProgramFiles
    process.env.USERPROFILE = join(root, 'home')
    lib = join(root, 'pf86', 'Steam')
    saveDir = join(root, 'home', 'AppData', 'LocalLow', 'FakeCo', 'Fake Game')
  } else {
    process.env.HOME = join(root, 'home')
    lib = join(root, 'home', '.local', 'share', 'Steam')
    prefix = join(lib, 'steamapps', 'compatdata', String(APP), 'pfx')
    saveDir = join(prefix, 'drive_c', 'users', 'steamuser', 'AppData', 'LocalLow', 'FakeCo', 'Fake Game')
    // (mkdirSync returns the first folder it made, not the prefix)
    mkdirSync(prefix, { recursive: true })
    writeFileSync(join(prefix, 'user.reg'), 'WINE REGISTRY Version 2\n\n[Software\\\\Wine\\\\DllOverrides] 1\n"d3d11"="native"\n')
  }
  mkdirSync(join(lib, 'steamapps', 'common', 'Fake Game'), { recursive: true })
  writeFileSync(join(lib, 'steamapps', `appmanifest_${APP}.acf`), `"AppState"\n{\n\t"appid"\t"${APP}"\n\t"installdir"\t"Fake Game"\n\t"buildid"\t"77"\n\t"StateFlags"\t"4"\n}\n`)
  writeFileSync(join(lib, 'steamapps', 'common', 'Fake Game', 'Fake Game.exe'), 'MZ')
  mkdirSync(saveDir, { recursive: true })
  writeFileSync(join(saveDir, 'SaveFile1'), 'day 3, 400 scrap')
  writeFileSync(join(saveDir, 'Player.log'), 'not a save')
})
afterEach(() => {
  for (const [k, v] of Object.entries(saved)) { if (v === undefined) delete process.env[k]; else process.env[k] = v }
})

describe('the Thunderstore client game', () => {
  it(`finds the game and its save folder (${os === 'win32' ? 'Windows' : 'Proton'})`, () => {
    const c = game.findClient(ctx())
    expect(c).toMatchObject({ runtime: os === 'win32' ? 'windows' : 'proton', buildId: '77' })
    expect(game.saveDir(ctx())).toBe(saveDir)
  })

  it('shares a profile as a code that becomes the same profile, and the one Play uses, on a friend\'s PC', async () => {
    const host = ctx('host')
    const id = await game.profiles!.create('Friday crew', host)
    const dir = join(host.dataDir, 'profiles', id)
    mkdirSync(join(dir, 'BepInEx', 'config'), { recursive: true })
    writeFileSync(join(dir, 'BepInEx', 'config', 'MoreCompany.cfg'), '[General]\n\n# Setting type: Int32\n# Default value: 32\nPlayerCount = 12\n\n# Setting type: String\nAdminSteamId = 7656119\n')
    const bundle = await game.share!.exportBundle({ profileId: id }, host)
    expect(isProfileBundle(bundle)).toBe(true)
    expect(bundle).toMatchObject({ game: 'fakegame', title: 'Friday crew', configs: { 'MoreCompany.cfg': { 'General.PlayerCount': '12' } } })
    // settings that look private stay home
    expect(JSON.stringify(bundle)).not.toContain('7656119')

    const friend = ctx('friend')
    const r = bundleToSpec(bundle)
    if ('error' in r) throw new Error(r.error)
    const got = await game.profiles!.importSpec(r.spec, friend)
    expect(got.notes).toContain('Play now uses it.')
    expect(await game.profiles!.active(friend)).toBe(got.id)
    expect(readFileSync(join(friend.dataDir, 'profiles', got.id, 'BepInEx', 'config', 'MoreCompany.cfg'), 'utf-8')).toContain('PlayerCount = 12')
  })

  it("lists every mod's .cfg in a profile, and the mod loader's own file once", async () => {
    const c = ctx()
    const id = await game.profiles!.create('Mods', c)
    const cfg = join(c.dataDir, 'profiles', id, 'BepInEx', 'config')
    mkdirSync(cfg, { recursive: true })
    writeFileSync(join(cfg, 'BepInEx.cfg'), '[Logging.Console]\nEnabled = true\n')
    writeFileSync(join(cfg, 'MoreCompany.cfg'), '[General]\n# Setting type: Boolean\n# Default value: true\nCosmetics = true\n')
    expect((await game.configs!.files!(id, c)).map(f => f.id)).toEqual(['cfg-MoreCompany.cfg'])
    expect(await game.configs!.resolve('bepinex', id, c)).toBe(join(cfg, 'BepInEx.cfg'))
    expect(await game.configs!.resolve('bepinex', 'p-nothere00', c)).toBeNull()
    expect(await game.configs!.scopes!(c)).toEqual([{ id, label: 'Profile: Mods' }])
  })

  it('keeps copies of the saves and goes back to one, keeping the newer save too', async () => {
    const c = ctx()
    expect((await game.saves!.list(c)).map(s => s.id)).toEqual(['all'])
    expect(await game.saves!.snapshot('all', c)).toEqual({ success: true })
    writeFileSync(join(saveDir, 'SaveFile1'), 'ruined by a mod')
    const [snap] = await game.saves!.snapshots('all', c)
    expect(await game.saves!.restore('all', snap.id, c)).toMatchObject({ success: true })
    expect(readFileSync(join(saveDir, 'SaveFile1'), 'utf-8')).toBe('day 3, 400 scrap')
    const after = await game.saves!.snapshots('all', c)
    expect(after.some(s => s.undo)).toBe(true)
    // Unity's log isn't a save
    expect(existsSync(join(c.dataDir, 'snapshots', '_all', snap.id, 'files', 'Player.log'))).toBe(false)
  }, 30_000)

  it('Play: through Steam, with the profile when one is picked', async () => {
    const c = ctx()
    const handlers: Record<string, (...a: unknown[]) => Promise<any>> = {}
    const ipc: GameIpcMain = { handle: (ch, fn) => { handlers[ch] = (...a) => fn(null, ...a) as Promise<any> }, on() {}, send() {} }
    game.registerIpc!(ipc, c, { server: () => null })
    const id = await game.profiles!.create('Mods', c)
    await game.profiles!.activate(id, c)
    const info = await handlers['play:info']()
    expect(info).toMatchObject({ success: true, active: id, install: { runtime: os === 'win32' ? 'windows' : 'proton' } })
    expect(info.launch.args.slice(0, 4)).toEqual(['-applaunch', String(APP), '--doorstop-enabled', 'true'])
    if (os === 'win32') {
      expect(info.proton).toBeNull()
      expect(info.launch.launchOptionsRequired).toBeUndefined()
    } else {
      expect(info.proton.fix).toBe('off')
      expect(info.launch.launchOptionsRequired).toBe('WINEDLLOVERRIDES="winhttp=n,b" %command%')
    }
    // a profile without its mod loader can't start modded
    expect(await handlers['play:launch']()).toMatchObject({ success: false, message: expect.stringMatching(/no mod loader/) })
    const s = await handlers['mods:sets']()
    expect(s.profiles.map((p: { name: string }) => p.name)).toEqual(['Mods'])
    writeSet(join(c.dataDir, 'profiles', id), { ...readSet(join(c.dataDir, 'profiles', id)), temporary: true })
    expect((await handlers['mods:sets']()).profiles).toEqual([])
  }, 30_000)

  it(`the Proton fix ${os === 'win32' ? 'has nothing to do on Windows' : 'goes into the prefix and comes out again'}`, async () => {
    const c = ctx()
    if (os === 'win32') {
      expect(await game.compatFixes!.apply('proton-mod-loader', c)).toMatchObject({ success: false })
      return
    }
    expect(await game.compatFixes!.apply('proton-mod-loader', c)).toMatchObject({ success: true })
    expect(readFileSync(join(prefix, 'user.reg'), 'utf-8')).toContain('"winhttp"="native,builtin"')
    const handlers: Record<string, (...a: unknown[]) => Promise<any>> = {}
    game.registerIpc!({ handle: (ch, fn) => { handlers[ch] = (...a) => fn(null, ...a) as Promise<any> }, on() {}, send() {} }, c, { server: () => null })
    const id = await game.profiles!.create('Mods', c)
    await game.profiles!.activate(id, c)
    expect((await handlers['play:info']()).launch.launchOptionsRequired).toBeUndefined()
    expect(await game.compatFixes!.undo('proton-mod-loader', c)).toMatchObject({ success: true })
    expect(readFileSync(join(prefix, 'user.reg'), 'utf-8')).not.toContain('winhttp')
  }, 30_000)
})
