// Review M6: a mod change cut off half way (app closed, crash, power loss) is put back at the
// next start, for every game, before mod changes and server starts; and the quit question
// knows a mod change is running.
import { describe, it, expect, vi, afterEach } from 'vitest'
import { promises as fsp, mkdtempSync, mkdirSync, writeFileSync, readFileSync, existsSync, readdirSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import { executePlan, recoverInterrupted } from './planExecutor'
import { modWorkRunning, setModRecovery, trackModWork, modWorkIdle } from './modWork'
import { busyChoice, busyQuestion } from '../quitPlan'

vi.mock('electron', () => ({ app: { getPath: () => tmpdir() }, BrowserWindow: { getAllWindows: () => [] }, ipcMain: { handle() {}, on() {} }, clipboard: {}, safeStorage: {} }))

afterEach(() => { vi.restoreAllMocks(); setModRecovery(Promise.resolve()) })

function tree() {
  const root = mkdtempSync(join(tmpdir(), 'gh-recover-'))
  const game = join(root, 'game')
  mkdirSync(join(game, 'BepInEx', 'plugins'), { recursive: true })
  writeFileSync(join(game, 'BepInEx', 'plugins', 'A.dll'), 'A v1')
  writeFileSync(join(game, 'BepInEx', 'plugins', 'B.dll'), 'B v1')
  return { root, game, undo: join(root, 'data', 'undo') }
}

const b64 = (s: string) => Buffer.from(s).toString('base64')

describe('a mod change cut off half way', () => {
  it('is put back at the next start: old files back, no temp files, no unfinished undo folder', async () => {
    const t = tree()
    // the second file's swap never finishes: the app "dies" there
    const real = fsp.rename.bind(fsp)
    let n = 0
    vi.spyOn(fsp, 'rename').mockImplementation(async (a, b) => {
      if (String(b).endsWith('B.dll') && ++n === 1) return new Promise<void>(() => {})
      return real(a, b)
    })
    void executePlan({ target: { kind: 'game', dir: t.game }, ops: [
      { op: 'write', path: 'BepInEx/plugins/A.dll', bytesBase64: b64('A v2') },
      { op: 'write', path: 'BepInEx/plugins/B.dll', bytesBase64: b64('B v2') },
    ] }, { allowedRoots: [t.game], undoDir: t.undo, label: 'Update mods' })
    for (let i = 0; i < 100 && n === 0; i++) await new Promise(r => setTimeout(r, 10))
    expect(modWorkRunning()).toEqual(['Update mods'])
    // half done: A is the new one, B was moved away, a temp file is next to it
    expect(readFileSync(join(t.game, 'BepInEx/plugins/A.dll'), 'utf-8')).toBe('A v2')
    expect(readdirSync(join(t.game, 'BepInEx/plugins')).some(f => f.endsWith('.tmp'))).toBe(true)
    vi.restoreAllMocks()

    // the next start of the app
    expect(await recoverInterrupted(t.undo)).toBe(1)
    expect(readFileSync(join(t.game, 'BepInEx/plugins/A.dll'), 'utf-8')).toBe('A v1')
    expect(readFileSync(join(t.game, 'BepInEx/plugins/B.dll'), 'utf-8')).toBe('B v1')
    expect(readdirSync(join(t.game, 'BepInEx/plugins')).sort()).toEqual(['A.dll', 'B.dll'])
    expect(readdirSync(t.undo)).toEqual([])
  })

  it('a finished change is left alone (it can still be undone)', async () => {
    const t = tree()
    await executePlan({ target: { kind: 'game', dir: t.game }, ops: [{ op: 'write', path: 'BepInEx/plugins/A.dll', bytesBase64: b64('A v2') }] }, { allowedRoots: [t.game], undoDir: t.undo })
    expect(await recoverInterrupted(t.undo)).toBe(0)
    expect(readFileSync(join(t.game, 'BepInEx/plugins/A.dll'), 'utf-8')).toBe('A v2')
    expect(readdirSync(t.undo)).toHaveLength(1)
  })

  it('mod changes wait for the startup recovery', async () => {
    const t = tree()
    let finish!: () => void
    setModRecovery(new Promise<void>(r => { finish = r }))
    const p = executePlan({ target: { kind: 'game', dir: t.game }, ops: [{ op: 'write', path: 'BepInEx/plugins/C.dll', bytesBase64: b64('C') }] }, { allowedRoots: [t.game], undoDir: t.undo })
    await new Promise(r => setTimeout(r, 30))
    expect(existsSync(join(t.game, 'BepInEx/plugins/C.dll'))).toBe(false)
    finish()
    await p
    expect(existsSync(join(t.game, 'BepInEx/plugins/C.dll'))).toBe(true)
  })

  it('the core recovers every game\'s undo folder at startup', async () => {
    const { recoverModPlans } = await import('../games')
    const seen: string[] = []
    expect(await recoverModPlans(['x/undo', 'y/undo'], async d => { seen.push(d); return 1 })).toBe(2)
    expect(seen).toEqual(['x/undo', 'y/undo'])
    // the real list: every registered game's <game data>/undo
    const all: string[] = []
    await recoverModPlans(undefined, async d => { all.push(d); return 0 })
    expect(all.length, all.join()).toBeGreaterThan(3)
    for (const d of all) expect(d).toMatch(/[\\/]games[\\/][a-z0-9-]+[\\/]undo$/)
  })
})

describe('the quit question knows about mod changes', () => {
  it('lists them and offers to finish first', async () => {
    let done!: () => void
    const job = trackModWork('Valheim: mods', () => new Promise<void>(r => { done = r }))
    expect(modWorkRunning()).toContain('Valheim: mods')
    const q = busyQuestion(['Valheim: mods'])
    expect(q.message).toBe('Mods are still being changed.')
    expect(q.detail).toContain('Valheim: mods')
    expect(busyChoice(0)).toBe('wait')
    expect(busyChoice(2)).toBe('cancel')
    const idle = Promise.resolve(true)
    done()
    await job
    expect(await idle).toBe(true)
    expect(modWorkRunning()).not.toContain('Valheim: mods')
  })
})
