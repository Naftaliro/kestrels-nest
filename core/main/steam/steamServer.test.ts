import { describe, it, expect, vi } from 'vitest'

vi.mock('electron', () => ({ app: { getPath: () => '' } }))
const { installSteamServer } = await import('./steamServer')
import type { SteamServerTemplate } from '../../../shared/steam/serverTemplate'

const T: SteamServerTemplate = {
  appId: 2394010, anonymous: true, label: 'the Palworld server', platforms: ['win32', 'linux'],
  requiredFiles: { win32: ['PalServer.exe'], linux: ['PalServer.sh'] }, downloadGb: { win32: 6, linux: 5 },
  ports: [], stop: { method: 'admin-api', stopTimeoutMs: 1000 }, readyPattern: /x/,
}
const dir = process.platform === 'win32' ? 'C:\\GHTest\\pal' : '/tmp/pal'
const os = process.platform === 'win32' ? 'win32' : 'linux'
// the template's size for the OS the test runs on (Linux's server download is smaller)
const gb = os === 'win32' ? 6 : 5
const exe = os === 'win32' ? `${dir}\\PalServer.exe` : `${dir}/PalServer.sh`

function deps(o: { installed?: boolean; free?: number | null; lines?: string[]; code?: number } = {}) {
  const files = new Set<string>(o.installed ? [exe] : [])
  const runs: string[][] = []
  return {
    runs,
    d: {
      steamcmd: async () => 'steamcmd.exe',
      run: () => async (args: string[], onLine: (l: string) => void) => {
        runs.push(args)
        for (const l of o.lines ?? [' Update state (0x61) downloading, progress: 42.17 (1 / 2)', "Success! App '2394010' fully installed."]) onLine(l)
        files.add(exe)
        return o.code ?? 0
      },
      exists: (p: string) => files.has(p),
      readText: () => undefined,
      freeBytes: () => (o.free === undefined ? 100 * 1024 ** 3 : o.free),
      mkdir: () => undefined,
    },
  }
}

describe('installing a server from its template', () => {
  it('installs with validate the first time and says what it does', async () => {
    const { d, runs } = deps()
    const lines: string[] = []
    const r = await installSteamServer(T, os, dir, d, { onLine: l => lines.push(l) })
    expect(r).toEqual({ success: true })
    expect(runs[0]).toContain('validate')
    expect(lines).toContain(`Downloading the Palworld server (about ${gb} GB the first time)...`)
    expect(lines).toContain('Palworld server: downloading 42%')
  })
  it('checks for updates without validate when installed, and needs no free space', async () => {
    const { d, runs } = deps({ installed: true, free: 0, lines: ["Success! App '2394010' already up to date."] })
    const lines: string[] = []
    expect((await installSteamServer(T, os, dir, d, { onLine: l => lines.push(l) })).success).toBe(true)
    expect(runs[0]).not.toContain('validate')
    expect(lines[1]).toMatch(/Checking the Palworld server for updates/)
  })
  it('stops before downloading when the drive is too full', async () => {
    const { d, runs } = deps({ free: 2 * 1024 ** 3 })
    const r = await installSteamServer(T, os, dir, d)
    expect(r.message).toMatch(new RegExp(`needs about ${gb} GB`))
    expect(runs).toEqual([])
  })
  it('passes a beta branch to app_update when asked, and none otherwise', async () => {
    const { d, runs } = deps()
    expect((await installSteamServer(T, os, dir, d, { branchArgs: ['-beta', 'v2.6'] })).success).toBe(true)
    const args = runs[0].join(' ')
    expect(args).toContain('+app_update 2394010 -beta v2.6')
    const plain = deps()
    await installSteamServer(T, os, dir, plain.d)
    expect(plain.runs[0]).not.toContain('-beta')
  })
  it('turns a failure into plain words', async () => {
    const { d } = deps({ lines: ["Error! App '2394010' state is 0x202 after update job."], code: 8 })
    expect((await installSteamServer(T, os, dir, d)).message).toMatch(/free space/)
  })
})
