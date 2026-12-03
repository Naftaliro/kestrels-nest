import { describe, it, expect } from 'vitest'
import { existsSync, readFileSync, mkdirSync } from 'fs'
import { join } from 'path'
import { tempCtx, fakeModDeps, BEP } from './fixtures'
import { installMods, readSet, removeMod, setEnabled, updatesFor, updateMods, loaderState, setAsProfile, importProfile, exportR2z, readR2z } from '../mods'

function setup() {
  const ctx = tempCtx()
  const game = join(ctx.dataDir, '..', 'game')
  mkdirSync(game, { recursive: true })
  return { ctx, game, ...fakeModDeps(ctx, game) }
}

describe('Valheim mod sets', () => {
  it('installs a mod with what it needs at exact versions, and the loader into the set and its starters into the game folder', async () => {
    const { d, game, downloads } = setup()
    const ref = { kind: 'client' as const, id: 'p-aaaaaa' }
    const r = await installMods(d, ref, ['Smoothbrain-Minimap-3.0.0'], 'exact')
    const dir = d.dirOf(ref)
    // loader: the newest the mods allow, exact mode keeps the highest asked-for version
    expect(r.installed.map(x => x.fullName)).toEqual([BEP, 'ValheimModding-Jotunn', 'Smoothbrain-Minimap'])
    expect(readSet(dir).mods.map(m => [m.fullName, m.version, m.root])).toEqual([
      ['Smoothbrain-Minimap', '3.0.0', true],
      ['ValheimModding-Jotunn', '2.19.0', false],
    ])
    expect(existsSync(join(dir, 'BepInEx', 'core', 'BepInEx.Preloader.dll'))).toBe(true)
    expect(existsSync(join(dir, 'BepInEx', 'plugins', 'Smoothbrain-Minimap', 'Minimap.dll'))).toBe(true)
    // the game folder only gets the starter files
    if (d.os === 'win32') {
      expect(existsSync(join(game, 'winhttp.dll'))).toBe(true)
      expect(existsSync(join(game, 'doorstop_libs'))).toBe(false)
    } else expect(existsSync(join(game, 'doorstop_libs', 'libdoorstop_x64.so'))).toBe(true)
    expect(existsSync(join(game, 'BepInEx'))).toBe(false)
    expect(loaderState(d, ref)).toMatchObject({ inSet: true, inGame: true })
    // a second install of the same thing downloads nothing
    downloads.length = 0
    await installMods(d, ref, ['Smoothbrain-Minimap-3.0.0'], 'exact')
    expect(downloads).toEqual([])
  })

  it('turns a mod off and on the way r2modman does (.old), and removes mods only it needed', async () => {
    const { d } = setup()
    const ref = { kind: 'server' as const, id: 's-bbbbbb' }
    await installMods(d, ref, ['Smoothbrain-Minimap'], 'latest')
    const dir = d.dirOf(ref)
    const dll = join(dir, 'BepInEx', 'plugins', 'Smoothbrain-Minimap', 'Minimap.dll')
    await setEnabled(d, ref, 'Smoothbrain-Minimap', false)
    expect(existsSync(dll)).toBe(false)
    expect(existsSync(`${dll}.old`)).toBe(true)
    expect(readSet(dir).mods.find(m => m.fullName === 'Smoothbrain-Minimap')!.enabled).toBe(false)
    await setEnabled(d, ref, 'Smoothbrain-Minimap', true)
    expect(existsSync(dll)).toBe(true)
    // latest mode: Jotunn comes at its newest
    expect(readSet(dir).mods.find(m => m.fullName === 'ValheimModding-Jotunn')!.version).toBe('2.20.0')
    const r = await removeMod(d, ref, 'Smoothbrain-Minimap')
    expect(r.removed.sort()).toEqual(['Smoothbrain-Minimap', 'ValheimModding-Jotunn'])
    expect(readSet(dir).mods).toEqual([])
    expect(existsSync(join(dir, 'BepInEx', 'plugins', 'ValheimModding-Jotunn'))).toBe(false)
  })

  it('a mod the user added keeps living when what needed it goes', async () => {
    const { d } = setup()
    const ref = { kind: 'client' as const, id: 'p-cccccc' }
    await installMods(d, ref, ['ValheimModding-Jotunn'], 'latest')
    await installMods(d, ref, ['Smoothbrain-Minimap'], 'latest')
    await removeMod(d, ref, 'Smoothbrain-Minimap')
    expect(readSet(d.dirOf(ref)).mods.map(m => m.fullName)).toEqual(['ValheimModding-Jotunn'])
  })

  it('finds and applies updates, keeping a turned-off mod off', async () => {
    const { d } = setup()
    const ref = { kind: 'client' as const, id: 'p-dddddd' }
    await installMods(d, ref, ['Azumatt-Sleepover-1.0.0', `${BEP}-5.4.2202`], 'exact')
    await setEnabled(d, ref, 'Azumatt-Sleepover', false)
    const ups = await updatesFor(d, ref)
    expect(ups).toEqual([
      { fullName: 'Azumatt-Sleepover', from: '1.0.0', to: '1.1.0' },
      { fullName: BEP, from: '5.4.2202', to: '5.4.2333' },
    ])
    await updateMods(d, ref)
    const set = readSet(d.dirOf(ref))
    expect(set.loader).toBe('5.4.2333')
    expect(set.mods[0]).toMatchObject({ fullName: 'Azumatt-Sleepover', version: '1.1.0', enabled: false })
    expect(existsSync(join(d.dirOf(ref), 'BepInEx', 'plugins', 'Azumatt-Sleepover', 'Sleepover.dll.old'))).toBe(true)
  })

  it('round-trips an r2modman profile export (mods, versions, off switches, settings files)', async () => {
    const { d } = setup()
    const a = { kind: 'client' as const, id: 'p-eeeeee' }
    await installMods(d, a, ['Azumatt-Sleepover-1.0.0'], 'exact')
    await setEnabled(d, a, 'Azumatt-Sleepover', false)
    const { writeFileSync } = await import('fs')
    writeFileSync(join(d.dirOf(a), 'BepInEx', 'config', 'Azumatt.Sleepover.cfg'), '[General]\r\nEnabled = false\r\n')
    const p = setAsProfile(d.dirOf(a))
    expect(p.mods.map(m => `${m.fullName}-${m.version}-${m.enabled}`)).toContain('Azumatt-Sleepover-1.0.0-false')
    const read = readR2z(exportR2z(d.dirOf(a)))
    const b = { kind: 'client' as const, id: 'p-ffffff' }
    await importProfile(d, b, read)
    const set = readSet(d.dirOf(b))
    expect(set.mods.map(m => [m.fullName, m.version, m.enabled])).toEqual([['Azumatt-Sleepover', '1.0.0', false]])
    expect(readFileSync(join(d.dirOf(b), 'BepInEx', 'config', 'Azumatt.Sleepover.cfg'), 'utf-8')).toContain('Enabled = false')
  })

  it("says what's wrong when a pinned version is gone", async () => {
    const { d } = setup()
    await expect(installMods(d, { kind: 'client', id: 'p-gggggg' }, ['Nobody-Nothing-1.0.0'], 'exact')).rejects.toThrow(/isn't on Thunderstore/)
  })
})
