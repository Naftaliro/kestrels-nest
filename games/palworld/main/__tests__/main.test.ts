// The Palworld main side on a temp folder: servers, the settings file the app keeps, the
// WorldOption pre-start fix and its undo, snapshots and restore, the Configs provider, and
// the firewall / diagnostics hooks (never the admin API port, never the passwords).

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, existsSync, readdirSync, rmSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import type { CoreContext, GameSecrets } from '../../../../shared/games/types'

vi.mock('electron', () => ({ shell: { openPath: async () => '' }, app: { getPath: () => tmpdir() } }))

import { createServer, listServers, getServer, updateServer, deleteServer } from '../store'
import { ensureSettings, readSettingsValues, settingsPathOf } from '../settingsFile'
import { palworldServer, toProfile } from '../server'
import { takeSnapshot, snapshotList, restore, setServerHooks, NOTHING_YET, palworldSaves } from '../saves'
import { palworldConfigs } from '../configs'
import { PROBLEM } from '../../shared/preStart'
import { adminKeyOf } from '../../shared/storedServer'

const OS: 'win32' | 'linux' = process.platform === 'win32' ? 'win32' : 'linux'
const WORLD = 'ABCDEF0123456789ABCDEF0123456789'
const DEFAULTS = '[/Script/Pal.PalGameWorldSettings]\r\nOptionSettings=(Difficulty=None,ExpRate=1.000000,ServerPlayerMaxNum=32,ServerName="Default Palworld Server",AdminPassword="",ServerPassword="",RESTAPIEnabled=False,RESTAPIPort=8212,bIsUseBackupSaveData=True,CrossplayPlatforms=(Steam,Xbox,PS5,Mac))\r\n'

function memorySecrets(): GameSecrets {
  const m = new Map<string, string>()
  return {
    getOrCreate: (k) => { if (!m.has(k)) m.set(k, `Gen${k.length}Secret${m.size}x`); return m.get(k)! },
    get: (k) => m.get(k), set: (k, v) => { m.set(k, v) }, remove: (k) => { m.delete(k) },
    keys: (p = '') => [...m.keys()].filter(k => k.startsWith(p)), protectedByOs: () => true,
  }
}

let root: string
let ctx: CoreContext
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'pal-main-'))
  ctx = { os: OS, dataDir: join(root, 'data'), steamcmdDir: join(root, 'steamcmd'), log: { info() {}, warn() {}, error() {} }, secrets: memorySecrets() } as unknown as CoreContext
  setServerHooks(() => false, async () => false)
})
afterEach(() => rmSync(root, { recursive: true, force: true }))

// a fake installed server with one world
function install(dir: string, o: { worldOption?: boolean; saved?: boolean } = {}) {
  const bin = OS === 'win32' ? ['PalServer.exe', 'Pal/Binaries/Win64/PalServer-Win64-Shipping-Cmd.exe'] : ['PalServer.sh', 'Pal/Binaries/Linux/PalServer-Linux-Shipping', 'linux64/steamclient.so']
  for (const f of bin) { mkdirSync(join(dir, f, '..'), { recursive: true }); writeFileSync(join(dir, f), 'x') }
  writeFileSync(join(dir, 'DefaultPalWorldSettings.ini'), DEFAULTS)
  const cfg = join(dir, 'Pal/Saved/Config', OS === 'win32' ? 'WindowsServer' : 'LinuxServer')
  mkdirSync(cfg, { recursive: true })
  writeFileSync(join(cfg, 'GameUserSettings.ini'), `[/Script/Pal.PalGameLocalSettings]\nDedicatedServerName=${WORLD}\n`)
  const w = join(dir, 'Pal/Saved/SaveGames/0', WORLD)
  mkdirSync(join(w, 'Players'), { recursive: true })
  mkdirSync(join(w, 'backup', 'world', '2026.12.03-10.00.00'), { recursive: true })
  writeFileSync(join(w, 'backup', 'world', '2026.12.03-10.00.00', 'Level.sav'), 'game backup')
  if (o.saved !== false) {
    writeFileSync(join(w, 'Level.sav'), 'level v1')
    writeFileSync(join(w, 'LevelMeta.sav'), 'meta v1')
    writeFileSync(join(w, 'Players', '00000000000000000000000000000002.sav'), 'player v1')
  }
  if (o.worldOption) writeFileSync(join(w, 'WorldOption.sav'), 'world option')
  return w
}

describe('Palworld servers on disk', () => {
  it('makes servers with their own ports and folders, and forgets them', () => {
    const a = createServer(ctx, { name: 'A' })
    const b = createServer(ctx, { name: 'B' })
    expect([a.port, a.restPort]).toEqual([8211, 8212])
    expect(b.port).not.toBe(a.port)
    expect(b.restPort).not.toBe(a.restPort)
    expect(b.installDir).not.toBe(a.installDir)
    expect(a.players).toBe(8)
    expect(listServers(ctx).map(s => s.name)).toEqual(['A', 'B'])
    expect(updateServer(ctx, a.id, { players: 4, installDir: 'C:\\Windows' }).installDir).toBe(a.installDir)
    expect(getServer(ctx, a.id).players).toBe(4)
    deleteServer(ctx, b.id)
    expect(() => getServer(ctx, b.id)).toThrow(/no longer/)
    expect(() => getServer(ctx, '../x')).toThrow()
  })
})

describe('the settings file the app keeps', () => {
  it('starts from the server defaults with the app-owned values, and changes only what differs', () => {
    const s = createServer(ctx, { name: 'Pals' })
    install(s.installDir)
    const changed = ensureSettings(ctx, s, { ServerPassword: 'join' })
    expect(changed).toEqual(expect.arrayContaining(['AdminPassword', 'RESTAPIEnabled', 'ServerPlayerMaxNum', 'ServerName', 'ServerPassword']))
    const v = readSettingsValues(ctx, s)
    expect(v.AdminPassword).toBe(ctx.secrets!.get(adminKeyOf(s.id)))
    expect(v.RESTAPIEnabled).toBe('True')
    expect(v.ServerPlayerMaxNum).toBe('8')
    expect(v.ServerName).toBe('Pals')
    expect(v.ServerPassword).toBe('join')
    expect(v.bIsUseBackupSaveData).toBe('True')
    expect(ensureSettings(ctx, s)).toEqual([])
    // a change the user made is kept; an admin password someone typed is put back
    const p = settingsPathOf(ctx, s)
    writeFileSync(p, readFileSync(p, 'utf-8').replace('ExpRate=1.000000', 'ExpRate=3.000000').replace(/AdminPassword="[^"]*"/, 'AdminPassword="mine"'))
    expect(ensureSettings(ctx, s)).toEqual(['AdminPassword'])
    expect(readSettingsValues(ctx, s).ExpRate).toBe('3.000000')
  })
})

describe('WorldOption.sav before a start', () => {
  it('finds it, sets it aside with "Use my settings", and puts it back on undo', async () => {
    const s = createServer(ctx, {})
    const w = install(s.installDir, { worldOption: true })
    const prov = palworldServer(() => false).preStart!
    const p = toProfile(s)
    const problems = await prov.check(p, ctx)
    expect(problems.map(x => x.id)).toEqual([PROBLEM.worldOption])
    expect(problems[0].fix?.label).toBe('Use my settings')
    const r = await prov.fix(p, PROBLEM.worldOption, ctx)
    expect(r.success).toBe(true)
    expect(existsSync(join(w, 'WorldOption.sav'))).toBe(false)
    expect(readdirSync(w).some(n => n.startsWith('WorldOption.sav.disabled-by-kestrels-nest-'))).toBe(true)
    expect(await prov.check(p, ctx)).toEqual([])
    const undo = { id: 'u1', at: new Date().toISOString(), ...r.undo! }
    // something new in its place: the undo refuses rather than overwrite
    writeFileSync(join(w, 'WorldOption.sav'), 'new one')
    expect((await prov.undo(p, undo, ctx)).success).toBe(false)
    rmSync(join(w, 'WorldOption.sav'))
    expect((await prov.undo(p, undo, ctx)).success).toBe(true)
    expect(readFileSync(join(w, 'WorldOption.sav'), 'utf-8')).toBe('world option')
    // a tampered undo point is refused
    expect((await prov.undo(p, { ...undo, data: { world: '..', file: '../../x' } }, ctx)).success).toBe(false)
  })

  it('says when the server is not installed', async () => {
    const s = createServer(ctx, {})
    const problems = await palworldServer(() => false).preStart!.check(toProfile(s), ctx)
    expect(problems.map(x => x.id)).toEqual([PROBLEM.notInstalled])
  })
})

describe('world snapshots', () => {
  it('has nothing to back up before the first save', async () => {
    const s = createServer(ctx, {})
    install(s.installDir, { saved: false })
    expect(await takeSnapshot(ctx, s.id, 'manual')).toBeNull()
    expect(await palworldSaves.snapshot!(s.id, ctx)).toEqual({ success: false, message: NOTHING_YET })
  })

  it('snapshots the world (not the game backups) and goes back to it with an undo point', async () => {
    const s = createServer(ctx, {})
    const w = install(s.installDir)
    ensureSettings(ctx, s)
    const snap = await takeSnapshot(ctx, s.id, 'manual', { manual: true })
    expect(snap).not.toBeNull()
    writeFileSync(join(w, 'Level.sav'), 'level v2')
    writeFileSync(join(w, 'Players', '00000000000000000000000000000003.sav'), 'new player')
    const r = await restore(ctx, s.id, snap!.id)
    expect(r.success).toBe(true)
    expect(r.undoId).toBeTruthy()
    expect(readFileSync(join(w, 'Level.sav'), 'utf-8')).toBe('level v1')
    expect(existsSync(join(w, 'Players', '00000000000000000000000000000003.sav'))).toBe(false)
    // the game's own backups are where they were
    expect(readFileSync(join(w, 'backup', 'world', '2026.12.03-10.00.00', 'Level.sav'), 'utf-8')).toBe('game backup')
    const list = snapshotList(ctx, s.id)
    expect(list.some(x => x.undo)).toBe(true)
    // the undo point brings v2 back
    expect((await restore(ctx, s.id, r.undoId!)).success).toBe(true)
    expect(readFileSync(join(w, 'Level.sav'), 'utf-8')).toBe('level v2')
  })

  it('refuses to restore while the server runs', async () => {
    const s = createServer(ctx, {})
    install(s.installDir)
    const snap = await takeSnapshot(ctx, s.id, 'manual')
    setServerHooks(() => true, async () => true)
    expect((await restore(ctx, s.id, snap!.id)).success).toBe(false)
  })
})

describe('the Configs provider', () => {
  it('stops a bad change and keeps the app copy in step after a save', async () => {
    const s = createServer(ctx, { name: 'Old' })
    install(s.installDir)
    ensureSettings(ctx, s)
    expect(await palworldConfigs.resolve('settings', s.id, ctx)).toBe(settingsPathOf(ctx, s))
    expect(await palworldConfigs.check!('settings', s.id, { ServerPlayerMaxNum: 40 }, ctx)).toHaveProperty('ServerPlayerMaxNum')
    expect(await palworldConfigs.check!('settings', s.id, { ExpRate: 2 }, ctx)).toEqual({})
    await palworldConfigs.afterWrite!('settings', s.id, { ServerName: 'New', ServerPlayerMaxNum: '12' }, ctx)
    expect(getServer(ctx, s.id)).toMatchObject({ name: 'New', players: 12 })
  })
})

describe('firewall and diagnostics', () => {
  it('opens only the game port, and hands the passwords to the scrubber', async () => {
    const { palworldMain } = await import('../index')
    const s = createServer(ctx, { consoleFriends: true })
    install(s.installDir)
    ensureSettings(ctx, s, { ServerPassword: 'joinpw' })
    if (OS === 'win32') {
      const fw = palworldMain.firewallEntries!(ctx)
      expect(fw).toHaveLength(1)
      expect(fw[0].ports).toEqual([8211, 27015])
      expect(fw[0].program).toMatch(/PalServer-Win64-Shipping-Cmd\.exe$/)
    }
    const d = await palworldMain.diagnostics!(ctx)
    expect(d.secrets).toContain('joinpw')
    expect(d.lines.join('\n')).not.toContain(ctx.secrets!.get(adminKeyOf(s.id))!)
  })
})
