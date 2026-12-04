import { describe, it, expect, vi, afterAll } from 'vitest'
import { mkdtempSync, rmSync, readFileSync, readdirSync, statSync, existsSync, writeFileSync } from 'fs'
import { tmpdir } from 'os'
import { join, relative } from 'path'
import { createHash } from 'crypto'

// GameHub's own userData for these tests; Knox's fake install lives next to it
const base = mkdtempSync(join(tmpdir(), 'gh-knox-import-'))
let userData = join(base, 'none')
vi.mock('electron', () => ({
  app: { getPath: () => userData, isPackaged: false },
  ipcMain: { handle: () => undefined, on: () => undefined },
  safeStorage: {
    isEncryptionAvailable: () => true,
    encryptString: (s: string) => Buffer.from(s.split('').reverse().join('')),
    decryptString: (b: Buffer) => b.toString().split('').reverse().join(''),
  },
}))

const { seedFakeKnox } = await import('./knoxFixture')

// fresh modules for every run (the stores keep caches and their paths)
async function load() {
  vi.resetModules()
  return {
    ...(await import('./knoxImport')),
    ...(await import('./profileManager')),
    ...(await import('./appSettings')),
    ...(await import('./client')),
    ...(await import('./gameBuilds')),
    ...(await import('../../../core/main/settings')),
    notify: await import('../../../core/main/notify/state'),
  }
}
type M = Awaited<ReturnType<typeof load>>
let m: M

afterAll(() => rmSync(base, { recursive: true, force: true }))

// every file under a folder with its bytes' hash, to show Knox's side never changed
function treeHash(dir: string, skip: string): Record<string, string> {
  const out: Record<string, string> = {}
  const walk = (d: string) => {
    for (const e of readdirSync(d, { withFileTypes: true })) {
      const p = join(d, e.name)
      if (p === skip) continue
      if (e.isDirectory()) walk(p)
      else out[relative(dir, p)] = `${statSync(p).mtimeMs}:${createHash('sha256').update(readFileSync(p)).digest('hex')}`
    }
  }
  walk(dir)
  return out
}

// a Windows Knox install only makes sense on a Windows disk (C:\ paths, %APPDATA%); the
// rest runs with the host's own layout
const HOST = process.platform === 'win32' ? 'windows' as const : 'linux' as const
const winOnly = it.skipIf(process.platform !== 'win32')

let n = 0
async function fresh(os: 'windows' | 'linux' = 'windows', opts: { backups?: boolean; folderName?: string } = {}) {
  const root = join(base, `run-${n++}`)
  const knox = await seedFakeKnox(root, os, opts)
  userData = join(root, 'gamehub-userdata')
  m = await load()
  // GameHub's own SteamCMD folder: one without SteamCMD in it
  m.saveCoreSettings({ steamcmdDir: join(root, 'GameHub', 'steamcmd') })
  return { knox, ke: { os, env: knox.env } as const, root }
}

const COZY = '6f1c2a4e-1b7d-4c55-9a7e-2f0d3c9b8a11'
const OLD = 'a7c39d02-55e1-4f0a-8d6b-0c1e2f3a4b5c'
const FUTURE = 'c0ffee00-1111-4222-8333-444455556666'
const HOOK = 'https://discord.com/api/webhooks/123456789012345678/abcdefghijklmnopqrstuvwxyz0123456789ABCDEFGHIJ'

describe('finding Knox Launcher', () => {
  winOnly("finds it in %APPDATA%\\pz-server-manager (Electron's userData from Knox's package name)", async () => {
    const { knox, ke } = await fresh('windows')
    expect(m.findKnox(ke)).toBe(knox.knoxDir)
    expect(m.findKnox({ os: 'windows', env: { APPDATA: join(base, 'nowhere') } })).toBeNull()
  })

  it('finds it in ~/.config on Linux, and under the product name too', async () => {
    const { knox, ke } = await fresh('linux', { folderName: 'Knox Launcher' })
    const slashes = (p: string | null) => p?.split('\\').join('/')
    expect(slashes(m.findKnox(ke))).toBe(slashes(knox.knoxDir))
    expect(m.findKnox({ os: 'linux', env: { HOME: knox.home, XDG_CONFIG_HOME: join(base, 'elsewhere') } })).toBeNull()
  })

  it("reads servers, their worlds and backups where Knox's layout keeps them", async () => {
    const { knox, ke } = await fresh(HOST)
    const snap = await m.readKnox(knox.knoxDir, ke)
    const cozy = snap.servers.find(s => s.id === COZY)!
    expect(cozy).toMatchObject({ dataExists: true, worldExists: true, backups: 2, unreadableBackups: 0 })
    expect(cozy.dataDir).toBe(join(knox.zomboid, 'Knox servers', 'Cozy_Friends'))
    expect(cozy.backupBytes).toBeGreaterThan(0)
    // the old server in the shared Zomboid folder, with a backup from before manifests
    expect(snap.servers.find(s => s.id === OLD)).toMatchObject({ dataDir: knox.zomboid, worldExists: true, backups: 1 })
    expect(snap.steamcmdFound).toBe(true)
    expect(snap.steamcmdDir).toBe(knox.toolsDir)
  })
})

describe('bringing it over', () => {
  winOnly('adds the servers by reference, moves Discord to alerts and never touches Knox', async () => {
    const { knox, ke, root } = await fresh('windows')
    const before = treeHash(root, userData)
    const scan = await m.scanKnox(ke)
    expect(scan.offer).toBe(true)
    expect(scan.dismissed).toBe(false)

    const steps: string[] = []
    const r = await m.importKnox(ke, (s, st) => steps.push(`${s}:${st}`))
    expect(r.success).toBe(true)
    expect(steps).toEqual(['servers:running', 'servers:done', 'settings:running', 'settings:done', 'discord:running', 'discord:done', 'friends:running', 'friends:done', 'builds:running', 'builds:done'])

    // Knox's folder, its tools and every world and backup: byte for byte as they were
    expect(treeHash(root, userData)).toEqual(before)

    const profiles = m.listProfiles()
    expect(profiles.map(p => p.id).sort()).toEqual([COZY, OLD].sort())
    const cozy = profiles.find(p => p.id === COZY)!
    // same data folder (referenced, not copied), same fixed server name
    expect(cozy.worldSavePath).toBe('%USERPROFILE%\\Zomboid\\Knox servers\\Cozy_Friends')
    expect(cozy.serverName).toBe('Cozy_Friends')
    expect(cozy.mods.map(m => m.modId)).toEqual(['tsarslib', 'BetterSortCC', 'RVInteriorGMCVans'])
    expect(cozy.startWithApp).toBe(false)
    expect(cozy.playitAddress).toBe('cozy-friends.gl.joinmc.link:21345')
    expect(cozy.discordWebhook).toBeUndefined()
    expect(JSON.stringify(cozy)).not.toContain('abcdefghijklmnop')
    // the old one: serverName locked, Knox's sandbox migration run on the copy
    const old = profiles.find(p => p.id === OLD)!
    expect(old.serverName).toBe('Old_Muldraugh')
    expect(old.worldSavePath).toBe('')
    expect(old.sandboxSettingsVersion).toBe(2)
    expect(old.sandboxSettings).toEqual({ DayLength: 2, ZombieConfig: { Strength: 1 } })
    // ...while Knox's own file still has the old values
    expect(JSON.parse(readFileSync(join(knox.knoxDir, 'profiles.json'), 'utf-8'))[1].sandboxSettings.Zombies).toBe(4)

    // the newer Knox's server stays out, with the reason
    const future = r.items.find(i => i.profileId === FUTURE)!
    expect(future.status).toBe('skip')
    expect(future.detail).toMatch(/newer Knox/)

    // Discord: a webhook target for that server, link only in the encrypted secret store
    const targets = m.notify.settings().webhooks.filter(t => t.profileId === COZY)
    expect(targets).toHaveLength(1)
    expect(targets[0].events['player-joined']).toBe(true)
    expect(m.notify.theStore().webhookUrl(targets[0].id)).toBe(HOOK)
    expect(readFileSync(join(userData, 'notifications.json'), 'utf-8')).not.toContain('abcdefghijklmnop')

    // settings: PZ's own, and the shared ones in the core
    const s = m.loadSettings()
    expect(s.serverInstallPath).toBe(knox.serverDir)
    expect(s.setupComplete).toBe(true)
    expect(s.role).toBe('host')
    const core = m.loadCoreSettings()
    expect(core.steamcmdDir).toBe(knox.toolsDir)
    expect(core.playitEnabled).toBe(true)
    expect(core.steamApiKey).toBe('0123456789ABCDEF0123456789ABCDEF')
    expect(core.hidePublicIp).toBe(true)

    // friends' servers (the broken one left out), learned builds
    expect(m.savedServers().map(x => x.pack.server.name)).toEqual(["Dave's Apocalypse"])
    expect(m.savedServers()[0].account?.username).toBe('survivor')
    expect(m.learnedBuilds()['27000001']).toEqual({ version: '42.23.0' })

    // backups: reported, not copied
    expect(r.items.find(i => i.key === `backups:${COZY}`)?.detail).toMatch(/^2 backups .* stay where they are/)
    expect(existsSync(join(userData, 'games', 'pz', 'pzm-backups'))).toBe(false)

    const rec = m.loadRecord()!
    expect(rec.profileIds.sort()).toEqual([COZY, OLD].sort())
    expect(rec.webhookTargetIds).toEqual([targets[0].id])
    expect(rec.source).toBe(knox.knoxDir)
  })

  it('a second run adds nothing twice', async () => {
    const { ke } = await fresh(HOST)
    await m.importKnox(ke)
    const first = { profiles: m.listProfiles().length, hooks: m.notify.settings().webhooks.length, friends: m.savedServers().length }
    const scan = await m.scanKnox(ke)
    expect(scan.offer).toBe(false)
    expect(scan.items.find(i => i.profileId === COZY)?.status).toBe('already')
    const again = await m.importKnox(ke)
    expect(again.success).toBe(true)
    expect({ profiles: m.listProfiles().length, hooks: m.notify.settings().webhooks.length, friends: m.savedServers().length }).toEqual(first)
  })

  it('a server made in Knox after the import comes over on the next run', async () => {
    const { knox, ke } = await fresh(HOST)
    await m.importKnox(ke)
    const list = JSON.parse(readFileSync(join(knox.knoxDir, 'profiles.json'), 'utf-8'))
    list.push({ ...list[0], id: '11111111-2222-4333-8444-555555555555', name: 'New one', serverName: 'New_one', worldSavePath: '%USERPROFILE%\\Zomboid\\Knox servers\\New_one', port: 16271, udpPort: 16272, discordWebhook: undefined })
    writeFileSync(join(knox.knoxDir, 'profiles.json'), JSON.stringify(list, null, 2))
    const scan = await m.scanKnox(ke)
    expect(scan.offer).toBe(true)
    expect(scan.items.filter(i => i.status === 'add' && i.area === 'server').map(i => i.title)).toEqual(['New one'])
    await m.importKnox(ke)
    expect(m.loadRecord()!.profileIds).toHaveLength(3)
  })

  winOnly("keeps the app's own settings and doesn't take a server whose name is taken", async () => {
    const { ke } = await fresh('windows')
    m.saveSettings({ serverInstallPath: 'D:\\MyPZServer', buildVersion: 'b41' })
    // a different server called Cozy_Friends, made in GameHub, in another folder
    m.addImportedProfiles([{ id: 'hub-own-1', name: 'Cozy Friends', serverName: 'Cozy_Friends', worldSavePath: 'D:\\Other', port: 16263, udpPort: 16264, mods: [], iniSettings: {}, sandboxSettings: {} } as never])
    const r = await m.importKnox(ke)
    expect(r.items.find(i => i.profileId === COZY)).toMatchObject({ status: 'skip' })
    expect(r.items.find(i => i.profileId === OLD)?.detail).toMatch(/same port as "Cozy Friends"/)
    expect(m.loadSettings().serverInstallPath).toBe('D:\\MyPZServer')
    expect(r.items.find(i => i.key === 'settings')?.detail).toMatch(/Keeps Kestrel's Nest's own: where the server is installed, game version/)
  })

  it('works the same with Linux paths', async () => {
    const { knox, ke } = await fresh('linux')
    const r = await m.importKnox(ke)
    expect(r.success).toBe(true)
    expect(m.listProfiles().map(p => p.id).sort()).toEqual([COZY, OLD].sort())
    expect(r.items.find(i => i.key === `backups:${COZY}`)?.status).toBe('add')
    expect(m.loadCoreSettings().steamcmdDir).toBe(knox.toolsDir)
    // Linux: no firewall rule of Knox's to mention
    expect(r.items.some(i => i.area === 'firewall')).toBe(false)
  })

  it('"Not now" hides the offer until Knox has something new', async () => {
    const { knox, ke } = await fresh(HOST)
    await m.dismissKnoxOffer(ke)
    expect((await m.scanKnox(ke)).dismissed).toBe(true)
    const list = JSON.parse(readFileSync(join(knox.knoxDir, 'profiles.json'), 'utf-8'))
    list.push({ ...list[1], id: '99999999-2222-4333-8444-555555555555', name: 'Another', serverName: 'Another', port: 16281 })
    writeFileSync(join(knox.knoxDir, 'profiles.json'), JSON.stringify(list, null, 2))
    expect((await m.scanKnox(ke)).dismissed).toBe(false)
  })

  it("doesn't trip over a damaged file", async () => {
    const { knox, ke } = await fresh(HOST, { backups: false })
    writeFileSync(join(knox.knoxDir, 'play-servers.json'), '[{"id": "half')
    const r = await m.importKnox(ke)
    expect(r.success).toBe(true)
    expect(r.items.find(i => i.key === 'unreadable:play-servers.json')?.status).toBe('skip')
    expect(m.listProfiles()).toHaveLength(2)
  })
})

describe('undo', () => {
  it('takes out exactly what came over, and leaves Knox and the worlds alone', async () => {
    const { ke, root } = await fresh(HOST)
    const knoxBefore = treeHash(root, userData)
    // something of GameHub's own before the import
    m.addImportedProfiles([{ id: 'hub-own-2', name: 'Mine', serverName: 'Mine', worldSavePath: 'D:\\Mine', port: 17000, udpPort: 17001, mods: [], iniSettings: {}, sandboxSettings: {} } as never])
    const hubSteamcmd = m.loadCoreSettings().steamcmdDir
    await m.importKnox(ke)
    // a change made in GameHub after the import is the user's and stays
    m.saveSettings({ role: 'player' })
    m.patchProfile(COZY, { maxPlayers: 12 })

    const u = await m.undoKnoxImport(async () => false)
    expect(u.success).toBe(true)
    expect(m.listProfiles().map(p => p.id)).toEqual(['hub-own-2'])
    expect(m.notify.settings().webhooks.filter(t => t.profileId === COZY)).toHaveLength(0)
    expect(m.savedServers()).toHaveLength(0)
    expect(m.learnedBuilds()['27000001']).toBeUndefined()
    expect(m.loadCoreSettings().steamcmdDir).toBe(hubSteamcmd)
    expect(m.loadCoreSettings().steamApiKey).toBeUndefined()
    expect(m.loadCoreSettings().playitEnabled).toBe(false)
    expect(m.loadSettings().role).toBe('player')
    expect(u.kept.join(' ')).toMatch(/host or player/)
    expect(m.loadRecord()).toBeNull()
    expect(treeHash(root, userData)).toEqual(knoxBefore)
    // and it can come over again afterwards
    expect((await m.scanKnox(ke)).offer).toBe(true)
  })

  it("refuses while an imported server runs, and when there's nothing to undo", async () => {
    const { ke } = await fresh(HOST)
    expect((await m.undoKnoxImport()).success).toBe(false)
    await m.importKnox(ke)
    const r = await m.undoKnoxImport(async id => id === COZY)
    expect(r.success).toBe(false)
    expect(r.message).toMatch(/Cozy Friends" is running/)
    expect(m.listProfiles()).toHaveLength(2)
  })
})
