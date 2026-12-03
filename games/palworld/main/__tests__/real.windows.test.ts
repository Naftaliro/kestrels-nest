// The real thing on Windows, run by hand (it runs SteamCMD's update check on an installed
// Palworld server and runs the server for a few minutes):
//
//   set GH_REAL_PALWORLD=C:\GHTest\palworld-app && npx vitest run games/palworld/main/__tests__/real.windows.test.ts
//
// Expects under that folder: server\ (an installed Palworld dedicated server), steamcmd\, and
// worldoption-test.sav (a WorldOption.sav to test the "Use my settings" fix with). Everything
// it writes goes under that folder. The server is never a community (public list) server and
// uses ports 18211/udp and 18212/tcp (the admin API, reached on 127.0.0.1 only). Only the
// process this test started is stopped. Skipped unless GH_REAL_PALWORLD is set.

import { describe, it, expect, vi } from 'vitest'
import { existsSync, mkdirSync, readFileSync, writeFileSync, appendFileSync, copyFileSync, readdirSync } from 'fs'
import { join } from 'path'
import { createHash } from 'crypto'
import type { CoreContext, ServerEvent, ServerState } from '../../../../shared/games/types'

vi.mock('electron', () => ({ app: { getPath: () => process.env.GH_REAL_PALWORLD, getVersion: () => '0.1.0' }, shell: { openPath: async () => '' } }))

const ROOT = process.env.GH_REAL_PALWORLD || ''
const run = !!ROOT && process.platform === 'win32'
const log = (m: string) => { console.log(`[real] ${new Date().toISOString().slice(11, 19)} ${m}`); if (ROOT) appendFileSync(join(ROOT, 'real-test.log'), `${new Date().toISOString()} ${m}\n`) }
const sha = (p: string) => createHash('sha256').update(readFileSync(p)).digest('hex')
const secs = (t: number) => `${Math.round((Date.now() - t) / 100) / 10} s`

describe.skipIf(!run)('Palworld on a real Windows machine', () => {
  it('update check, start and ready, REST, settings while stopped, WorldOption fix and undo, graceful stop with a save, snapshot and restore', async () => {
    const { installSteamServer, realSteamServerDeps } = await import('../../../../core/main/steam/steamServer')
    const { platform } = await import('../../../../core/main/platform/index')
    const { processPath } = await import('../../../../core/main/process/processPath')
    const { supervisedController } = await import('../../../../core/main/process/supervisedController')
    const { createSecretStore, secretsFile } = await import('../../../../core/main/security/secrets')
    const { writeConfigValues, readConfig } = await import('../../../../core/main/configs')
    const { palworldGame } = await import('../../module')
    const { PALWORLD_SERVER_TEMPLATE } = await import('../../shared/serverTemplate')
    const { PROBLEM } = await import('../../shared/preStart')
    const { createServer, getServer } = await import('../store')
    const { palworldServer, apiFor, liveInfo } = await import('../server')
    const { setServerHooks, snapshotList, takeSnapshot, restore, activeWorld } = await import('../saves')
    const { palworldConfigs } = await import('../configs')
    const { ensureSettings, readSettingsValues } = await import('../settingsFile')
    const { logFileOf } = await import('../paths')

    const dataDir = join(ROOT, 'data')
    mkdirSync(dataDir, { recursive: true })
    const ctx: CoreContext = {
      os: 'win32', dataDir, steamcmdDir: join(ROOT, 'steamcmd'),
      log: { info: log, warn: log, error: (m) => log(`ERROR ${m}`) },
      // the app keeps it with safeStorage; here a plain file under the test folder
      secrets: createSecretStore(secretsFile(dataDir), null),
    }
    const serverDir = join(ROOT, 'server')

    // 1. install / update check through the core's SteamCMD template (already installed: a quick check)
    let t = Date.now()
    const inst = await installSteamServer(PALWORLD_SERVER_TEMPLATE, 'win32', serverDir, realSteamServerDeps(ctx.steamcmdDir), { onLine: l => { if (/downloading|verifying|Success|ERROR|up to date/i.test(l)) log(`install: ${l}`) } })
    log(`1. install/update: ${JSON.stringify(inst)} after ${secs(t)}`)
    expect(inst.success).toBe(true)

    // 2. a server like the window makes it, run by the core's supervisor
    const running = new Set<string>()
    const provider = palworldServer(id => running.has(id), () => ctx)
    const inner = provider.onState!
    provider.onState = (p, s, c, d) => { if (s === 'stopped' || s === 'crashed') running.delete(p.id); else running.add(p.id); inner(p, s, c, d) }
    const events: Array<{ e: ServerEvent; at: number }> = []
    const states: Array<{ s: ServerState; at: number }> = []
    const controller = supervisedController(provider, () => ctx, {
      killTree: pid => platform.killTree(pid),
      onEvent: (_id, e) => { events.push({ e, at: Date.now() }); log(`event ${JSON.stringify(e)}`) },
      onState: (_id, s, d) => { states.push({ s, at: Date.now() }); log(`state ${s}${d ? ` (${d})` : ''}`) },
      runDir: join(dataDir, 'run'),
      preStartDir: join(dataDir, 'prestart'),
      processPath: pid => processPath(pid),
    })
    setServerHooks(id => running.has(id), async (id) => { try { await apiFor(ctx, getServer(ctx, id)).save(); return true } catch { return false } })
    const s = createServer(ctx, { name: 'GH Palworld Test', installDir: serverDir, port: 18211, restPort: 18212, consoleFriends: false })
    ensureSettings(ctx, s, { ServerPassword: 'gh-join-pw' })
    expect(s.players).toBe(8)
    const waitFor = async (what: string, ok: () => boolean, ms: number) => {
      const end = Date.now() + ms
      while (!ok()) { if (Date.now() > end) throw new Error(`timed out waiting for ${what}`); await new Promise(r => setTimeout(r, 500)) }
    }
    const configDeps = { game: palworldGame, provider: palworldConfigs, ctx, allowedFolders: () => [], serverState: (id: string) => controller.state(id) }

    t = Date.now()
    const r1 = await controller.start(s.id)
    expect(r1.success).toBe(true)
    await waitFor('running', () => states.some(x => x.s === 'running'), 3 * 60_000)
    log(`2. running (ready line) after ${secs(t)}; log ready=${liveInfo(s.id)?.ready}`)
    expect(liveInfo(s.id)?.ready).toBe(true)
    // the command line: the real binary, not public, our ports
    const cmd = readFileSync(logFileOf(ctx, s.id), 'utf-8')
    log(`2. log head: ${cmd.split(/\r?\n/).slice(0, 3).join(' | ')}`)

    // 3. the admin API on 127.0.0.1 with the app's own password
    const api = apiFor(ctx, getServer(ctx, s.id))
    const info = await api.info()
    log(`3. REST info: ${JSON.stringify(info)}`)
    expect(info.servername).toBe('GH Palworld Test')
    const players = await api.players()
    log(`3. REST players: ${JSON.stringify(players)}; controller players: ${JSON.stringify(await controller.players!(s.id))}`)
    expect(players).toEqual([])
    const metrics = await api.metrics()
    log(`3. REST metrics: ${JSON.stringify(metrics)}`)
    expect(metrics.maxplayernum).toBe(8)
    await api.announce('GameHub test: hello')

    // 4a. settings can't be saved while it runs (the server would write over them)
    const locked = await writeConfigValues(configDeps, 'settings', s.id, { ServerName: 'GH Renamed', ExpRate: 2.5 })
    log(`4a. save while running: ${JSON.stringify(locked)}`)
    expect(locked.success).toBe(false)
    expect(locked.message).toMatch(/Stop the server/)

    // 6a. graceful stop: save confirmed through the API, no kill
    t = Date.now()
    const st1 = await controller.stop(s.id)
    log(`6a. stop: ${JSON.stringify(st1)} after ${secs(t)}`)
    expect(st1).toMatchObject({ success: true, saved: true, killed: false })
    expect(states.some(x => x.s === 'crashed')).toBe(false)
    const world = activeWorld(ctx, getServer(ctx, s.id))
    log(`6a. world: ${world?.id} saved=${world?.saved} backups=${world?.backups.length}`)
    expect(world?.saved).toBe(true)

    // 4b. stopped: the save goes through, the app copy follows, the server keeps it after a start
    const doc = await readConfig(configDeps, 'settings', s.id)
    expect(doc.lockedReason).toBeFalsy()
    const saved = await writeConfigValues(configDeps, 'settings', s.id, { ServerName: 'GH Renamed', ExpRate: 2.5 })
    log(`4b. save while stopped: ${JSON.stringify(saved)}`)
    expect(saved.success).toBe(true)
    expect(getServer(ctx, s.id).name).toBe('GH Renamed')

    // 5. WorldOption.sav: found, set aside ("Use my settings"), put back (undo), set aside again
    const wdir = world!.path
    copyFileSync(join(ROOT, 'worldoption-test.sav'), join(wdir, 'WorldOption.sav'))
    const probs = await controller.preStartChecks!(s.id)
    log(`5. checks: ${JSON.stringify(probs.map(p => [p.id, p.level, p.fix?.label]))}`)
    expect(probs.map(p => p.id)).toContain(PROBLEM.worldOption)
    const refused = await controller.start(s.id)
    log(`5. start with WorldOption: ${JSON.stringify({ success: refused.success, message: refused.message, problems: refused.problems?.map(p => p.id) })}`)
    expect(refused.success).toBe(false)
    const optSha = sha(join(wdir, 'WorldOption.sav'))
    const fx = await controller.fixPreStart!(s.id, PROBLEM.worldOption)
    log(`5. fix: ${JSON.stringify(fx)}; files: ${readdirSync(wdir).join(', ')}`)
    expect(fx.success).toBe(true)
    expect(existsSync(join(wdir, 'WorldOption.sav'))).toBe(false)
    expect(await controller.preStartChecks!(s.id)).toEqual([])
    const un = await controller.undoPreStartFix!(s.id, fx.undo!.id)
    log(`5. undo: ${JSON.stringify(un)}`)
    expect(un.success).toBe(true)
    expect(sha(join(wdir, 'WorldOption.sav'))).toBe(optSha)
    expect((await controller.fixPreStart!(s.id, PROBLEM.worldOption)).success).toBe(true)

    // 4c + 2 again: restart; the server kept the new settings
    t = Date.now()
    states.length = 0
    expect((await controller.start(s.id)).success).toBe(true)
    await waitFor('running again', () => states.some(x => x.s === 'running'), 3 * 60_000)
    log(`4c. running again after ${secs(t)}`)
    const info2 = await apiFor(ctx, getServer(ctx, s.id)).info()
    const settings2 = await apiFor(ctx, getServer(ctx, s.id)).settings()
    log(`4c. REST info: ${JSON.stringify(info2)}; ExpRate ${settings2.ExpRate}`)
    expect(info2.servername).toBe('GH Renamed')
    expect(Number(settings2.ExpRate)).toBe(2.5)

    // 6b. graceful stop again
    t = Date.now()
    const st2 = await controller.stop(s.id)
    log(`6b. stop: ${JSON.stringify(st2)} after ${secs(t)}`)
    expect(st2).toMatchObject({ success: true, saved: true, killed: false })
    expect(readSettingsValues(ctx, getServer(ctx, s.id)).ServerName).toBe('GH Renamed')

    // 7. snapshots: the one made at stop, a manual one, break the world, go back
    await waitFor('stop snapshot', () => snapshotList(ctx, s.id).some(m => m.reason === 'stop'), 60_000)
    const snap = await takeSnapshot(ctx, s.id, 'manual', { manual: true })
    expect(snap).not.toBeNull()
    log(`7. snapshots: ${snapshotList(ctx, s.id).map(m => `${m.reason}:${m.files} files`).join(', ')}`)
    const level = join(wdir, 'Level.sav')
    const before = sha(level)
    writeFileSync(level, 'broken')
    const rr = await restore(ctx, s.id, snap!.id)
    log(`7. restore: ${JSON.stringify(rr)}`)
    expect(rr.success).toBe(true)
    expect(sha(level)).toBe(before)
    expect(existsSync(join(wdir, 'backup'))).toBe(true)
    expect(snapshotList(ctx, s.id).some(m => m.undo)).toBe(true)

    // and the world still loads after the restore
    states.length = 0
    expect((await controller.start(s.id)).success).toBe(true)
    await waitFor('running after restore', () => states.some(x => x.s === 'running'), 3 * 60_000)
    const st3 = await controller.stop(s.id)
    log(`7. start + stop after restore: ${JSON.stringify(st3)}`)
    expect(st3.saved).toBe(true)
  }, 20 * 60_000)
})
