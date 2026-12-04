import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { mkdtempSync, rmSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import type { CoreContext } from '../../../shared/games/types'
import { ProfileService } from './profileService'
import { memoryAdapter, mod } from './testAdapter'
import { VANILLA } from '../../../shared/mods/types'

let dir: string
let ctx: CoreContext
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'gh-profiles-'))
  ctx = { os: 'win32', dataDir: dir, steamcmdDir: '', log: { info() {}, warn() {}, error() {} } }
})
afterEach(() => rmSync(dir, { recursive: true, force: true }))

function service(seed = true) {
  const a = memoryAdapter(seed ? [
    { id: 'p-a', name: 'Friends server', createdAt: '2026-12-01T00:00:00Z', mods: [mod('Owner-Jotunn'), mod('Owner-Plant', { requires: ['Owner-Jotunn'] })], files: { 'BepInEx/config/plant.cfg': 'grow = 2' } },
    { id: 'p-b', name: 'Solo', createdAt: '2026-12-02T00:00:00Z', mods: [mod('Owner-Map')], files: {} },
  ] : [])
  return { a, s: new ProfileService('valheim', a, ctx) }
}

describe('profile service', () => {
  it('always lists Vanilla first and shows which profile is on', async () => {
    const { s } = service()
    const l = await s.list()
    expect(l.profiles.map(p => p.name)).toEqual(['Vanilla', 'Friends server', 'Solo'])
    expect(l.profiles[0]).toMatchObject({ id: VANILLA, vanilla: true })
    expect(l.active).toBe(VANILLA)
    await s.switchTo('p-b')
    expect((await s.list()).active).toBe('p-b')
  })

  it('creates, renames and duplicates with clean, unique names', async () => {
    const { s, a } = service()
    const id = await s.create('  Building\n mods ')
    expect(a.profiles.get(id)!.name).toBe('Building mods')
    expect(a.profiles.get(await s.create('Solo'))!.name).toBe('Solo (2)')
    await expect(s.create('')).rejects.toThrow(/name/)
    await expect(s.create('vanilla')).rejects.toThrow(/always there/)
    await expect(s.rename('p-a', 'solo')).rejects.toThrow(/already has that name/)
    await s.rename('p-a', 'Friday night')
    expect(a.profiles.get('p-a')!.name).toBe('Friday night')
    const copy = await s.duplicate('p-a')
    expect(a.profiles.get(copy)).toMatchObject({ name: 'Friday night copy', mods: a.profiles.get('p-a')!.mods })
    await expect(s.rename(VANILLA, 'x')).rejects.toThrow(/Pick a mod profile/)
    await expect(s.duplicate('p-gone')).rejects.toThrow(/gone/)
  })

  it('deleting the profile that is on switches to Vanilla and forgets its working setup', async () => {
    const { s, a } = service()
    await s.switchTo('p-a')
    await s.recordGood('client', 'p-a', '100', 'ran 30 minutes')
    await s.remove('p-a')
    expect(a.profiles.has('p-a')).toBe(false)
    expect((await s.list()).active).toBe(VANILLA)
    expect(s.lastGood('client', 'p-a')).toBeNull()
    await expect(s.remove(VANILLA)).rejects.toThrow()
  })

  it('"turn off all mods" is one click and one click back, and changes no profile', async () => {
    const { s, a } = service()
    await s.switchTo('p-a')
    const before = structuredClone(a.profiles.get('p-a'))
    expect(await s.turnOffAll()).toEqual({ previous: 'p-a' })
    const l = await s.list()
    expect(l.active).toBe(VANILLA)
    expect(l.previous).toBe('p-a')
    expect(a.profiles.get('p-a')).toEqual(before)
    expect(await s.turnBackOn()).toBe('p-a')
    expect((await s.list()).active).toBe('p-a')
  })

  it('hides working copies from the list', async () => {
    const { s, a } = service()
    await a.duplicate('p-a', 'tmp', ctx, { temporary: true })
    expect((await s.list()).profiles.map(p => p.name)).not.toContain('tmp')
  })

  it('shares a profile as a code and imports it as a new profile', async () => {
    const { s, a } = service()
    a.profiles.get('p-a')!.mods[1].enabled = false
    const { code, mods } = await s.exportCode('p-a')
    expect(code).toMatch(/^GH1\./)
    expect(mods).toBe(2)
    const preview = await s.previewCode(code)
    expect(preview).toMatchObject({ name: 'Friends server', mods: [{ name: 'Owner-Jotunn', version: '1.0.0', enabled: true }, { name: 'Owner-Plant', version: '1.0.0', enabled: false }] })
    // review M3: every mod with version, source and the runs-code flag, before anything installs
    expect(preview.preview.mods.map(m => [m.id, m.version, m.from, m.runsCode, !!m.off])).toEqual([
      ['Owner-Jotunn', '1.0.0', 'Thunderstore', true, false], ['Owner-Plant', '1.0.0', 'Thunderstore', true, true],
    ])
    const r = await s.importCode(code)
    const made = a.profiles.get(r.id)!
    expect(made.name).toBe('Friends server (2)')
    expect(made.mods.map(m => [m.id, m.version, m.enabled])).toEqual([['Owner-Jotunn', '1.0.0', true], ['Owner-Plant', '1.0.0', false]])
    await expect(s.importCode('GH1.nope.123')).rejects.toThrow()
    // a code for another game
    const other = new ProfileService('pz', a, ctx)
    await expect(other.importCode(code)).rejects.toThrow(/different game/)
  })

  it('keeps the last working setup and rolls back to it, with undo', async () => {
    const { s, a } = service()
    await s.recordGood('client', 'p-a', '100', 'ran 30 minutes and quit normally')
    expect(s.lastGood('client', 'p-a')).toMatchObject({ buildId: '100', snapshot: { mods: [{ id: 'Owner-Jotunn', version: '1.0.0' }, { id: 'Owner-Plant' }] } })
    // later: a mod got updated and a setting changed
    const p = a.profiles.get('p-a')!
    p.mods[0].version = '2.0.0'
    p.files['BepInEx/config/plant.cfg'] = 'grow = 9'
    await s.rollback('client', 'p-a')
    expect(p.mods[0].version).toBe('1.0.0')
    expect(p.files['BepInEx/config/plant.cfg']).toBe('grow = 2')
    expect(s.canUndoRollback('p-a')).toBe(true)
    await s.undoRollback('p-a')
    expect(p.mods[0].version).toBe('2.0.0')
    expect(p.files['BepInEx/config/plant.cfg']).toBe('grow = 9')
    expect(s.canUndoRollback('p-a')).toBe(false)
    await expect(s.rollback('client', 'p-b')).rejects.toThrow(/no working setup/)
    expect((await s.list()).profiles.find(x => x.id === 'p-a')?.lastGood).toMatchObject({ buildId: '100' })
  })
})
