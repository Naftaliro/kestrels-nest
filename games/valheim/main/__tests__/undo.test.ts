// Review L2: "Undo last change" only undoes the newest change, and puts the set's own list
// (kestrels-nest-mods.json) back with the files.
import { describe, it, expect } from 'vitest'
import { existsSync, mkdirSync } from 'fs'
import { join } from 'path'
import { tempCtx, fakeModDeps } from './fixtures'
import { installMods, readSet, setEnabled } from '../mods'
import { listUndo, undoLatestPlan } from '../../../../core/main/mods/planExecutor'

function setup() {
  const ctx = tempCtx()
  const game = join(ctx.dataDir, '..', 'game')
  mkdirSync(game, { recursive: true })
  return { ctx, game, ...fakeModDeps(ctx, game) }
}

describe('undoing a mod change', () => {
  it('refuses an older change, and the newest one puts files and the mod list back', async () => {
    const { d } = setup()
    const ref = { kind: 'client' as const, id: 'p-cccccc' }
    await installMods(d, ref, ['Smoothbrain-Minimap'], 'latest')
    const dir = d.dirOf(ref)
    const dll = join(dir, 'BepInEx', 'plugins', 'Smoothbrain-Minimap', 'Minimap.dll')
    const [installed] = listUndo(d.undoDir).slice(-1)
    await setEnabled(d, ref, 'Smoothbrain-Minimap', false)
    expect(readSet(dir).mods.find(m => m.fullName === 'Smoothbrain-Minimap')!.enabled).toBe(false)
    const [newest] = listUndo(d.undoDir)
    // an older change would delete files the newer one relies on
    await expect(undoLatestPlan(d.undoDir, installed.id)).rejects.toThrow(/most recent/)
    expect(existsSync(`${dll}.old`)).toBe(true)
    await undoLatestPlan(d.undoDir, newest.id)
    expect(existsSync(dll)).toBe(true)
    // the list says on again, as the files are
    expect(readSet(dir).mods.find(m => m.fullName === 'Smoothbrain-Minimap')!.enabled).toBe(true)
  })
})
