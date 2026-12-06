import { describe, it, expect, vi } from 'vitest'
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, existsSync, symlinkSync, readdirSync, appendFileSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import { executePlan, undoPlan, undoLatestPlan, planProblems, listUndo, recoverInterrupted } from './planExecutor'
import type { ModInstallPlan } from '../../../shared/games/types'

function setup() {
  const root = mkdtempSync(join(tmpdir(), 'gh-plan-'))
  const game = join(root, 'game')
  const src = join(root, 'download')
  const undo = join(root, 'undo')
  mkdirSync(game, { recursive: true })
  mkdirSync(src, { recursive: true })
  return { root, game, src, undo }
}

const read = (p: string) => readFileSync(p, 'utf-8')

describe('running a mod install plan', () => {
  it('writes, copies and leaves user files alone with ifMissing; undo puts everything back', async () => {
    const t = setup()
    mkdirSync(join(t.game, 'BepInEx', 'config'), { recursive: true })
    writeFileSync(join(t.game, 'BepInEx', 'config', 'mod.cfg'), 'mine')
    writeFileSync(join(t.game, 'winhttp.dll'), 'old proxy')
    writeFileSync(join(t.src, 'Mod.dll'), 'mod code')
    const plan: ModInstallPlan = {
      target: { kind: 'game', dir: t.game },
      ops: [
        { op: 'mkdir', path: 'BepInEx/plugins' },
        { op: 'copy', from: join(t.src, 'Mod.dll'), to: 'BepInEx/plugins/Owner-Mod/Mod.dll' },
        { op: 'writeBytes', path: 'winhttp.dll', bytes: new TextEncoder().encode('new proxy') },
        { op: 'write', path: 'BepInEx/config/mod.cfg', bytesBase64: Buffer.from('default').toString('base64'), ifMissing: true },
        { op: 'write', path: 'BepInEx/config/other.cfg', bytesBase64: Buffer.from('fresh').toString('base64'), ifMissing: true },
      ],
    }
    const r = await executePlan(plan, { allowedRoots: [t.game], sourceRoots: [t.src], undoDir: t.undo, label: 'Install Mod' })
    expect(r).toMatchObject({ written: 3, skipped: 1 })
    expect(read(join(t.game, 'BepInEx/plugins/Owner-Mod/Mod.dll'))).toBe('mod code')
    expect(read(join(t.game, 'winhttp.dll'))).toBe('new proxy')
    expect(read(join(t.game, 'BepInEx/config/mod.cfg'))).toBe('mine')
    expect(read(join(t.game, 'BepInEx/config/other.cfg'))).toBe('fresh')
    // no temp files left next to the real ones
    expect(readdirSync(t.game).filter(n => n.endsWith('.tmp'))).toEqual([])
    expect(listUndo(t.undo).map(u => u.label)).toEqual(['Install Mod'])

    await undoPlan(t.undo, r.undoId)
    expect(read(join(t.game, 'winhttp.dll'))).toBe('old proxy')
    expect(existsSync(join(t.game, 'BepInEx/plugins'))).toBe(false)
    expect(existsSync(join(t.game, 'BepInEx/config/other.cfg'))).toBe(false)
    expect(read(join(t.game, 'BepInEx/config/mod.cfg'))).toBe('mine')
    expect(listUndo(t.undo)).toEqual([])
  })

  it('renames and deletes with undo (disabling and removing a mod)', async () => {
    const t = setup()
    mkdirSync(join(t.game, 'BepInEx/plugins/Owner-Mod'), { recursive: true })
    writeFileSync(join(t.game, 'BepInEx/plugins/Owner-Mod/Mod.dll'), 'code')
    const off = await executePlan({ target: { kind: 'game', dir: t.game }, ops: [{ op: 'rename', from: 'BepInEx/plugins/Owner-Mod/Mod.dll', to: 'BepInEx/plugins/Owner-Mod/Mod.dll.old' }] },
      { allowedRoots: [t.game], undoDir: t.undo })
    expect(existsSync(join(t.game, 'BepInEx/plugins/Owner-Mod/Mod.dll.old'))).toBe(true)
    const del = await executePlan({ target: { kind: 'game', dir: t.game }, ops: [{ op: 'delete', path: 'BepInEx/plugins/Owner-Mod' }] },
      { allowedRoots: [t.game], undoDir: t.undo })
    expect(del.removed).toBe(1)
    expect(existsSync(join(t.game, 'BepInEx/plugins/Owner-Mod'))).toBe(false)
    await undoPlan(t.undo, del.undoId)
    await undoPlan(t.undo, off.undoId)
    expect(read(join(t.game, 'BepInEx/plugins/Owner-Mod/Mod.dll'))).toBe('code')
  })

  it('touches nothing when any path is outside the allowed folders', async () => {
    const t = setup()
    const outside = join(t.root, 'elsewhere.txt')
    const plan: ModInstallPlan = { target: { kind: 'game', dir: t.game }, ops: [
      { op: 'write', path: 'ok.txt', bytesBase64: '' },
      { op: 'write', path: '../elsewhere.txt', bytesBase64: '' },
    ] }
    expect(planProblems(plan, { allowedRoots: [t.game] })[0]).toMatch(/outside/)
    await expect(executePlan(plan, { allowedRoots: [t.game], undoDir: t.undo })).rejects.toThrow(/outside/)
    expect(existsSync(join(t.game, 'ok.txt'))).toBe(false)
    expect(existsSync(outside)).toBe(false)
    // copies may only read from the download folder or the allowed ones
    expect(planProblems({ target: { kind: 'game', dir: t.game }, ops: [{ op: 'copy', from: join(t.root, 'secret'), to: 'x' }] }, { allowedRoots: [t.game] })).toHaveLength(1)
    expect(planProblems({ target: { kind: 'game', dir: join(t.root, 'other') }, ops: [] }, { allowedRoots: [t.game] })).toHaveLength(1)
  })

  it('does not follow a link inside the folder that points outside it', async () => {
    const t = setup()
    const outside = join(t.root, 'outside')
    mkdirSync(outside)
    symlinkSync(outside, join(t.game, 'sneaky'), process.platform === 'win32' ? 'junction' : 'dir')
    const plan: ModInstallPlan = { target: { kind: 'game', dir: t.game }, ops: [{ op: 'write', path: 'sneaky/evil.dll', bytesBase64: '' }] }
    await expect(executePlan(plan, { allowedRoots: [t.game], undoDir: t.undo })).rejects.toThrow()
    expect(readdirSync(outside)).toEqual([])
  })

  it('puts back what was done when a step fails half way', async () => {
    const t = setup()
    writeFileSync(join(t.game, 'keep.dll'), 'original')
    const plan: ModInstallPlan = { target: { kind: 'game', dir: t.game }, ops: [
      { op: 'write', path: 'keep.dll', bytesBase64: Buffer.from('replaced').toString('base64') },
      { op: 'write', path: 'new/file.dll', bytesBase64: '' },
      { op: 'copy', from: join(t.src, 'missing.dll'), to: 'x.dll' },
    ] }
    await expect(executePlan(plan, { allowedRoots: [t.game], sourceRoots: [t.src], undoDir: t.undo })).rejects.toThrow()
    expect(read(join(t.game, 'keep.dll'))).toBe('original')
    expect(existsSync(join(t.game, 'new'))).toBe(false)
    expect(listUndo(t.undo)).toEqual([])
  })

  it('puts back a plan the app was closed in the middle of', async () => {
    const t = setup()
    writeFileSync(join(t.game, 'half.dll'), 'written by the broken run')
    const dir = join(t.undo, 'x-1')
    mkdirSync(dir, { recursive: true })
    writeFileSync(join(dir, 'info.json'), JSON.stringify({ id: 'x-1', createdAt: '', target: t.game, done: false }))
    appendFileSync(join(dir, 'journal.jsonl'), JSON.stringify({ kind: 'created-file', path: join(t.game, 'half.dll') }) + '\n')
    expect(await recoverInterrupted(t.undo)).toBe(1)
    expect(existsSync(join(t.game, 'half.dll'))).toBe(false)
  })

  it('knows which change is the newest even when several happen in the same millisecond', async () => {
    const t = setup()
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date(2026, 11, 6, 18, 0, 0, 0))
    try {
      const ids: string[] = []
      for (let i = 0; i < 6; i++) {
        const r = await executePlan({ target: { kind: 'game', dir: t.game }, ops: [{ op: 'write', path: `f${i}.txt`, bytesBase64: '' }] }, { allowedRoots: [t.game], undoDir: t.undo, label: `change ${i}` })
        ids.push(r.undoId!)
      }
      // the clock never moved: the order still follows the order they were made in
      expect(listUndo(t.undo).map(u => u.label)).toEqual(['change 5', 'change 4', 'change 3', 'change 2', 'change 1', 'change 0'])
      await undoLatestPlan(t.undo, ids[5])
      expect(existsSync(join(t.game, 'f5.txt'))).toBe(false)
      await expect(undoLatestPlan(t.undo, ids[3])).rejects.toThrow(/most recent/)
    } finally { vi.useRealTimers() }
  })

  it('keeps only the newest undo folders', async () => {
    const t = setup()
    for (let i = 0; i < 4; i++) {
      await executePlan({ target: { kind: 'game', dir: t.game }, ops: [{ op: 'write', path: `f${i}.txt`, bytesBase64: '' }] }, { allowedRoots: [t.game], undoDir: t.undo, keepUndo: 2 })
    }
    expect(listUndo(t.undo)).toHaveLength(2)
  })
})
