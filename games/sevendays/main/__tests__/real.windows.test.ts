// The real thing on Windows, run by hand (it runs SteamCMD's update check on an installed
// 7 Days to Die server and runs the server for a few minutes):
//
//   set KN_REAL_7DTD=C:\KNTest\7dtd && npx vitest run games/sevendays/main/__tests__/real.windows.test.ts
//
// Expects under that folder: server\ (an installed 7 Days to Die dedicated server) and
// steamcmd\. Everything it writes goes under <folder>\real. The server is not in the public
// server list (ServerVisibility 0), uses ports 26900-26903 and the admin console on
// 127.0.0.1:8081; the web dashboard stays off. Only the process this test started is stopped.
// Skipped unless KN_REAL_7DTD is set.

import { describe, it, expect, vi } from 'vitest'
import { execFileSync } from 'child_process'
import { existsSync, mkdirSync, readFileSync, writeFileSync, appendFileSync, rmSync } from 'fs'
import { join } from 'path'
import { createHash } from 'crypto'
import type { CoreContext, ServerEvent, ServerState } from '../../../../shared/games/types'

vi.mock('electron', () => ({ app: { getPath: () => process.env.KN_REAL_7DTD, getVersion: () => '0.1.0' }, shell: { openPath: async () => '' }, dialog: {}, BrowserWindow: { getFocusedWindow: () => null, getAllWindows: () => [] } }))

const ROOT = process.env.KN_REAL_7DTD || ''
const run = !!ROOT && process.platform === 'win32'
const OUT = join(ROOT, 'real')
const log = (m: string) => { console.log(`[real] ${new Date().toISOString().slice(11, 19)} ${m}`); if (ROOT) { mkdirSync(OUT, { recursive: true }); appendFileSync(join(OUT, 'real-test.log'), `${new Date().toISOString()} ${m}\n`) } }
const sha = (p: string) => createHash('sha256').update(readFileSync(p)).digest('hex')
const secs = (t: number) => `${Math.round((Date.now() - t) / 100) / 10} s`

// who listens on a TCP port, from netstat (read-only)
function listeners(port: number): Array<{ addr: string; pid: number }> {
  const out = execFileSync('netstat', ['-ano', '-p', 'TCP'], { encoding: 'utf-8' }) + execFileSync('netstat', ['-ano', '-p', 'TCPv6'], { encoding: 'utf-8' })
  return out.split(/\r?\n/).map(l => l.trim().split(/\s+/)).filter(p => p[3] === 'LISTENING' && p[1]?.endsWith(`:${port}`)).map(p => ({ addr: p[1], pid: Number(p[4]) }))
}

describe.skipIf(!run)('7 Days to Die on a real Windows machine', () => {
  it('update check, a modlet, start and ready, the admin console on this PC only, game rules, graceful stop with a save, snapshot and restore, start again', async () => {
    const { installSteamServer, realSteamServerDeps } = await import('../../../../core/main/steam/steamServer')
    const { platform } = await import('../../../../core/main/platform/index')
    const { processPath } = await import('../../../../core/main/process/processPath')
    const { supervisedController } = await import('../../../../core/main/process/supervisedController')
    const { createSecretStore, secretsFile } = await import('../../../../core/main/security/secrets')
    const { SEVENDAYS_SERVER_TEMPLATE } = await import('../../shared/serverTemplate')
    const { DIFFICULTY_PRESETS, parseSandboxOptions, presetForCode } = await import('../../shared/sandbox')
    const { createServer, getServer } = await import('../store')
    const { sevenDaysServer, liveInfo, telnetFor } = await import('../server')
    const { setServerHooks, snapshotList, takeSnapshot, restore, activeSave } = await import('../saves')
    const { ensureConfig, readConfigValues } = await import('../serverConfig')
    const { installMods, serverMods } = await import('../mods')
    const { listPlayers, run: tn, saveWorld } = await import('../telnet')
    const { logFileOf } = await import('../paths')

    rmSync(OUT, { recursive: true, force: true })
    const dataDir = join(OUT, 'app-data')
    mkdirSync(dataDir, { recursive: true })
    const ctx: CoreContext = {
      os: 'win32', dataDir, steamcmdDir: join(ROOT, 'steamcmd'),
      log: { info: log, warn: log, error: (m) => log(`ERROR ${m}`) },
      secrets: createSecretStore(secretsFile(dataDir), null),
    }
    const serverDir = join(ROOT, 'server')

    // 1. install / update check through the core's SteamCMD template (already installed: a quick check)
    let t = Date.now()
    const inst = await installSteamServer(SEVENDAYS_SERVER_TEMPLATE, 'win32', serverDir, realSteamServerDeps(ctx.steamcmdDir), { validate: false, onLine: l => { if (/downloading|verifying|Success|ERROR|up to date/i.test(l)) log(`install: ${l}`) } })
    log(`1. install/update: ${JSON.stringify(inst)} after ${secs(t)}`)
    expect(inst.success).toBe(true)

    // 2. a server like the window makes it: its own data folder, Warrior, not listed
    const s = createServer(ctx, { name: 'KN 7DTD Test', installDir: serverDir, dataDir: join(OUT, 'server-data'), port: 26900, telnetPort: 8081, webPort: 8080, shutdownWaitS: 2 } as never)
    const warrior = DIFFICULTY_PRESETS.find(p => p.id === 'warrior')!
    ensureConfig(ctx, s, { ServerName: 'KN 7DTD Test', GameWorld: 'Navezgane', GameName: 'KNReal', SandboxCode: warrior.code, ServerVisibility: '0', ServerMaxPlayerCount: '4', ServerPassword: 'kn-join-pw' })
    const v = readConfigValues(s)
    log(`2. config: ${JSON.stringify({ port: v.ServerPort, telnet: v.TelnetPort, telnetPw: v.TelnetPassword ? 'set' : 'empty', web: v.WebDashboardEnabled, data: v.UserDataFolder, vis: v.ServerVisibility, code: v.SandboxCode })}`)
    expect(v).toMatchObject({ ServerPort: '26900', TelnetPort: '8081', TelnetPassword: '', WebDashboardEnabled: 'false', UserDataFolder: s.dataDir, TerminalWindowEnabled: 'false' })

    // a modlet the server sends to players (XML only): stack size of wood
    const modSrc = join(OUT, 'download', 'KN_WoodStacks')
    mkdirSync(join(modSrc, 'Config'), { recursive: true })
    writeFileSync(join(modSrc, 'ModInfo.xml'), '<?xml version="1.0" encoding="UTF-8" ?>\n<xml>\n  <Name value="KN_WoodStacks" />\n  <DisplayName value="KN wood stacks" />\n  <Version value="1.0.0" />\n  <Author value="Kestrel\'s Nest test" />\n</xml>\n')
    writeFileSync(join(modSrc, 'Config', 'items.xml'), '<configs>\n  <set xpath="/items/item[@name=\'resourceWood\']/property[@name=\'Stacknumber\']/@value">6000</set>\n</configs>\n')
    const mi = await installMods(s.dataDir, { folder: modSrc }, join(dataDir, 'undo'), 'real test')
    log(`2. modlet: ${JSON.stringify(mi.installed.map(m => [m.folder, m.verdict.side, m.verdict.playersNeedIt]))}`)
    expect(serverMods(s).map(m => m.folder)).toEqual(['KN_WoodStacks'])

    // the core's supervisor, as the app runs it
    const running = new Set<string>()
    const provider = sevenDaysServer(id => running.has(id))
    const inner = provider.onState!
    provider.onState = (p, st, c, d) => { if (st === 'stopped' || st === 'crashed') running.delete(p.id); else running.add(p.id); inner(p, st, c, d) }
    const events: Array<{ e: ServerEvent; at: number }> = []
    const states: Array<{ s: ServerState; at: number }> = []
    const controller = supervisedController(provider, () => ctx, {
      killTree: pid => platform.killTree(pid),
      onEvent: (_id, e) => { events.push({ e, at: Date.now() }); if (e.kind !== 'problem') log(`event ${JSON.stringify(e)}`) },
      onState: (_id, st, d) => { states.push({ s: st, at: Date.now() }); log(`state ${st}${d ? ` (${d})` : ''}`) },
      runDir: join(dataDir, 'run'),
      preStartDir: join(dataDir, 'prestart'),
      processPath: pid => processPath(pid),
    })
    setServerHooks(id => running.has(id), async (id) => { try { return await saveWorld(telnetFor(ctx, getServer(ctx, id))) } catch { return false } })
    const waitFor = async (what: string, ok: () => boolean, ms: number) => {
      const end = Date.now() + ms
      while (!ok()) { if (Date.now() > end) throw new Error(`timed out waiting for ${what}`); await new Promise(r => setTimeout(r, 500)) }
    }

    expect(await controller.preStartChecks!(s.id)).toEqual([])
    t = Date.now()
    const r1 = await controller.start(s.id)
    log(`3. start: ${JSON.stringify(r1)}`)
    expect(r1.success).toBe(true)
    await waitFor('running', () => states.some(x => x.s === 'running'), 5 * 60_000)
    log(`3. running (StartGame done) after ${secs(t)}; live ${JSON.stringify(liveInfo(s.id))}`)
    const li = liveInfo(s.id)!
    expect(li.ready).toBe(true)
    expect(li.version).toMatch(/^V \d/)
    expect(li.mods.map(m => m.name)).toContain('KN_WoodStacks')
    await waitFor('on Steam (joinable)', () => !!liveInfo(s.id)?.joinable, 60_000).catch(e => log(`3. ${e.message}`))

    // 4. the admin console: this PC only, no password; the web dashboard off
    const tl = listeners(8081)
    log(`4. listening on 8081: ${JSON.stringify(tl)}`)
    expect(tl.length).toBeGreaterThan(0)
    expect(tl.every(x => x.addr.startsWith('127.0.0.1:'))).toBe(true)
    const pid = tl[0].pid
    expect(listeners(8080).filter(x => x.pid === pid)).toEqual([])
    const players = await listPlayers(telnetFor(ctx, s))
    log(`4. lp: ${JSON.stringify(players)}; controller players: ${JSON.stringify(await controller.players!(s.id))}`)
    expect(players).toEqual([])
    const gso = await tn(telnetFor(ctx, s), 'getsandboxoptions')
    writeFileSync(join(OUT, 'telnet-getsandboxoptions.txt'), gso.join('\n'))
    const sb = parseSandboxOptions(gso)
    log(`4. game rules: code ${sb.code}, preset ${presetForCode(sb.code || '')?.id}, ${sb.options.filter(o => o.step !== o.defaultStep).map(o => `${o.name}=${o.label}`).join(', ')}`)
    expect(sb.code).toBe(warrior.code)
    expect(sb.options.find(o => o.name === 'IncomingDamage')?.label).toBe('150%')
    const ver = await tn(telnetFor(ctx, s), 'version')
    writeFileSync(join(OUT, 'telnet-version.txt'), ver.join('\n'))
    expect(ver.join('\n')).toMatch(/KN_WoodStacks/)

    // 5. graceful stop: warning, saveworld confirmed, shutdown; no kill
    t = Date.now()
    const st1 = await controller.stop(s.id)
    log(`5. stop: ${JSON.stringify(st1)} after ${secs(t)}`)
    expect(st1).toMatchObject({ success: true, saved: true, killed: false })
    expect(states.some(x => x.s === 'crashed')).toBe(false)
    const loc = activeSave(getServer(ctx, s.id))
    log(`5. save: ${JSON.stringify(loc)}`)
    expect(loc).toMatchObject({ world: 'Navezgane', game: 'KNReal' })
    const logText = readFileSync(logFileOf(ctx, s.id), 'utf-8')
    expect(logText).toMatch(/World saved|SaveAndCleanupWorld/)

    // 6. snapshots: the one made at stop, a manual one, break the world, go back
    await waitFor('stop snapshot', () => snapshotList(ctx, s.id).some(m => m.reason === 'stop'), 60_000)
    const snap = await takeSnapshot(ctx, s.id, 'manual', { manual: true })
    expect(snap).not.toBeNull()
    log(`6. snapshots: ${snapshotList(ctx, s.id).map(m => `${m.reason}:${m.files} files ${m.sizeBytes} bytes`).join(', ')}`)
    const ttw = join(s.dataDir, loc!.saveDir, 'main.ttw')
    const before = sha(ttw)
    writeFileSync(ttw, 'broken')
    rmSync(join(s.dataDir, loc!.saveDir, 'players.xml'), { force: true })
    const rr = await restore(ctx, s.id, snap!.id)
    log(`6. restore: ${JSON.stringify(rr)}`)
    expect(rr.success).toBe(true)
    expect(sha(ttw)).toBe(before)
    expect(existsSync(join(s.dataDir, loc!.saveDir, 'players.xml'))).toBe(true)
    expect(snapshotList(ctx, s.id).some(m => m.undo)).toBe(true)

    // 7. the restored world loads, and stops cleanly again
    states.length = 0
    t = Date.now()
    expect((await controller.start(s.id)).success).toBe(true)
    await waitFor('running after restore', () => states.some(x => x.s === 'running'), 5 * 60_000)
    log(`7. running after restore after ${secs(t)}`)
    const st2 = await controller.stop(s.id)
    log(`7. stop: ${JSON.stringify(st2)}`)
    expect(st2).toMatchObject({ success: true, saved: true, killed: false })
    expect(listeners(8081).filter(x => x.pid === pid)).toEqual([])
  }, 25 * 60_000)
})
