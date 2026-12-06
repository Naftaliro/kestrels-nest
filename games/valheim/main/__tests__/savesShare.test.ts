import { describe, it, expect } from 'vitest'
import { mkdirSync, writeFileSync, readFileSync, existsSync } from 'fs'
import { join } from 'path'
import { tempCtx, fakeModDeps, BEP } from './fixtures'
import { createServer, updateServer, getServer } from '../store'
import { saveDirOf, serverModsDir, profileDir } from '../paths'
import { takeSnapshot, restore, snapshotList, setRunningCheck, uploadWorld, worldsIn } from '../saves'
import { installMods, readSet, setEnabled } from '../mods'
import { exportBundle, importBundle, previewLines, mergeConfigs, compareWithHost, sharedConfigs } from '../share'
import { valheimConfigs, cfgFiles } from '../configs'
import { encodeShareCode, decodeShareCode } from '../../../../shared/share/shareCode'

function world(dir: string, name: string, content: string) {
  const w = join(dir, 'worlds_local', name)
  mkdirSync(w, { recursive: true })
  writeFileSync(join(w, '_main.1.fwl2'), `meta ${content}`)
  writeFileSync(join(w, '_main.1.db2'), content)
  writeFileSync(join(w, '_main.1.ok'), '')
}

describe('Valheim saves', () => {
  it('restores a snapshot, after making an undo snapshot of what was there; refuses while running', async () => {
    const ctx = tempCtx()
    const s = createServer(ctx, { name: 'Vikings', password: 'skal-123', world: 'Midgard', installDir: join(ctx.dataDir, 'srv') })
    const save = saveDirOf(ctx, s)
    world(save, 'Midgard', 'day 1')
    writeFileSync(join(save, 'adminlist.txt'), '// admins\nSteam_76561198000000001\n')
    const first = await takeSnapshot(ctx, s.id, 'manual', { manual: true })
    world(save, 'Midgard', 'day 9, burned down')
    setRunningCheck(() => true)
    expect((await restore(ctx, s.id, first!.id)).success).toBe(false)
    setRunningCheck(() => false)
    const r = await restore(ctx, s.id, first!.id)
    expect(r.success).toBe(true)
    expect(readFileSync(join(save, 'worlds_local', 'Midgard', '_main.1.db2'), 'utf-8')).toBe('day 1')
    const list = snapshotList(ctx, s.id)
    expect(list.find(x => x.id === r.undoId)).toMatchObject({ undo: true, extra: { world: 'Midgard' } })
    // the undo point says when it goes back to, in words (not the backup's id), and every
    // backup, the ones made by hand too, names its world
    expect(list.find(x => x.id === r.undoId)?.label).toBe(`Before going back to ${new Date(first!.createdAt).toLocaleString()}`)
    expect(list.find(x => x.id === first!.id)).toMatchObject({ manual: true, extra: { world: 'Midgard' } })
    // the undo snapshot brings the newer world back
    await restore(ctx, s.id, r.undoId!)
    expect(readFileSync(join(save, 'worlds_local', 'Midgard', '_main.1.db2'), 'utf-8')).toBe('day 9, burned down')
  })

  it('brings a world from the game on this PC into a server and makes it the server\'s world', async () => {
    const ctx = tempCtx()
    const s = createServer(ctx, { name: 'Vikings', password: 'skal-123', installDir: join(ctx.dataDir, 'srv') })
    const client = join(ctx.dataDir, '..', 'LocalLow', 'IronGate', 'Valheim')
    world(client, 'MyHome', 'single player world')
    setRunningCheck(() => false)
    const r = await uploadWorld(ctx, s.id, client, 'MyHome', true)
    expect(r.success).toBe(true)
    expect(getServer(ctx, s.id).world).toBe('MyHome')
    expect(worldsIn(saveDirOf(ctx, s)).map(w => w.name)).toEqual(['MyHome'])
  })
})

describe('Valheim share codes', () => {
  it('host code -> guest profile: exact versions, no server-only mods, settings merged, mod sets match', async () => {
    const ctx = tempCtx()
    const srvDir = join(ctx.dataDir, '..', 'srv')
    const game = join(ctx.dataDir, '..', 'client')
    mkdirSync(game, { recursive: true })
    const { d } = fakeModDeps(ctx, game, srvDir)
    const s = createServer(ctx, { name: 'Vikings', password: 'skal-123', installDir: srvDir })
    const sref = { kind: 'server' as const, id: s.id }
    d.dirOf = (ref) => (ref.kind === 'server' ? serverModsDir(ctx, ref.id) : profileDir(ctx, ref.id))
    await installMods(d, sref, ['Azumatt-Sleepover-1.0.0', 'Admin-ServerTools', 'Smoothbrain-Minimap'], 'exact')
    // sides as the host set them
    const set = readSet(serverModsDir(ctx, s.id))
    set.mods.find(m => m.fullName === 'Admin-ServerTools')!.side = 'server'
    set.mods.find(m => m.fullName === 'Azumatt-Sleepover')!.side = 'both'
    const { writeSet } = await import('../mods')
    writeSet(serverModsDir(ctx, s.id), set)
    updateServer(ctx, s.id, { modded: true })
    writeFileSync(join(serverModsDir(ctx, s.id), 'BepInEx', 'config', 'Azumatt.Sleepover.cfg'), '## comment\r\n[General]\r\n\r\n## How many must sleep\r\n# Setting type: Int32\r\n# Default value: 1\r\nSleepers = 3\r\nAdminPassword = hunter2\r\n')

    const bundle = await exportBundle(ctx, { profileId: s.id, address: '203.0.113.5', includePassword: true })
    expect(bundle.mods.find(m => m.id === 'Azumatt-Sleepover')).toMatchObject({ version: '1.0.0', side: 'both' })
    expect(bundle.server).toEqual({ address: '203.0.113.5', port: 2456, password: 'skal-123' })
    expect(bundle.configs!['Azumatt.Sleepover.cfg']).toEqual({ 'General.Sleepers': '3' })
    expect(bundle.configs!['BepInEx.cfg']).toBeUndefined()

    // through a real code and back
    const decoded = await decodeShareCode(await encodeShareCode(bundle))
    expect(decoded.ok).toBe(true)
    const b = (decoded as { ok: true; bundle: typeof bundle }).bundle
    expect(previewLines(b).join('\n')).toMatch(/1 mod runs only on the server/)
    const r = await importBundle(ctx, d, b)
    expect(r.success).toBe(true)
    const pdir = profileDir(ctx, r.profileId!)
    const guest = readSet(pdir)
    expect(guest.mods.map(m => `${m.fullName}-${m.version}`).sort()).toEqual(['Azumatt-Sleepover-1.0.0', 'Smoothbrain-Minimap-3.0.0', 'ValheimModding-Jotunn-2.19.0'].sort())
    expect(guest.loader).toBe(readSet(serverModsDir(ctx, s.id)).loader)
    // a file the mod hasn't written yet gets just the host's keys (the mod fills in the rest)
    expect(readFileSync(join(pdir, 'BepInEx', 'config', 'Azumatt.Sleepover.cfg'), 'utf-8')).toMatch(/^\[General\]\r?\n(\r?\n)?Sleepers = 3\r?\n$/)
    expect(compareWithHost(pdir, b)).toEqual([])
    expect(JSON.parse(readFileSync(join(pdir, 'join.json'), 'utf-8'))).toMatchObject({ address: '203.0.113.5', port: 2456, password: 'skal-123' })
    // turning a mod off on the guest shows up in the compare
    await setEnabled(d, { kind: 'client', id: r.profileId! }, 'Azumatt-Sleepover', false)
    expect(compareWithHost(pdir, b)).toEqual([expect.objectContaining({ fullName: 'Azumatt-Sleepover', problem: 'missingOnGuest' })])
    expect(existsSync(join(game, process.platform === 'win32' ? 'winhttp.dll' : 'doorstop_libs'))).toBe(true)
    void BEP
  })

  it('merges settings key by key, keeps comments, and never takes private-looking keys', () => {
    const ctx = tempCtx()
    const dir = join(ctx.dataDir, 'p')
    mkdirSync(join(dir, 'BepInEx', 'config'), { recursive: true })
    writeFileSync(join(dir, 'BepInEx', 'config', 'a.cfg'), '## keep me\n[General]\nSpeed = 1\nOther = x\n')
    expect(mergeConfigs(dir, { 'a.cfg': { 'General.Speed': '5', 'General.WebhookUrl': 'https://evil' }, '../x.cfg': { 'a.b': 1 } })).toBe(1)
    expect(readFileSync(join(dir, 'BepInEx', 'config', 'a.cfg'), 'utf-8')).toBe('## keep me\n[General]\nSpeed = 5\nOther = x\n')
    expect(sharedConfigs(join(ctx.dataDir, 'nothing'))).toEqual({})
  })
})

describe('Valheim configs', () => {
  it('lists each mod set\'s .cfg files with a form from their comments and writes them keeping comments', async () => {
    const ctx = tempCtx()
    const s = createServer(ctx, { name: 'Vikings', password: 'skal-123', installDir: join(ctx.dataDir, 'srv') })
    const cfgDir = join(serverModsDir(ctx, s.id), 'BepInEx', 'config')
    mkdirSync(cfgDir, { recursive: true })
    writeFileSync(join(cfgDir, 'com.x.mod.cfg'), '[General]\r\n\r\n## Turn it on\r\n# Setting type: Boolean\r\n# Default value: true\r\nEnabled = true\r\n\r\n# Setting type: Single\r\n# Acceptable value range: From 0 to 10\r\nSpeed = 1.5\r\n')
    writeFileSync(join(cfgDir, '../evil.cfg'), 'x')
    const files = await valheimConfigs.files!(s.id, ctx)
    expect(files.map(f => f.id)).toEqual(['cfg-com.x.mod.cfg'])
    expect(files[0].schema!.fields).toEqual([
      expect.objectContaining({ key: 'General.Enabled', type: 'bool', default: true, help: 'Turn it on' }),
      expect.objectContaining({ key: 'General.Speed', type: 'float', min: 0, max: 10 }),
    ])
    expect(await valheimConfigs.resolve('cfg-com.x.mod.cfg', s.id, ctx)).toBe(join(cfgDir, 'com.x.mod.cfg'))
    expect(await valheimConfigs.resolve('cfg-com.x.mod.cfg', 's-nothere1', ctx)).toBeNull()
    expect(await valheimConfigs.resolve('server', s.id, ctx)).toMatch(/server\.json$/)
    expect(cfgFiles(ctx, 'bad scope')).toEqual([])
    // the server's own rules (a password inside the name)
    expect(await valheimConfigs.check!('server', s.id, { password: 'viki' }, ctx)).toHaveProperty('password')
    expect(await valheimConfigs.check!('server', s.id, { password: 'skal-123' }, ctx)).toEqual({})
  })
})
