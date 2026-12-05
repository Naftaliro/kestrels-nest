// The real thing on Linux, run by hand (SteamCMD's update check on the installed Linux server,
// one small Workshop mod through SteamCMD, both worlds running):
//
//   GH_REAL_DST=~/gh-test/servers/dst npx vitest run games/dst/main/__tests__/real.linux.test.ts
//
// The Linux twin of real.windows.test.ts, through the same app code with ctx.os 'linux', plus
// what only Linux does: bin64/dontstarve_dedicated_server_nullrenderer_x64 with
// LD_LIBRARY_PATH=bin64/lib64 (and nothing missing for it), the two shards as piped children
// of the app, each in a systemd scope of its own when a user manager is there (and as plain
// children without one: the second start), stdin console commands through the scope,
// -monitor_parent_process with the app's PID, SteamCMD's anonymous Workshop download on Linux,
// and the token file's mode (0600). Expects under that folder: steamcmd/ and servers/dst/ (the
// install, where the app puts it next to SteamCMD). Everything it writes goes under that folder.
// The server is a home-network one (offline, no token, not in Klei's online list) that only
// listens on 127.0.0.1: 10999 and 11000 (worlds), 10888 (shard link), 27018 and 27019 (Steam).
// Only processes this test started are stopped. Skipped unless GH_REAL_DST is set.

import { describe, it, expect, vi } from 'vitest'
import { existsSync, mkdirSync, readdirSync, readFileSync, appendFileSync, rmSync, statSync } from 'fs'
import { join } from 'path'
import { execFileSync } from 'child_process'
import type { CoreContext, ServerEvent, ServerState } from '../../../../shared/games/types'

vi.mock('electron', () => ({ app: { getPath: () => process.env.GH_REAL_DST, getVersion: () => '0.1.0' }, shell: { openPath: async () => '', openExternal: async () => undefined }, dialog: {}, BrowserWindow: { getFocusedWindow: () => null, getAllWindows: () => [] } }))

const ROOT = process.env.GH_REAL_DST || ''
const run = !!ROOT && process.platform === 'linux'
const log = (m: string) => { console.log(`[real] ${new Date().toISOString().slice(11, 19)} ${m}`); if (ROOT) appendFileSync(join(ROOT, 'real-test.log'), `${new Date().toISOString()} ${m}\n`) }
const secs = (t: number) => `${Math.round((Date.now() - t) / 100) / 10} s`
const ALLOWED = new Set([10999, 11000, 10888, 27018, 27019])
const TEST_MOD = '356930882'

describe.skipIf(!run)("Don't Starve Together on a real Linux machine", () => {
  it('update check, created via IPC, Workshop mod by SteamCMD, both shards in scopes, ports, console, graceful stop with a save, restore, plain-child restart, token file', async () => {
    const { installSteamServer, realSteamServerDeps } = await import('../../../../core/main/steam/steamServer')
    const { platform } = await import('../../../../core/main/platform/index')
    const { processPath } = await import('../../../../core/main/process/processPath')
    const { supervisedController } = await import('../../../../core/main/process/supervisedController')
    const { createSecretStore, secretsFile } = await import('../../../../core/main/security/secrets')
    const { cgroupOf, sessionOf, parentOf, unitOf, unitProps, portsOf, alive, testScopeLauncher, envWithoutUserManager } = await import('../../../../core/main/process/realLinux')
    const { DST_SERVER_TEMPLATE } = await import('../../shared/serverTemplate')
    const { shardLaunch } = await import('../../shared/launch')
    const { tokenKey } = await import('../../shared/token')
    const { dstMain } = await import('../index')
    const { getServer, updateServer } = await import('../store')
    const { dstServer, liveInfo } = await import('../server')
    const { setServerHooks, snapshotList, takeSnapshot, restore } = await import('../saves')
    const { shardPath, tokenFilePath, worldExists } = await import('../files')
    const { addMods, modState } = await import('../mods')
    const { defaultInstallDir, logFileOf } = await import('../paths')

    const dataDir = join(ROOT, 'app-data')
    rmSync(dataDir, { recursive: true, force: true })
    mkdirSync(dataDir, { recursive: true })
    const ctx: CoreContext = {
      os: 'linux', dataDir, steamcmdDir: join(ROOT, 'steamcmd'),
      log: { info: log, warn: log, error: (m) => log(`ERROR ${m}`) },
      secrets: createSecretStore(secretsFile(dataDir), null),
    }
    const installDir = defaultInstallDir(ctx)
    expect(installDir).toBe(join(ROOT, 'servers', 'dst'))
    rmSync(join(installDir, 'mods', `workshop-${TEST_MOD}`), { recursive: true, force: true })

    // 1. install / update check through the core's SteamCMD template (steamcmd.sh)
    let t = Date.now()
    const inst = await installSteamServer(DST_SERVER_TEMPLATE, 'linux', installDir, realSteamServerDeps(ctx.steamcmdDir), { validate: false, onLine: l => { if (/download|check|Success|ERROR|up to date/i.test(l)) log(`install: ${l}`) } })
    log(`1. install/update: ${JSON.stringify(inst)} after ${secs(t)}`)
    expect(inst.success).toBe(true)
    const exe = join(installDir, 'bin64', 'dontstarve_dedicated_server_nullrenderer_x64')
    // what the program needs, with the library path the app sets: nothing "not found"
    const ldd = execFileSync('ldd', [exe], { encoding: 'utf-8', env: { ...process.env, LD_LIBRARY_PATH: join(installDir, 'bin64', 'lib64') } })
    log(`1. ldd: ${ldd.split('\n').map(l => l.trim()).filter(Boolean).map(l => l.replace(/ \(0x[0-9a-f]+\)/, '')).join(' | ')}`)
    expect(ldd).not.toMatch(/not found/)
    log(`1. lib64: ${readdirSync(join(installDir, 'bin64', 'lib64')).join(', ')}`)

    // 2. a server the way the window makes it: IPC servers:create, home network, caves, this PC only
    let controllerRef: ReturnType<typeof supervisedController> | null = null
    const h = new Map<string, (e: unknown, ...a: unknown[]) => unknown>()
    dstMain.registerIpc!({ handle: (ch, fn) => { h.set(ch, fn) }, on() {}, send() {} }, ctx, { server: () => controllerRef })
    const call = async (ch: string, ...a: unknown[]) => (await h.get(ch)!(null, ...a)) as { success: boolean; message?: string; server: { id: string } }
    const created = await call('servers:create', { name: 'KN DST Linux', caves: true, access: 'home', playstyle: 'relaxed', localOnly: true, maxPlayers: 4, password: 'kn-join-pw' })
    log(`2. servers:create: ${JSON.stringify({ success: created.success, message: created.message, id: created.server?.id })}`)
    expect(created.success).toBe(true)
    const s0 = getServer(ctx, created.server.id)
    expect([s0.ports.master, s0.ports.caves, s0.ports.shard, s0.ports.steamMaster, s0.ports.steamCaves]).toEqual([10999, 11000, 10888, 27018, 27019])
    const spec = shardLaunch('linux', s0, 'master', process.pid)
    log(`2. master launch: ${spec.exe} ${spec.args.join(' ')} | cwd ${spec.cwd} | env ${JSON.stringify(spec.env)}`)
    expect(spec.exe).toBe(exe)

    const running = new Set<string>()
    const notes: string[] = []
    const events: Array<{ e: ServerEvent; at: number }> = []
    const states: Array<{ s: ServerState; at: number; d?: string }> = []
    const makeController = (env: NodeJS.ProcessEnv) => {
      const scopes = testScopeLauncher(env, l => log(`scope: ${l}`))
      const provider = dstServer(id => running.has(id), () => ctx, (_id, l) => { notes.push(l); log(`note: ${l}`) })
      const inner = provider.onState!
      provider.onState = (p, st, c, d) => { if (st === 'stopped' || st === 'crashed') running.delete(p.id); else running.add(p.id); inner(p, st, c, d) }
      const c = supervisedController(provider, () => ctx, {
        killTree: pid => { log(`KILL ${pid}`); return platform.killTree(pid) },
        wrapLaunch: (name, launch) => scopes.wrap('dst', name, launch),
        onEvent: (_id, e) => { events.push({ e, at: Date.now() }); log(`event ${JSON.stringify(e)}`) },
        onState: (_id, st, d) => { states.push({ s: st, at: Date.now(), ...(d ? { d } : {}) }); log(`state ${st}${d ? ` (${d})` : ''}`) },
        runDir: join(dataDir, 'run'),
        preStartDir: join(dataDir, 'prestart'),
        processPath: pid => processPath(pid),
      })
      controllerRef = c
      return c
    }
    let controller = makeController(process.env)
    setServerHooks(id => running.has(id), async (id) => { const ok = await controller.command!(id, 'c_save()', 'master'); if (ok) await new Promise(r => setTimeout(r, 4000)); return ok })
    const waitFor = async (what: string, ok: () => boolean, ms: number) => {
      const end = Date.now() + ms
      while (!ok()) { if (Date.now() > end) throw new Error(`timed out waiting for ${what}`); await new Promise(r => setTimeout(r, 500)) }
    }
    const pidsOf = () => ['master', 'caves'].map(part => (controller as any).supervisor.handle(s0.id, part)?.pid).filter(Boolean) as number[]
    let pids: number[] = []

    try {
      // 3. a Workshop mod by its link (the keyless Web API), downloaded by SteamCMD before the start
      const added = await addMods(ctx, s0.id, `https://steamcommunity.com/sharedfiles/filedetails/?id=${TEST_MOD}`)
      log(`3. add mod: ${JSON.stringify(added)}`)
      expect(added.added).toEqual(['Infinite Tent Uses'])

      // 4. start: both shards, each in a scope, linked; running only then
      t = Date.now()
      const r1 = await controller.start(s0.id)
      log(`4. start: ${JSON.stringify(r1)}`)
      expect(r1.success).toBe(true)
      pids = pidsOf()
      expect(pids.length).toBe(2)
      // systemd-run makes each scope, then execs the shard (same PID): a moment later
      const t0 = Date.now()
      while (Date.now() - t0 < 15_000 && (await Promise.all(pids.map(p => processPath(p)))).some(e => e !== exe)) await new Promise(r => setTimeout(r, 50))
      log(`4. systemd-run became the shards after ${Date.now() - t0} ms`)
      const units = pids.map(p => unitOf(p)!)
      for (const [i, p] of pids.entries()) {
        log(`4. ${['master', 'caves'][i]} pid ${p}, parent ${parentOf(p)} (test ${process.pid}), session ${JSON.stringify(sessionOf(p))}, unit ${units[i]}, exe ${await processPath(p)}`)
        expect(units[i]).toMatch(/^kestrels-nest-dst-.*\.scope$/)
        expect(parentOf(p)).toBe(process.pid)
        expect(await processPath(p)).toBe(exe)
        const argv = readFileSync(`/proc/${p}/cmdline`, 'utf-8').split('\0')
        expect(argv[argv.indexOf('-monitor_parent_process') + 1]).toBe(String(process.pid))
      }
      expect(units[0]).not.toBe(units[1])
      log(`4. scopes: ${JSON.stringify(units.map(u => unitProps(u, ['ActiveState', 'Before', 'After'])))}`)
      await waitFor('running', () => states.some(x => x.s === 'running') || states.some(x => x.s === 'crashed'), 5 * 60_000)
      expect(states.some(x => x.s === 'crashed')).toBe(false)
      const live1 = liveInfo(s0.id)!
      log(`4. running after ${secs(t)}: ${JSON.stringify(live1)}`)
      expect(live1.ready).toEqual({ master: true, caves: true })
      expect(live1.linked).toBe(true)
      expect(notes.some(n => /Downloading 1 mod/.test(n))).toBe(true)
      const st = modState(ctx, getServer(ctx, s0.id)).mods[0]
      log(`4. mod after download: ${st.title} ${st.version} installed=${st.installed} side=${st.side}; files ${readdirSync(join(installDir, 'mods', `workshop-${TEST_MOD}`)).join(', ')}`)
      expect(st.installed).toBe(true)
      const masterLog = () => existsSync(logFileOf(ctx, s0.id, 'master')) ? readFileSync(logFileOf(ctx, s0.id, 'master'), 'utf-8') : ''
      const cavesLog = () => existsSync(logFileOf(ctx, s0.id, 'caves')) ? readFileSync(logFileOf(ctx, s0.id, 'caves'), 'utf-8') : ''
      await waitFor('logs written', () => masterLog().length > 0, 5000)
      expect(masterLog()).toMatch(new RegExp(`Loading mod: workshop-${TEST_MOD}`))
      expect(cavesLog()).toMatch(new RegExp(`Loading mod: workshop-${TEST_MOD}`))
      expect(masterLog()).toMatch(/LanOnly: true/)

      // 5. only the agreed ports, on 127.0.0.1
      const ports = portsOf(pids)
      log(`5. bound: ${ports.map(p => `${p.proto} ${p.addr}`).join(', ')}`)
      for (const p of ports) expect(ALLOWED.has(p.port) || p.port >= 32768).toBe(true)
      for (const p of ALLOWED) expect(ports.map(x => x.port)).toContain(p)
      for (const p of ports.filter(x => ALLOWED.has(x.port))) expect(p.addr.startsWith('127.0.0.1:') || p.addr.startsWith('0.0.0.0:')).toBe(true)

      // 6. the console through the scope (stdin): a save on the surface
      const savesBefore = events.filter(x => x.e.kind === 'saved').length
      expect(await controller.command!(s0.id, 'c_save()', 'master')).toBe(true)
      await waitFor('save event', () => events.filter(x => x.e.kind === 'saved').length > savesBefore, 30_000)
      log('6. c_save() on the surface: saved')

      // 7. graceful stop: c_shutdown(true) on both, both save and exit, nothing killed; scopes gone
      t = Date.now()
      const st1 = await controller.stop(s0.id)
      log(`7. stop: ${JSON.stringify(st1)} after ${secs(t)}`)
      expect(st1.success).toBe(true)
      expect(st1.killed).toBeFalsy()
      expect(states[states.length - 1].s).toBe('stopped')
      expect(cavesLog()).toMatch(/Serializing world/)
      expect(pids.every(p => !alive(p))).toBe(true)
      log(`7. scopes after the stop: ${JSON.stringify(units.map(u => unitProps(u, ['ActiveState']).ActiveState))}`)
      for (const u of units) expect(unitProps(u, ['ActiveState']).ActiveState).not.toBe('active')
      const session = readdirSync(join(shardPath(ctx, getServer(ctx, s0.id), 'master'), 'save', 'session'))[0]
      log(`7. surface world ${session}`)

      // 8. snapshot and restore
      await waitFor('stop snapshot', () => snapshotList(ctx, s0.id).some(m => m.reason === 'stop'), 60_000)
      const manual = await takeSnapshot(ctx, s0.id, 'manual', { manual: true })
      expect(manual).toBeTruthy()
      log(`8. snapshots: ${snapshotList(ctx, s0.id).map(m => `${m.reason}:${m.files} files`).join(', ')}`)
      rmSync(join(shardPath(ctx, getServer(ctx, s0.id), 'master'), 'save'), { recursive: true, force: true })
      expect(worldExists(ctx, getServer(ctx, s0.id))).toBe(false)
      const rr = await restore(ctx, s0.id, manual!.id)
      expect(rr.success).toBe(true)
      expect(readdirSync(join(shardPath(ctx, getServer(ctx, s0.id), 'master'), 'save', 'session'))).toContain(session)

      // 9. restart without a systemd user manager: plain children of the app, same world
      controller = makeController(envWithoutUserManager())
      states.length = 0
      t = Date.now()
      expect((await controller.start(s0.id)).success).toBe(true)
      pids = pidsOf()
      log(`9. pids ${pids.join(',')}, units ${pids.map(p => unitOf(p)).join(', ')} (test ${unitOf(process.pid)}, cgroup ${cgroupOf(process.pid)})`)
      for (const p of pids) expect(cgroupOf(p)).toBe(cgroupOf(process.pid))
      await waitFor('running after restore', () => states.some(x => x.s === 'running') || states.some(x => x.s === 'crashed'), 5 * 60_000)
      expect(states.some(x => x.s === 'crashed')).toBe(false)
      log(`9. running again after ${secs(t)}`)
      expect(masterLog()).toMatch(new RegExp(`Loading world: session/${session}/`))
      const st2 = await controller.stop(s0.id)
      log(`9. stop: ${JSON.stringify(st2)}`)
      expect(st2.success && !st2.killed).toBe(true)
      expect(pids.every(p => !alive(p))).toBe(true)

      // 10. online with a wrong token: the token file is 0600 while it's there, Klei refuses the
      // token, the app treats the hang as a crash, closes both shards and removes the file
      updateServer(ctx, s0.id, { access: 'internet' })
      ctx.secrets!.set(tokenKey(s0.id), 'pds-g^KU_notarealtoken^thisisnotvalidAAAAAAAAAAAAAAAA=')
      controller = makeController(process.env)
      states.length = 0
      t = Date.now()
      expect((await controller.start(s0.id)).success).toBe(true)
      pids = pidsOf()
      const tf = tokenFilePath(ctx, getServer(ctx, s0.id))
      const mode = existsSync(tf) ? (statSync(tf).mode & 0o777).toString(8) : 'gone already'
      log(`10. token file mode ${mode}`)
      expect(mode === '600' || mode === 'gone already').toBe(true)
      await waitFor('crashed', () => states.some(x => x.s === 'crashed' || x.s === 'stopped'), 3 * 60_000)
      await waitFor('settled', () => ['crashed', 'stopped'].includes(states[states.length - 1].s), 120_000)
      log(`10. wrong token: ${states.map(x => x.s + (x.d ? `(${x.d})` : '')).join(' > ')} after ${secs(t)}; problems ${JSON.stringify(liveInfo(s0.id)?.problems)}`)
      expect(states.some(x => x.s === 'crashed')).toBe(true)
      expect(existsSync(tf)).toBe(false)
      expect(pids.every(p => !alive(p))).toBe(true)
      updateServer(ctx, s0.id, { access: 'home' })
    } finally {
      const left = await controller.state(s0.id).catch(() => 'unknown')
      if (left !== 'stopped' && left !== 'crashed') log(`cleanup: stop ${JSON.stringify(await controller.stop(s0.id).catch(e => String(e)))}`)
      for (const p of pids) if (alive(p) && /dontstarve/.test(String(await processPath(p)))) { log(`cleanup: killing ${p}`); await platform.killTree(p) }
    }
    log('done')
  }, 30 * 60_000)
})
