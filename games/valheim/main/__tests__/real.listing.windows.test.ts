// One real start of a "Just friends" Valheim server, run by hand on Windows with an installed
// Valheim server (no download here):
//
//   set KN_REAL_LISTING=C:\KNTest\listing && set KN_VALHEIM_SERVER=C:\GHTest\valheim-app\server
//   npx vitest run games/valheim/main/__tests__/real.listing.windows.test.ts
//
// The server is made through the same IPC the window uses, without saying who can find it, so
// it gets the app's default. The test reads the command line the running process really has
// (Windows' own process list), waits for the crossplay join code friends use, and stops it with
// Ctrl+C. Only the process this test started is stopped. Skipped unless both are set.

import { describe, it, expect, vi } from 'vitest'
import { existsSync, mkdirSync, appendFileSync } from 'fs'
import { join, dirname } from 'path'
import { execFileSync } from 'child_process'
import type { CoreContext, ServerEvent, ServerState } from '../../../../shared/games/types'

vi.mock('electron', () => ({ app: { getPath: () => process.env.KN_REAL_LISTING, getVersion: () => '0.1.0' }, shell: { openPath: async () => '' }, dialog: {}, BrowserWindow: { getFocusedWindow: () => null, getAllWindows: () => [] } }))

const ROOT = process.env.KN_REAL_LISTING || ''
const SERVER = process.env.KN_VALHEIM_SERVER || ''
const run = !!ROOT && !!SERVER && process.platform === 'win32'
const log = (m: string) => { console.log(`[real] ${new Date().toISOString().slice(11, 19)} ${m}`); if (ROOT) appendFileSync(join(ROOT, 'real-listing.log'), `${new Date().toISOString()} ${m}\n`) }

describe.skipIf(!run)('Valheim "Just friends" on a real Windows machine', () => {
  it('starts with -public 0 by default, still gives a join code, stops cleanly', async () => {
    const { platform } = await import('../../../../core/main/platform/index')
    const { processPath } = await import('../../../../core/main/process/processPath')
    const { supervisedController } = await import('../../../../core/main/process/supervisedController')
    const { valheimMain } = await import('../index')
    const { getServer } = await import('../store')
    const { valheimServer } = await import('../server')
    const { setRunningCheck } = await import('../saves')
    const { defaultInstallDir } = await import('../paths')

    mkdirSync(ROOT, { recursive: true })
    const ctx: CoreContext = { os: 'win32', dataDir: join(ROOT, 'data'), steamcmdDir: join(ROOT, 'kn', 'steamcmd'), log: { info: log, warn: log, error: (m) => log(`ERROR ${m}`) } }
    // the installed server where the app would put it (a junction, nothing copied)
    const dir = defaultInstallDir(ctx)
    if (!existsSync(dir)) {
      mkdirSync(dirname(dir), { recursive: true })
      execFileSync('cmd.exe', ['/c', 'mklink', '/J', dir, SERVER])
    }
    expect(existsSync(join(dir, 'valheim_server.exe'))).toBe(true)

    // 1. "New server" as the window sends it, with no answer to "Who can find this server?"
    const h = new Map<string, (e: unknown, ...a: unknown[]) => unknown>()
    valheimMain.registerIpc!({ handle: (c, fn) => { h.set(c, fn) }, on() {}, send() {} }, ctx, { server: () => null })
    const made = await h.get('servers:create')!(null, { name: 'KN Listing Test', world: 'KNListing', password: 'kn-list-pw1' }) as { success: boolean; message?: string; server: { id: string; public: boolean; port: number } }
    log(`created: ${JSON.stringify({ success: made.success, message: made.message, public: made.server?.public, port: made.server?.port })}`)
    expect(made.success).toBe(true)
    expect(made.server.public).toBe(false)
    const s = getServer(ctx, made.server.id)

    // 2. run it with the core's supervisor
    const running = new Set<string>()
    setRunningCheck(id => running.has(id))
    const provider = valheimServer(id => running.has(id))
    const inner = provider.onState!
    provider.onState = (p, st, c, d) => { if (st === 'stopped' || st === 'crashed') running.delete(p.id); else running.add(p.id); inner(p, st, c, d) }
    const events: Array<{ e: ServerEvent; at: number }> = []
    const states: ServerState[] = []
    const controller = supervisedController(provider, () => ctx, {
      killTree: pid => platform.killTree(pid),
      onEvent: (_id, e) => { events.push({ e, at: Date.now() }); log(`event ${JSON.stringify(e)}`) },
      onState: (_id, st, d) => { states.push(st); log(`state ${st}${d ? ` (${d})` : ''}`) },
      runDir: join(ctx.dataDir, 'run'),
      processPath: pid => processPath(pid),
    })
    const waitFor = async (what: string, ok: () => boolean, ms: number) => {
      const end = Date.now() + ms
      while (!ok()) { if (Date.now() > end) throw new Error(`timed out waiting for ${what}`); await new Promise(r => setTimeout(r, 1000)) }
    }
    const started = Date.now()
    expect(await controller.start(s.id)).toEqual({ success: true })
    try {
      const pid = controller.supervisor.handle(s.id)?.pid
      log(`started pid ${pid}`)
      await waitFor('ready', () => events.some(x => x.e.kind === 'ready'), 5 * 60_000)

      // 3. the command line the process really has, from Windows (password hidden in the log)
      const cmd = execFileSync('powershell.exe', ['-NoProfile', '-Command', `(Get-CimInstance Win32_Process -Filter "ProcessId=${pid}").CommandLine`], { encoding: 'utf-8' }).trim()
      log(`command line: ${cmd.replace(/(-password\s+)("[^"]*"|\S+)/i, '$1***')}`)
      expect(cmd).toMatch(/\s-public\s+"?0"?(\s|$)/)
      expect(cmd).not.toMatch(/\s-public\s+"?1"?(\s|$)/)

      // 4. friends still get in: the join code comes as usual
      await waitFor('join code', () => events.some(x => x.e.kind === 'joinable' && 'joinCode' in x.e && !!x.e.joinCode), 4 * 60_000)
      const code = events.find(x => x.e.kind === 'joinable' && 'joinCode' in x.e && !!x.e.joinCode)!
      log(`join code after ${Math.round((code.at - started) / 1000)} s`)
    } finally {
      const stopAt = Date.now()
      await controller.stop(s.id)
      log(`stopped after ${Math.round((Date.now() - stopAt) / 1000)} s; states ${states.join(' > ')}`)
    }
    expect(states).toContain('stopped')
    expect(states).not.toContain('crashed')
  }, 12 * 60_000)
})
