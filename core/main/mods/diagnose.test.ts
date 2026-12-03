import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { mkdtempSync, rmSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import type { CoreContext } from '../../../shared/games/types'
import { DiagnoseService } from './diagnose'
import { memoryAdapter, mod } from './testAdapter'

let dir: string
let ctx: CoreContext
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'gh-diag-'))
  ctx = { os: 'linux', dataDir: dir, steamcmdDir: '', log: { info() {}, warn() {}, error() {} } }
})
afterEach(() => rmSync(dir, { recursive: true, force: true }))

function setup() {
  const mods = [
    mod('Lib'), mod('BetterUI', { requires: ['Lib'] }), mod('Plants'), mod('Map', { requires: ['Lib'] }),
    mod('Boats'), mod('Old', { enabled: false }), mod('Chests'), mod('Combat'),
  ]
  const a = memoryAdapter([{ id: 'p-main', name: 'Main', createdAt: '', mods, files: {} }])
  return { a, d: new DiagnoseService(a, ctx) }
}

// what the game "does" with the copy that's on: broken when Map is on
async function brokenNow(a: ReturnType<typeof memoryAdapter>, culprit: (on: Set<string>) => boolean) {
  const active = a.activations[a.activations.length - 1]
  const p = a.profiles.get(active!)!
  return culprit(new Set(p.mods.filter(m => m.enabled).map(m => m.id)))
}

describe('find the broken mod (wizard)', () => {
  it('works on a temporary copy and finds the culprit, leaving the real profile alone', async () => {
    const { a, d } = setup()
    await a.activate('p-main', ctx)
    const before = structuredClone(a.profiles.get('p-main'))
    let v = await d.start(null, null)
    expect(v.active).toBe(true)
    expect(v.test?.on).toEqual([]) // first: every mod off
    const work = d.workId!
    expect(a.profiles.get(work)).toMatchObject({ temporary: true })
    expect(await a.active(ctx)).toBe(work)
    let guard = 20
    while (!v.result && guard--) {
      const p = a.profiles.get(work)!
      // never a mod without what it needs, never the one that was already off
      for (const m of p.mods) if (m.enabled && m.requires) for (const r of m.requires) expect(p.mods.find(x => x.id === r)?.enabled).toBe(true)
      expect(p.mods.find(m => m.id === 'Old')!.enabled).toBe(false)
      v = await d.answer(await brokenNow(a, on => on.has('Map')))
    }
    expect(v.result).toEqual({ kind: 'one', mods: ['Map'], needs: ['Lib'] })
    expect(a.profiles.get('p-main')).toEqual(before)
    await d.restore()
    expect(await a.active(ctx)).toBe('p-main')
    expect(a.profiles.has(work)).toBe(false)
    expect(d.view()).toEqual({ active: false })
  })

  it('the quick check takes fewer starts, and says so when it is two mods clashing', async () => {
    const run = async (mode: 'thorough' | 'quick', culprit: (on: Set<string>) => boolean) => {
      const { a, d } = setup()
      await a.activate('p-main', ctx)
      let v = await d.start(null, null, mode)
      let guard = 20
      while (!v.result && guard--) v = await d.answer(await brokenNow(a, culprit))
      const view = d.view()
      await d.restore()
      return { v, steps: view.step! - 1, quick: view.quick }
    }
    const thorough = await run('thorough', on => on.has('Combat'))
    const quick = await run('quick', on => on.has('Combat'))
    expect(quick.v.result).toEqual({ kind: 'one', mods: ['Combat'], needs: [] })
    expect(quick.quick).toBe(true)
    expect(thorough.quick).toBeUndefined()
    expect(quick.steps).toBeLessThan(thorough.steps)
    const clash = await run('quick', on => on.has('Plants') && on.has('Combat'))
    expect(clash.v.result).toMatchObject({ kind: 'many', quickMiss: true })
  })

  it('can turn the culprit off in the real profile, only when asked', async () => {
    const { a, d } = setup()
    await a.activate('p-main', ctx)
    let v = await d.start('p-main', null)
    while (!v.result) v = await d.answer(await brokenNow(a, on => on.has('Chests')))
    await d.restore(d.idsOf(v.result.mods))
    const main = a.profiles.get('p-main')!
    expect(main.mods.find(m => m.id === 'Chests')!.enabled).toBe(false)
    expect(main.mods.filter(m => m.id !== 'Chests' && m.id !== 'Old').every(m => m.enabled)).toBe(true)
  })

  it('"Restore my mods" works at any step and goes back to Vanilla when that was on', async () => {
    const { a, d } = setup()
    await d.start('p-main', null)
    await d.answer(false)
    await d.restore()
    expect(await a.active(ctx)).toBeNull()
    expect([...a.profiles.values()].some(p => p.temporary)).toBe(false)
  })

  it('can go back a step, keeps the session across restarts, and refuses a second one', async () => {
    const { a, d } = setup()
    await d.start('p-main', null)
    const first = d.view()
    await d.answer(false)
    expect(d.view().step).toBe(2)
    expect((await d.back()).step).toBe(1)
    expect(d.view().test).toEqual(first.test)
    // a new service (the app restarted) still knows
    const again = new DiagnoseService(a, ctx)
    expect(again.view().active).toBe(true)
    await expect(again.start('p-main', null)).rejects.toThrow(/already/)
  })

  it('suggests an answer from the log after a test run and shows the log suspects', async () => {
    const { a, d } = setup()
    await d.start('p-main', { crashed: true, summary: 'x', suspects: [{ modId: 'Map', name: 'Map', score: 5, reasons: ['threw errors'], evidence: ['line'] }, { modId: 'Gone', name: 'Gone', score: 1, reasons: [], evidence: [] }] })
    expect(d.view().suspects?.map(s => s.modId)).toEqual(['Map'])
    d.markLaunched()
    d.sessionEnded({ crashed: true, summary: 'Map threw 3 errors', suspects: [] })
    expect(d.view().autoVerdict).toEqual({ broken: true, summary: 'Map threw 3 errors' })
    await d.answer(true)
    expect(d.view().autoVerdict).toBeUndefined()
    void a
  })

  it('refuses Vanilla and profiles with nothing on', async () => {
    const a = memoryAdapter([{ id: 'p-off', name: 'Off', createdAt: '', mods: [mod('A', { enabled: false })], files: {} }])
    const d = new DiagnoseService(a, ctx)
    await expect(d.start(null, null)).rejects.toThrow(/Pick the mod profile/)
    await expect(d.start('p-off', null)).rejects.toThrow(/no mods turned on/)
    expect(d.running).toBe(false)
  })
})
