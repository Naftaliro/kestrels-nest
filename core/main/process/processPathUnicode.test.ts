// Review L4: a server under a folder with non-ASCII letters (C:\Users\José\...) must still be
// recognised by its program path, or a server kept running is never found again.
import { describe, it, expect } from 'vitest'
import { spawn } from 'child_process'
import { copyFileSync, linkSync, mkdtempSync, rmSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import { processPath } from './processPath'

describe.runIf(process.platform === 'win32')('the program behind a PID, under a non-ASCII folder', () => {
  it('reads the path in UTF-8', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'gh-José-Жук-東-'))
    const exe = join(dir, 'nodé.exe')
    let linked = true
    try { linkSync(process.execPath, exe) } catch { try { copyFileSync(process.execPath, exe) } catch { linked = false } }
    if (!linked) return // another volume: nothing to test here
    const child = spawn(exe, ['-e', 'setTimeout(() => {}, 20000)'], { stdio: 'ignore' })
    try {
      await new Promise(r => child.once('spawn', r))
      const p = await processPath(child.pid!)
      expect(p?.toLowerCase()).toBe(exe.toLowerCase())
    } finally {
      child.kill()
      await new Promise(r => child.once('exit', r))
      rmSync(dir, { recursive: true, force: true })
    }
  }, 30_000)
})
