// The real thing on Linux, run by hand (SteamCMD's update check on the installed Linux server,
// then the server runs for a few minutes, twice):
//
//   KN_REAL_7DTD=~/gh-test/servers/sevendays npx vitest run games/sevendays/main/__tests__/real.linux.test.ts
//
// The Linux twin of real.windows.test.ts, through the same app code with ctx.os 'linux', plus
// what only Linux does: 7DaysToDieServer.x86_64 made executable and started directly (not
// startserver.sh) with LD_LIBRARY_PATH, detached (its own session, output in a run file), in a
// systemd scope of its own when a user manager is there (systemdScope.ts), adopted again from
// its run record (readlink /proc/<pid>/exe), and the second start as a plain child (no user
// manager: the fallback). Expects under that folder: server/ (installed or updated by step 1)
// and steamcmd/. Everything the app writes goes under <folder>/real. The server is made through
// the window's own IPC call with "Just friends" (ServerVisibility 0), ports 26900-26903, the
// admin console on 127.0.0.1:8081, the web dashboard off. Only processes this test started are
// stopped. Skipped unless KN_REAL_7DTD is set.

import { describe, it, expect, vi } from 'vitest'
import { existsSync, mkdirSync, readFileSync, writeFileSync, appendFileSync, rmSync, statSync, readdirSync } from 'fs'
import { join } from 'path'
import { homedir } from 'os'
import { createHash } from 'crypto'
import type { CoreContext, ServerEvent, ServerState } from '../../../../shared/games/types'

vi.mock('electron', () => ({ app: { getPath: () => process.env.KN_REAL_7DTD, getVersion: () => '0.1.0' }, shell: { openPath: async () => '' }, dialog: {}, BrowserWindow: { getFocusedWindow: () => null, getAllWindows: () => [] } }))

const ROOT = process.env.KN_REAL_7DTD || ''
const run = !!ROOT && process.platform === 'linux'
const OUT = join(ROOT, 'real')
const log = (m: string) => { console.log(`[real] ${new Date().toISOString().slice(11, 19)} ${m}`); if (ROOT) { mkdirSync(OUT, { recursive: true }); appendFileSync(join(OUT, 'real-test.log'), `${new Date().toISOString()} ${m}\n`) } }
const sha = (p: string) => createHash('sha256').update(readFileSync(p)).digest('hex')
const secs = (t: number) => `${Math.round((Date.now() - t) / 100) / 10} s`
const ls = (d: string) => (existsSync(d) ? readdirSync(d) : [])

describe.skipIf(!run)('7 Days to Die on a real Linux machine', () => {
  it('update check, Just friends via IPC, a modlet, detached start in a scope, telnet on 127.0.0.1, adopt, graceful stop with a save, restore, a plain-child start', async () => {
    const { installSteamServer, realSteamServerDeps } = await import('../../../../core/main/steam/steamServer')
    const { platform } = await import('../../../../core/main/platform/index')
    const { processPath } = await import('../../../../core/main/process/processPath')
    const { supervisedController } = await import('../../../../core/main/process/supervisedController')
    const { createSecretStore, secretsFile } = await import('../../../../core/main/security/secrets')
    const { rememberPickedFolder } = await import('../../../../core/main/security/allowedPaths')
    const { cgroupOf, sessionOf, unitOf, unitProps, bound, alive, testScopeLauncher, envWithoutUserManager } = await import('../../../../core/main/process/realLinux')
    const { SEVENDAYS_SERVER_TEMPLATE } = await import('../../shared/serverTemplate')
    const { DIFFICULTY_PRESETS, parseSandboxOptions } = await import('../../shared/sandbox')
    const { sevenDaysMain } = await import('../index')
    const { getServer, updateServer } = await import('../store')
    const { sevenDaysServer, liveInfo, telnetFor, launchFor } = await import('../server')
    const { setServerHooks, snapshotList, takeSnapshot, restore, activeSave } = await import('../saves')
    const { readConfigValues } = await import('../serverConfig')
    const { installMods, serverMods } = await import('../mods')
    const { listPlayers, run: tn, saveWorld } = await import('../telnet')
    const { logFileOf } = await import('../paths')

    rmSync(OUT, { recursive: true, force: true })
    const dataDir = join(OUT, 'app-data')
    mkdirSync(dataDir, { recursive: true })
    const ctx: CoreContext = {
      os: 'linux', dataDir, steamcmdDir: join(ROOT, 'steamcmd'),
      log: { info: log, warn: log, error: (m) => log(`ERROR ${m}`) },
      secrets: createSecretStore(secretsFile(dataDir), null),
    }
    const serverDir = join(ROOT, 'server')
    const homeBefore = { share: ls(join(homedir(), '.local', 'share')), unity: ls(join(homedir(), '.config', 'unity3d')) }

    // 1. install / update check through the core's SteamCMD template (steamcmd.sh)
    let t = Date.now()
    const inst = await installSteamServer(SEVENDAYS_SERVER_TEMPLATE, 'linux', serverDir, realSteamServerDeps(ctx.steamcmdDir), { validate: false, onLine: l => { if (/download|check|Success|ERROR|up to date/i.test(l)) log(`install: ${l}`) } })
    log(`1. install/update: ${JSON.stringify(inst)} after ${secs(t)}`)
    expect(inst.success).toBe(true)
    const sh = join(serverDir, 'startserver.sh')
    if (existsSync(sh)) log(`1. startserver.sh: ${readFileSync(sh, 'utf-8').split('\n').filter(l => /LD_LIBRARY_PATH|x86_64|cd |export/.test(l)).join(' | ')}`)

    // 2. a server the way the window makes it: IPC servers:create, "Just friends"
    rememberPickedFolder(ROOT, 'linux')
    let controllerRef: ReturnType<typeof supervisedController> | null = null
    const h = new Map<string, (e: unknown, ...a: unknown[]) => unknown>()
    sevenDaysMain.registerIpc!({ handle: (ch, fn) => { h.set(ch, fn) }, on() {}, send() {} }, ctx, { server: () => controllerRef })
    const call = async (ch: string, ...a: unknown[]) => (await h.get(ch)!(null, ...a)) as { success: boolean; message?: string; server: { id: string } }
    const warrior = DIFFICULTY_PRESETS.find(p => p.id === 'warrior')!
    const created = await call('servers:create', { name: 'KN 7DTD Linux', visibility: 'friends', installDir: serverDir, dataDir: join(OUT, 'server-data'), world: 'Navezgane', saveName: 'KNReal', sandboxCode: warrior.code, password: 'kn-join-pw', maxPlayers: 4 })
    log(`2. servers:create: ${JSON.stringify({ success: created.success, message: created.message, id: created.server?.id })}`)
    expect(created.success).toBe(true)
    const s = updateServer(ctx, created.server.id, { shutdownWaitS: 2 })
    const v = readConfigValues(s)
    log(`2. config: ${JSON.stringify({ port: v.ServerPort, telnet: v.TelnetPort, telnetPw: v.TelnetPassword ? 'set' : 'empty', web: v.WebDashboardEnabled, data: v.UserDataFolder, vis: v.ServerVisibility, code: v.SandboxCode })}`)
    expect(v).toMatchObject({ ServerPort: '26900', TelnetPort: '8081', TelnetPassword: '', WebDashboardEnabled: 'false', UserDataFolder: s.dataDir, TerminalWindowEnabled: 'false', ServerVisibility: '0' })
    const secretsPath = secretsFile(dataDir)
    if (existsSync(secretsPath)) log(`2. secrets file mode ${(statSync(secretsPath).mode & 0o777).toString(8)}`)

    // a modlet the server sends to players (XML only)
    const modSrc = join(OUT, 'download', 'KN_WoodStacks')
    mkdirSync(join(modSrc, 'Config'), { recursive: true })
    writeFileSync(join(modSrc, 'ModInfo.xml'), '<?xml version="1.0" encoding="UTF-8" ?>\n<xml>\n  <Name value="KN_WoodStacks" />\n  <DisplayName value="KN wood stacks" />\n  <Version value="1.0.0" />\n  <Author value="Kestrel\'s Nest test" />\n</xml>\n')
    writeFileSync(join(modSrc, 'Config', 'items.xml'), '<configs>\n  <set xpath="/items/item[@name=\'resourceWood\']/property[@name=\'Stacknumber\']/@value">6000</set>\n</configs>\n')
    const mi = await installMods(s.dataDir, { folder: modSrc }, join(dataDir, 'undo'), 'real test')
    log(`2. modlet: ${JSON.stringify(mi.installed.map(m => [m.folder, m.verdict.side, m.verdict.playersNeedIt]))}`)
    expect(serverMods(s).map(m => m.folder)).toEqual(['KN_WoodStacks'])
    expect(existsSync(join(s.dataDir, 'Mods', 'KN_WoodStacks', 'ModInfo.xml'))).toBe(true)

    const spec = launchFor(ctx, s)
    log(`2. launch: ${spec.exe} ${spec.args.join(' ')} | cwd ${spec.cwd} | env ${JSON.stringify(spec.env)} | detachable ${spec.detachable}`)
    expect(spec.exe).toBe(join(serverDir, '7DaysToDieServer.x86_64'))
    expect(spec.env?.LD_LIBRARY_PATH).toBe(serverDir)

    // the core's supervisor as the app runs it; each controller is one run of the app (an old
    // one's late callbacks are ignored, as they would be once that app had quit)
    const running = new Set<string>()
    const events: Array<{ e: ServerEvent; at: number }> = []
    const states: Array<{ s: ServerState; at: number }> = []
    let generation = 0
    const makeController = (env: NodeJS.ProcessEnv) => {
      const gen = ++generation
      const scopes = testScopeLauncher(env, l => log(`scope: ${l}`))
      const provider = sevenDaysServer(id => running.has(id))
      const inner = provider.onState!
      provider.onState = (p, st, c, d) => { if (gen !== generation) return; if (st === 'stopped' || st === 'crashed') running.delete(p.id); else running.add(p.id); inner(p, st, c, d) }
      const c = supervisedController(provider, () => ctx, {
        killTree: pid => { log(`KILL ${pid}`); return platform.killTree(pid) },
        wrapLaunch: (name, launch) => scopes.wrap('sevendays', name, launch),
        onEvent: (_id, e) => { if (gen !== generation) return; events.push({ e, at: Date.now() }); if (e.kind !== 'problem') log(`event ${JSON.stringify(e)}`) },
        onState: (_id, st, d) => { if (gen !== generation) return; states.push({ s: st, at: Date.now() }); log(`state ${st}${d ? ` (${d})` : ''}`) },
        runDir: join(dataDir, 'run'),
        preStartDir: join(dataDir, 'prestart'),
        processPath: pid => processPath(pid),
      })
      controllerRef = c
      return c
    }
    setServerHooks(id => running.has(id), async (id) => { try { return await saveWorld(telnetFor(ctx, getServer(ctx, id))) } catch { return false } })
    const waitFor = async (what: string, ok: () => boolean, ms: number) => {
      const end = Date.now() + ms
      while (!ok()) { if (Date.now() > end) throw new Error(`timed out waiting for ${what}`); await new Promise(r => setTimeout(r, 500)) }
    }

    let controller = makeController(process.env)
    let ourPid = 0
    try {
      // 3. start: detached, in a scope of its own, ready and joinable
      expect(await controller.preStartChecks!(s.id)).toEqual([])
      t = Date.now()
      const r1 = await controller.start(s.id)
      log(`3. start: ${JSON.stringify(r1)}`)
      expect(r1.success).toBe(true)
      const pid = controller.supervisor.handle(s.id)!.pid
      ourPid = pid
      // systemd-run makes the scope, then execs the server (same PID): a moment later
      const t0 = Date.now()
      while (Date.now() - t0 < 15_000 && (await processPath(pid)) !== spec.exe) await new Promise(r => setTimeout(r, 50))
      log(`3. systemd-run became the server after ${Date.now() - t0} ms`)
      const exeMode = statSync(spec.exe).mode & 0o777
      log(`3. pid ${pid}, exe ${await processPath(pid)}, mode ${exeMode.toString(8)}, session ${JSON.stringify(sessionOf(pid))}, unit ${unitOf(pid)}`)
      expect(exeMode & 0o111).toBe(0o111)
      expect(sessionOf(pid)?.sid).toBe(pid)
      expect(await processPath(pid)).toBe(spec.exe)
      const unit = unitOf(pid)!
      expect(unit).toMatch(/^kestrels-nest-sevendays-.*\.scope$/)
      log(`3. scope ${unit}: ${JSON.stringify(unitProps(unit, ['ActiveState', 'Before', 'After', 'Description']))}`)
      expect(existsSync(join(dataDir, 'run', `${s.id}.json`))).toBe(true)
      expect(readFileSync(`/proc/${pid}/environ`, 'utf-8').split('\0')).toContain(`LD_LIBRARY_PATH=${serverDir}`)
      await waitFor('running', () => states.some(x => x.s === 'running') || states.some(x => x.s === 'crashed'), 5 * 60_000)
      expect(states.some(x => x.s === 'crashed')).toBe(false)
      log(`3. running (StartGame done) after ${secs(t)}; live ${JSON.stringify(liveInfo(s.id))}`)
      const li = liveInfo(s.id)!
      expect(li.ready).toBe(true)
      expect(li.version).toMatch(/^V \d/)
      expect(li.mods.map(m => m.name)).toContain('KN_WoodStacks')
      await waitFor('on Steam (joinable)', () => !!liveInfo(s.id)?.joinable, 60_000).catch(e => log(`3. ${e.message}`))

      // 4. the admin console on this PC only; the web dashboard off; the game ports
      const tl = bound(8081, 'tcp')
      log(`4. tcp 8081: ${JSON.stringify(tl)}; tcp 26900: ${JSON.stringify(bound(26900, 'tcp'))}; udp 26900-26903: ${JSON.stringify([26900, 26901, 26902, 26903].map(p => [p, bound(p, 'udp').map(x => x.addr)]))}; tcp 8080: ${JSON.stringify(bound(8080, 'tcp'))}`)
      expect(tl.length).toBeGreaterThan(0)
      expect(tl.every(x => x.addr === `127.0.0.1:8081`)).toBe(true)
      expect(tl[0].pids).toContain(pid)
      expect(bound(8080, 'tcp').filter(x => x.pids.includes(pid))).toEqual([])
      expect(await listPlayers(telnetFor(ctx, s))).toEqual([])
      const sb = parseSandboxOptions(await tn(telnetFor(ctx, s), 'getsandboxoptions'))
      log(`4. game rules: ${sb.code}`)
      expect(sb.code).toBe(warrior.code)
      expect((await tn(telnetFor(ctx, s), 'version')).join('\n')).toMatch(/KN_WoodStacks/)

      // 5. "keep running" and reopening the app: a new controller adopts it from the run record
      controller = makeController(process.env)
      const adopted = await controller.adoptRunning()
      log(`5. adopted: ${JSON.stringify(adopted)}, state ${await controller.state(s.id)}`)
      expect(adopted).toEqual([s.id])
      expect(await controller.state(s.id)).toBe('running')

      // 6. graceful stop through the adopted controller: say, saveworld, shutdown; no kill
      t = Date.now()
      const st1 = await controller.stop(s.id)
      log(`6. stop: ${JSON.stringify(st1)} after ${secs(t)}`)
      expect(st1).toMatchObject({ success: true, saved: true, killed: false })
      expect(states.some(x => x.s === 'crashed')).toBe(false)
      expect(alive(pid)).toBe(false)
      expect(existsSync(join(dataDir, 'run', `${s.id}.json`))).toBe(false)
      const left = unitProps(unit, ['ActiveState', 'LoadState'])
      log(`6. scope after the stop: ${JSON.stringify(left)}`)
      expect(left.ActiveState).not.toBe('active')
      const loc = activeSave(getServer(ctx, s.id))
      log(`6. save: ${JSON.stringify(loc)}; log: ${readFileSync(logFileOf(ctx, s.id), 'utf-8').split('\n').filter(l => /World saved|SaveAndCleanupWorld|Persistent GamePrefs saved/.test(l)).map(l => l.trim().slice(-60)).join(' | ')}`)
      expect(loc).toMatchObject({ world: 'Navezgane', game: 'KNReal' })

      // 7. snapshot and restore
      await waitFor('stop snapshot', () => snapshotList(ctx, s.id).some(m => m.reason === 'stop'), 60_000)
      const snap = await takeSnapshot(ctx, s.id, 'manual', { manual: true })
      log(`7. snapshots: ${snapshotList(ctx, s.id).map(m => `${m.reason}:${m.files} files ${m.sizeBytes} bytes`).join(', ')}`)
      const ttw = join(s.dataDir, loc!.saveDir, 'main.ttw')
      const before = sha(ttw)
      writeFileSync(ttw, 'broken')
      const rr = await restore(ctx, s.id, snap!.id)
      expect(rr.success).toBe(true)
      expect(sha(ttw)).toBe(before)

      // 8. restart with no systemd user manager (a system unit, a distro without systemd): the
      // fallback starts it as a plain (detached) child of the app
      controller = makeController(envWithoutUserManager())
      states.length = 0
      t = Date.now()
      expect((await controller.start(s.id)).success).toBe(true)
      const pid2 = controller.supervisor.handle(s.id)!.pid
      ourPid = pid2
      log(`8. pid ${pid2}, session ${JSON.stringify(sessionOf(pid2))}, unit ${unitOf(pid2)} (test process unit ${unitOf(process.pid)}, cgroup ${cgroupOf(pid2)})`)
      expect(cgroupOf(pid2)).toBe(cgroupOf(process.pid))
      expect(sessionOf(pid2)?.sid).toBe(pid2)
      await waitFor('running again', () => states.some(x => x.s === 'running') || states.some(x => x.s === 'crashed'), 5 * 60_000)
      expect(states.some(x => x.s === 'crashed')).toBe(false)
      log(`8. running again after ${secs(t)} (the restored world)`)
      const st2 = await controller.stop(s.id)
      log(`8. stop: ${JSON.stringify(st2)}`)
      expect(st2).toMatchObject({ success: true, saved: true, killed: false })
      expect(alive(pid2)).toBe(false)

      // 9. Stop pressed while the world still loads: the stop waits for the console, then saves
      states.length = 0
      t = Date.now()
      expect((await controller.start(s.id)).success).toBe(true)
      ourPid = controller.supervisor.handle(s.id)!.pid
      await new Promise(r => setTimeout(r, 2000))
      expect(liveInfo(s.id)?.ready).toBeFalsy()
      const st3 = await controller.stop(s.id)
      log(`9. stop while loading: ${JSON.stringify(st3)} after ${secs(t)}`)
      expect(st3).toMatchObject({ success: true, saved: true, killed: false })
      expect(alive(ourPid)).toBe(false)
    } finally {
      const left = await controller.state(s.id).catch(() => 'unknown')
      if (left !== 'stopped' && left !== 'crashed') log(`cleanup: stop ${JSON.stringify(await controller.stop(s.id).catch(e => String(e)))}`)
      if (ourPid && alive(ourPid) && /7DaysToDieServer/.test(String(await processPath(ourPid)))) { log(`cleanup: killing ${ourPid}`); await platform.killTree(ourPid) }
    }

    // what the server made in the home folder by itself (UserDataFolder points at the data folder)
    const homeAfter = { share: ls(join(homedir(), '.local', 'share')), unity: ls(join(homedir(), '.config', 'unity3d')) }
    log(`home: new in ~/.local/share: ${JSON.stringify(homeAfter.share.filter(n => !homeBefore.share.includes(n)))}, new in ~/.config/unity3d: ${JSON.stringify(homeAfter.unity.filter(n => !homeBefore.unity.includes(n)))}; ~/.local/share/7DaysToDie: ${JSON.stringify(ls(join(homedir(), '.local', 'share', '7DaysToDie')))}`)
    log('done')
  }, 30 * 60_000)
})
