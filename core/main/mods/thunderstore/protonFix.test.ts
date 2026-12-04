import { describe, it, expect } from 'vitest'
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, existsSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import { applyProtonFix, undoProtonFix, protonFixStatus, type ProtonFixTarget } from './protonFix'

const REG = 'WINE REGISTRY Version 2\n;; All keys relative to \\\\User\\\\S-1\n\n#arch=win64\n\n[Software\\\\Wine\\\\DllOverrides] 1733250000\n"d3d11"="native"\n'

function fakePrefix(opts: { reg?: string | null; running?: boolean } = {}) {
  const base = mkdtempSync(join(tmpdir(), 'gh-pfx-'))
  // a fake Linux library: steamapps/compatdata/1966720/pfx
  const prefix = join(base, 'steamapps', 'compatdata', '1966720', 'pfx')
  mkdirSync(prefix, { recursive: true })
  if (opts.reg !== null) writeFileSync(join(prefix, 'user.reg'), opts.reg ?? REG)
  const state = { running: !!opts.running }
  const t: ProtonFixTarget = { prefix, dataDir: join(base, 'data'), gameName: 'Lethal Company', running: async () => state.running }
  return { t, reg: join(prefix, 'user.reg'), state }
}

describe('applying the Proton fix to a prefix', () => {
  it('adds the override, keeps a backup, and undo puts the file back as it was', async () => {
    const { t, reg } = fakePrefix()
    expect(protonFixStatus(t)).toBe('off')
    expect(await applyProtonFix(t)).toMatchObject({ success: true })
    expect(readFileSync(reg, 'utf-8')).toContain('"winhttp"="native,builtin"')
    expect(readFileSync(`${reg}.kestrels-nest-backup`, 'utf-8')).toBe(REG)
    expect(protonFixStatus(t)).toBe('on')
    expect(await undoProtonFix(t)).toMatchObject({ success: true, message: 'Undone.' })
    expect(readFileSync(reg, 'utf-8')).toBe(REG)
    expect(protonFixStatus(t)).toBe('off')
  })

  it('refuses while the game runs, and when the prefix was never made', async () => {
    const running = fakePrefix({ running: true })
    expect(await applyProtonFix(running.t)).toMatchObject({ success: false, message: expect.stringMatching(/Close Lethal Company/) })
    expect(readFileSync(running.reg, 'utf-8')).toBe(REG)
    const none = fakePrefix({ reg: null })
    expect(protonFixStatus(none.t)).toBe('no-prefix')
    expect(await applyProtonFix(none.t)).toMatchObject({ success: false, message: expect.stringMatching(/Start it once from Steam/) })
    expect(await applyProtonFix({ ...none.t, prefix: null })).toMatchObject({ success: false })
  })

  it("leaves a user's own override alone, on apply and on undo", async () => {
    const own = fakePrefix({ reg: REG.replace('"d3d11"="native"', '"winhttp"="n,b"') })
    expect(protonFixStatus(own.t)).toBe('on-by-user')
    expect(await applyProtonFix(own.t)).toMatchObject({ success: true, message: expect.stringMatching(/already/) })
    expect(existsSync(`${own.reg}.kestrels-nest-backup`)).toBe(false)
    expect(await undoProtonFix(own.t)).toMatchObject({ success: true, message: 'Nothing of ours to undo.' })
    expect(readFileSync(own.reg, 'utf-8')).toContain('"winhttp"="n,b"')

    const changed = fakePrefix({ reg: REG.replace('"d3d11"="native"', '"winhttp"="builtin"') })
    await applyProtonFix(changed.t)
    // the user switches it to something else afterwards: undo doesn't fight them
    writeFileSync(changed.reg, readFileSync(changed.reg, 'utf-8').replace('"winhttp"="native,builtin"', '"winhttp"="native"'))
    expect(await undoProtonFix(changed.t)).toMatchObject({ message: expect.stringMatching(/left as it is/) })
    expect(readFileSync(changed.reg, 'utf-8')).toContain('"winhttp"="native"')
  })

  it('undo restores a value that was there before', async () => {
    const { t, reg } = fakePrefix({ reg: REG.replace('"d3d11"="native"', '"winhttp"="builtin"') })
    await applyProtonFix(t)
    await undoProtonFix(t)
    expect(readFileSync(reg, 'utf-8')).toContain('"winhttp"="builtin"')
    expect(readFileSync(reg, 'utf-8')).not.toContain('native,builtin')
  })
})
