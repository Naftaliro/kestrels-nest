import { describe, it, expect } from 'vitest'
import { existsSync, readFileSync, mkdirSync, writeFileSync } from 'fs'
import { join } from 'path'
import { tempCtx, fakeModDeps, BEP } from './fixtures'
import { installMods, readSet } from '../mods'
import { valheimProfiles, readCrash } from '../profiles'
import { loadSettings } from '../store'
import { ProfileService } from '../../../../core/main/mods/profileService'
import { DiagnoseService } from '../../../../core/main/mods/diagnose'

function setup() {
  const ctx = tempCtx()
  const game = join(ctx.dataDir, '..', 'game')
  mkdirSync(game, { recursive: true })
  const f = fakeModDeps(ctx, game)
  const adapter = valheimProfiles(() => f.d)
  return { ctx, game, ...f, adapter, service: new ProfileService('valheim', adapter, ctx) }
}

describe('Valheim on the core profile service', () => {
  it('keeps profiles where they always were, with Vanilla as no active profile', async () => {
    const { ctx, service, adapter } = setup()
    const id = await service.create('Friends')
    expect(id).toMatch(/^p-[a-f0-9]{10}$/)
    expect(readSet(join(ctx.dataDir, 'profiles', id)).name).toBe('Friends')
    await service.switchTo(id)
    expect(loadSettings(ctx).activeProfile).toBe(id)
    await service.turnOffAll()
    expect(loadSettings(ctx).activeProfile).toBeNull()
    expect(await adapter.active(ctx)).toBeNull()
    await service.turnBackOn()
    expect(loadSettings(ctx).activeProfile).toBe(id)
    await service.rename(id, 'Friday')
    expect((await service.list()).profiles.map(p => p.name)).toEqual(['Vanilla', 'Friday'])
    await service.remove(id)
    expect(existsSync(join(ctx.dataDir, 'profiles', id))).toBe(false)
    expect(loadSettings(ctx).activeProfile).toBeNull()
  })

  it('duplicates a profile with its mods and settings, as a separate folder', async () => {
    const { ctx, d, service } = setup()
    const id = await service.create('Main')
    await installMods(d, { kind: 'client', id }, ['Azumatt-Sleepover-1.1.0'], 'exact')
    const cfg = join(ctx.dataDir, 'profiles', id, 'BepInEx', 'config', 'Azumatt.Sleepover.cfg')
    mkdirSync(join(cfg, '..'), { recursive: true })
    writeFileSync(cfg, '[General]\nSleepAnywhere = true\n')
    const copy = await service.duplicate(id)
    const dir = join(ctx.dataDir, 'profiles', copy)
    expect(readSet(dir)).toMatchObject({ name: 'Main copy', mods: [{ fullName: 'Azumatt-Sleepover', version: '1.1.0' }] })
    expect(readFileSync(join(dir, 'BepInEx', 'config', 'Azumatt.Sleepover.cfg'), 'utf-8')).toContain('SleepAnywhere = true')
  })

  it('lists mods with what they need from their manifest, and turns several off at once', async () => {
    const { ctx, d, adapter } = setup()
    const id = await adapter.create('Map', ctx)
    await installMods(d, { kind: 'client', id }, ['Smoothbrain-Minimap-3.0.0'], 'exact')
    const dir = join(ctx.dataDir, 'profiles', id)
    writeFileSync(join(dir, 'BepInEx', 'plugins', 'Smoothbrain-Minimap', 'manifest.json'), JSON.stringify({ name: 'Minimap', dependencies: [`${BEP}-5.4.2202`, 'ValheimModding-Jotunn-2.19.0'] }))
    const mods = await adapter.mods(id, ctx)
    expect(mods.map(m => [m.id, m.version, m.enabled, m.requires])).toEqual([
      ['Smoothbrain-Minimap', '3.0.0', true, ['ValheimModding-Jotunn']],
      ['ValheimModding-Jotunn', '2.19.0', true, []],
    ])
    await adapter.setEnabled(id, { 'Smoothbrain-Minimap': false, 'ValheimModding-Jotunn': false }, ctx)
    expect(readSet(dir).mods.every(m => !m.enabled)).toBe(true)
    expect(existsSync(join(dir, 'BepInEx', 'plugins', 'Smoothbrain-Minimap', 'Minimap.dll.old'))).toBe(true)
    // the manifest is read from its .old name too
    expect((await adapter.mods(id, ctx))[0].requires).toEqual(['ValheimModding-Jotunn'])
  })

  it('rolls back to the last working setup: versions, switches and settings files', async () => {
    const { ctx, d, service } = setup()
    const id = await service.create('Main')
    const ref = { kind: 'client' as const, id }
    await installMods(d, ref, ['Azumatt-Sleepover-1.0.0'], 'exact')
    const dir = join(ctx.dataDir, 'profiles', id)
    const cfg = join(dir, 'BepInEx', 'config', 'Azumatt.Sleepover.cfg')
    mkdirSync(join(cfg, '..'), { recursive: true })
    writeFileSync(cfg, 'SleepAnywhere = true\n')
    await service.recordGood('client', id, '100', 'ran 30 minutes')
    // then: an update, a new mod, a changed setting
    await installMods(d, ref, ['Azumatt-Sleepover-1.1.0', 'Admin-ServerTools'], 'exact')
    writeFileSync(cfg, 'SleepAnywhere = false\n')
    const r = await service.rollback('client', id)
    expect(readSet(dir).mods.map(m => [m.fullName, m.version])).toEqual([['Azumatt-Sleepover', '1.0.0']])
    expect(readFileSync(cfg, 'utf-8')).toBe('SleepAnywhere = true\n')
    expect(r.notes.join(' ')).toMatch(/ServerTools removed.*back to the version that worked/)
  })

  it('works through "find the broken mod" on a hidden working copy, never the real profile', async () => {
    const { ctx, d, service, adapter } = setup()
    const id = await service.create('Main')
    await installMods(d, { kind: 'client', id }, ['Azumatt-Sleepover-1.1.0', 'Admin-ServerTools-1.0.0', 'ValheimModding-Jotunn-2.20.0'], 'exact')
    await service.switchTo(id)
    const diag = new DiagnoseService(adapter, ctx)
    let v = await diag.start(null, null)
    const work = diag.workId!
    expect(loadSettings(ctx).activeProfile).toBe(work)
    expect((await service.list()).profiles.map(p => p.name)).toEqual(['Vanilla', 'Main'])
    while (!v.result) {
      const on = readSet(join(ctx.dataDir, 'profiles', work)).mods.filter(m => m.enabled).map(m => m.fullName)
      v = await diag.answer(on.includes('Admin-ServerTools'))
    }
    expect(v.result).toMatchObject({ kind: 'one', mods: ['ServerTools'] })
    expect(diag.idsOf(v.result!.mods)).toEqual(['Admin-ServerTools'])
    expect(readSet(join(ctx.dataDir, 'profiles', id)).mods.every(m => m.enabled)).toBe(true)
    await diag.restore()
    expect(loadSettings(ctx).activeProfile).toBe(id)
    expect(existsSync(join(ctx.dataDir, 'profiles', work))).toBe(false)
  })

  it('reads the profile\'s BepInEx log for culprits, mapped to its mods', async () => {
    const { ctx, d, adapter } = setup()
    const id = await adapter.create('Main', ctx)
    await installMods(d, { kind: 'client', id }, ['Azumatt-Sleepover-1.1.0'], 'exact')
    const dir = join(ctx.dataDir, 'profiles', id)
    writeFileSync(join(dir, 'BepInEx', 'LogOutput.log'), '[Error  :   BepInEx] Error loading [Sleepover 1.1.0] : boom\n[Message:   BepInEx] Chainloader startup complete (0 loaded, 0 skipped, 1 failed)\n')
    const r = readCrash(ctx, id, null)!
    expect(r).toMatchObject({ crashed: true, suspects: [{ modId: 'Azumatt-Sleepover', reasons: ['failed to load'] }] })
    // a log from before the session doesn't count
    expect(readCrash(ctx, id, Date.now() + 3600_000)).toBeNull()
    expect(readCrash(ctx, null, null)).toBeNull()
  })

  it('watches the servers it manages from their own appmanifest', async () => {
    const { ctx, adapter } = setup()
    const { createServer } = await import('../store')
    const s = createServer(ctx, { name: 'Friday', installDir: join(ctx.dataDir, '..', 'srv') })
    const t = await adapter.watchTargets!(ctx)
    expect(t).toEqual([{ key: `server:${s.id}`, kind: 'server', label: 'Server "Friday"', appId: 896660, manifestPath: join(ctx.dataDir, '..', 'srv', 'steamapps', 'appmanifest_896660.acf'), profileId: null, modded: false }])
  })
})
