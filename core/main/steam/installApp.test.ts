import { describe, it, expect, vi } from 'vitest'

vi.mock('electron', () => ({ app: { getPath: () => '' } }))
const { installAppWith } = await import('./steamcmd')

const dir = process.platform === 'win32' ? 'C:\\GHTest\\srv' : '/tmp/srv'

describe('installing a dedicated server with SteamCMD', () => {
  it('runs it again once when SteamCMD updated itself first (exit 7)', async () => {
    const calls: string[][] = []
    const lines: string[] = []
    const run = vi.fn(async (args: string[], onLine: (l: string) => void) => {
      calls.push(args)
      if (calls.length === 1) { onLine('[  0%] Checking for available updates...'); return 7 }
      onLine("Success! App '896660' fully installed.")
      return 0
    })
    expect(await installAppWith(run, 896660, dir, l => lines.push(l))).toEqual({ success: true, code: 0 })
    expect(calls).toHaveLength(2)
    expect(calls[0]).toEqual(['+force_install_dir', dir, '+login', 'anonymous', '+app_update', '896660', 'validate', '+quit'])
    expect(lines).toContain('The download tool updated itself; starting it again...')
  })

  it("doesn't loop: a second failure is reported with SteamCMD's own error", async () => {
    const run = vi.fn(async (_a: string[], onLine: (l: string) => void) => { onLine("ERROR! Failed to install app '896660' (No subscription)"); return 8 })
    const r = await installAppWith(run, 896660, dir, () => undefined)
    expect(r.success).toBe(false)
    expect(r.message).toMatch(/No subscription/)
    expect(run).toHaveBeenCalledTimes(1)
    const seven = vi.fn(async () => 7)
    expect((await installAppWith(seven, 896660, dir, () => undefined)).success).toBe(false)
    expect(seven).toHaveBeenCalledTimes(2)
  })

  it('counts "already up to date" as done', async () => {
    const run = async (_a: string[], onLine: (l: string) => void) => { onLine("Success! App '896660' already up to date."); return 0 }
    expect((await installAppWith(run, 896660, dir, () => undefined, { validate: false })).success).toBe(true)
  })
})
