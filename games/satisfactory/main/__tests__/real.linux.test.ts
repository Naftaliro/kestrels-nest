// The real thing on Linux, run by hand (SteamCMD's update check on the installed Linux server,
// then the server runs for a few minutes, twice, the second time with one small mod):
//
//   KN_REAL_SATISFACTORY=~/gh-test/servers/satisfactory npx vitest run games/satisfactory/main/__tests__/real.linux.test.ts
//
// The Linux twin of real.windows.test.ts, through the same app code with ctx.os 'linux', plus
// what only Linux does: FactoryServer-Linux-Shipping made executable and started directly (not
// FactoryServer.sh), detached (its own session, stdout in a run file), in a systemd scope of its
// own when a user manager is there, adopted again from its run record, the saves under
// $HOME/.config/Epic/FactoryGame (HOME is a throwaway folder under <folder>/home for the server
// runs, so the check is that the server and the app follow $HOME; XDG_CONFIG_HOME points
// elsewhere to see that it is NOT used), the LinuxServer mod target from ficsit.app, and the
// second start as a plain child (no user manager: the fallback).
// Expects under that folder: server/ (installed or updated by step 1) and steamcmd/. The server
// listens on 127.0.0.1 only (-multihome), ports 7777 (UDP game, TCP HTTPS API) and 8888 (TCP).
// Only processes this test started are stopped. Skipped unless KN_REAL_SATISFACTORY is set.
// KN_REAL_SATISFACTORY_MOD=<mod reference> (default Easy_Recipes, which has a LinuxServer build).

import { describe, it, expect, vi } from 'vitest'
import { appendFileSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'fs'
import { join } from 'path'
import type { CoreContext, ServerEvent, ServerState } from '../../../../shared/games/types'

vi.mock('electron', () => ({ app: { getPath: () => process.env.KN_REAL_SATISFACTORY, getVersion: () => '0.1.0' }, shell: { openPath: async () => '' }, dialog: {}, BrowserWindow: { getFocusedWindow: () => null, getAllWindows: () => [] } }))

const ROOT = process.env.KN_REAL_SATISFACTORY || ''
const MOD = process.env.KN_REAL_SATISFACTORY_MOD || 'Easy_Recipes'
const run = !!ROOT && process.platform === 'linux'
const log = (m: string) => { console.log(`[real] ${new Date().toISOString().slice(11, 19)} ${m}`); if (ROOT) appendFileSync(join(ROOT, 'real-test.log'), `${new Date().toISOString()} ${m}\n`) }
const secs = (t: number) => `${Math.round((Date.now() - t) / 100) / 10} s`
function tree(dir: string, depth = 4): string[] {
  const out: string[] = []
  const walk = (d: string, n: number) => { for (const e of existsSync(d) ? readdirSync(d) : []) { const p = join(d, e); out.push(p.slice(dir.length + 1)); if (n > 0 && statSync(p).isDirectory()) walk(p, n - 1) } }
  walk(dir, depth)
  return out
}

describe.skipIf(!run)('Satisfactory on a real Linux machine', () => {
  it('update check, created via IPC, detached start in a scope, claim with the pinned certificate, saves under $HOME, adopt, graceful stop, LinuxServer mod, plain-child restart', async () => {
    const { installSteamServer, realSteamServerDeps } = await import('../../../../core/main/steam/steamServer')
    const { platform } = await import('../../../../core/main/platform/index')
    const { processPath } = await import('../../../../core/main/process/processPath')
    const { supervisedController } = await import('../../../../core/main/process/supervisedController')
    const { createSecretStore, secretsFile } = await import('../../../../core/main/security/secrets')
    const { rememberPickedFolder } = await import('../../../../core/main/security/allowedPaths')
    const { cgroupOf, sessionOf, unitOf, unitProps, bound, alive, testScopeLauncher, envWithoutUserManager } = await import('../../../../core/main/process/realLinux')
    const { SATISFACTORY_SERVER_TEMPLATE } = await import('../../shared/serverTemplate')
    const { stopSaveName, createSatisfactoryApi } = await import('../../shared/api')
    const { tokenKeyOf } = await import('../../shared/storedServer')
    const { satisfactoryMain } = await import('../index')
    const { getServer } = await import('../store')
    const { satisfactoryServer, liveInfo, launchFor } = await import('../server')
    const { apiFor, logFingerprints } = await import('../api')
    const { setServerHooks, snapshotList, worldOfServer } = await import('../saves')
    const { applyMods, modState } = await import('../mods')
    const { installPaths, saveRootOf } = await import('../paths')

    const dataDir = join(ROOT, 'data')
    rmSync(dataDir, { recursive: true, force: true })
    mkdirSync(dataDir, { recursive: true })
    const ctx: CoreContext = {
      os: 'linux', dataDir, steamcmdDir: join(ROOT, 'steamcmd'),
      log: { info: log, warn: log, error: (m) => log(`ERROR ${m}`) },
      secrets: createSecretStore(secretsFile(dataDir), null),
    }
    const serverDir = join(ROOT, 'server')

    // 1. install / update check through the core's SteamCMD template (steamcmd.sh, the real HOME)
    let t = Date.now()
    const inst = await installSteamServer(SATISFACTORY_SERVER_TEMPLATE, 'linux', serverDir, realSteamServerDeps(ctx.steamcmdDir), { validate: false, onLine: l => { if (/download|check|Success|ERROR|up to date/i.test(l)) log(`install: ${l}`) } })
    log(`1. install/update: ${JSON.stringify(inst)} after ${secs(t)}`)
    expect(inst.success).toBe(true)
    const sh = join(serverDir, 'FactoryServer.sh')
    log(`1. FactoryServer.sh: ${readFileSync(sh, 'utf-8').split('\n').filter(l => l.trim() && !l.startsWith('#')).join(' | ')}`)
    log(`1. version file: ${readFileSync(installPaths(ctx, serverDir).versionFile, 'utf-8').replace(/\s+/g, ' ')}`)

    // the server's own HOME from here on (the app reads process.env.HOME too)
    const realHome = process.env.HOME
    const realXdg = process.env.XDG_CONFIG_HOME
    const home = join(ROOT, 'home')
    rmSync(home, { recursive: true, force: true })
    mkdirSync(home, { recursive: true })
    process.env.HOME = home
    process.env.XDG_CONFIG_HOME = join(ROOT, 'xdg-config-not-used')
    const saveRoot = saveRootOf(ctx)!
    log(`saves folder (app): ${saveRoot}`)
    expect(saveRoot).toBe(join(home, '.config/Epic/FactoryGame/Saved/SaveGames'))

    // 2. a server the way the window makes it (IPC servers:create), then "this PC only"
    rememberPickedFolder(ROOT, 'linux')
    let controllerRef: ReturnType<typeof supervisedController> | null = null
    const h = new Map<string, (e: unknown, ...a: unknown[]) => unknown>()
    satisfactoryMain.registerIpc!({ handle: (ch, fn) => { h.set(ch, fn) }, on() {}, send() {} }, ctx, { server: () => controllerRef })
    const call = async (ch: string, ...a: unknown[]) => (await h.get(ch)!(null, ...a)) as { success: boolean; message?: string; server: { id: string } }
    const created = await call('servers:create', { name: 'KN Satisfactory Linux', installDir: serverDir, maxPlayers: 6, startingLocation: 'Grass Fields', skipTutorial: true, joinPassword: 'kn-join-pw' })
    log(`2. servers:create: ${JSON.stringify({ success: created.success, message: created.message, id: created.server?.id })}`)
    expect(created.success).toBe(true)
    const upd = await call('servers:update', created.server.id, { bindAddress: '127.0.0.1' })
    expect(upd.success).toBe(true)
    const s = getServer(ctx, created.server.id)
    expect([s.port, s.reliablePort, s.bindAddress]).toEqual([7777, 8888, '127.0.0.1'])
    log(`2. secrets file mode ${(statSync(secretsFile(dataDir)).mode & 0o777).toString(8)}`)
    const spec = launchFor(ctx, s)
    log(`2. launch: ${spec.exe} ${spec.args.join(' ')} | cwd ${spec.cwd} | detachable ${spec.detachable}`)
    expect(spec.exe).toBe(join(serverDir, 'Engine/Binaries/Linux/FactoryServer-Linux-Shipping'))

    const running = new Set<string>()
    const events: Array<{ e: ServerEvent; at: number }> = []
    const states: Array<{ s: ServerState; at: number }> = []
    let generation = 0
    const makeController = (env: NodeJS.ProcessEnv) => {
      const gen = ++generation
      const scopes = testScopeLauncher(env, l => log(`scope: ${l}`))
      const provider = satisfactoryServer(() => ctx)
      const inner = provider.onState!
      provider.onState = (p, st, c, d) => { if (gen !== generation) return; if (st === 'stopped' || st === 'crashed') running.delete(p.id); else running.add(p.id); inner(p, st, c, d) }
      const c = supervisedController(provider, () => ctx, {
        killTree: pid => { log(`KILL ${pid} (timeout)`); return platform.killTree(pid) },
        wrapLaunch: (name, launch) => scopes.wrap('satisfactory', name, launch),
        onEvent: (_id, e) => { if (gen !== generation) return; events.push({ e, at: Date.now() }); log(`event ${JSON.stringify(e)}`) },
        onState: (_id, st, d) => { if (gen !== generation) return; states.push({ s: st, at: Date.now() }); log(`state ${st}${d ? ` (${d})` : ''}`) },
        runDir: join(dataDir, 'run'),
        preStartDir: join(dataDir, 'prestart'),
        processPath: pid => processPath(pid),
      })
      controllerRef = c
      return c
    }
    setServerHooks(id => running.has(id), async (id) => { try { await apiFor(ctx, id).saveGame(stopSaveName(getServer(ctx, id).sessionName)); return true } catch { return false } })
    const waitFor = async (what: string, ok: () => boolean, ms: number) => {
      const end = Date.now() + ms
      while (!ok()) { if (Date.now() > end) throw new Error(`timed out waiting for ${what}`); await new Promise(r => setTimeout(r, 500)) }
    }

    let controller = makeController(process.env)
    let ourPid = 0
    try {
      // 3. start: detached, in a scope, API up, claimed, world made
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
      log(`3. pid ${pid}, exe ${await processPath(pid)}, mode ${(statSync(spec.exe).mode & 0o777).toString(8)}, session ${JSON.stringify(sessionOf(pid))}, unit ${unitOf(pid)}`)
      expect(sessionOf(pid)?.sid).toBe(pid)
      expect(await processPath(pid)).toBe(spec.exe)
      const unit = unitOf(pid)!
      expect(unit).toMatch(/^kestrels-nest-satisfactory-.*\.scope$/)
      log(`3. scope ${unit}: ${JSON.stringify(unitProps(unit, ['ActiveState', 'Before', 'After']))}`)
      await waitFor('running', () => states.some(x => x.s === 'running' || x.s === 'crashed'), 3 * 60_000)
      expect(states.some(x => x.s === 'crashed')).toBe(false)
      log(`3. running (API up) after ${secs(t)}`)
      await waitFor('ready (claimed, world made)', () => ['ready', 'problem'].includes(liveInfo(s.id)?.phase || ''), 3 * 60_000)
      log(`3. live after ${secs(t)}: ${JSON.stringify(liveInfo(s.id))}`)
      expect(liveInfo(s.id)?.phase).toBe('ready')
      expect(liveInfo(s.id)?.claimedNow).toBe(true)
      await waitFor('joinable (world map loaded)', () => events.some(x => x.e.kind === 'joinable'), 60_000)

      // 4. the claim: pinned to the log's fingerprint, the token works, a client without the
      //    join password and a different certificate are refused; listening on 127.0.0.1 only
      const pin = getServer(ctx, s.id).certPin
      log(`4. pin ${pin}, log fingerprint ${logFingerprints.get(s.id)}`)
      expect(pin).toBeTruthy()
      expect(pin).toBe(logFingerprints.get(s.id))
      expect(ctx.secrets!.get(tokenKeyOf(s.id))).toBeTruthy()
      const api = apiFor(ctx, s.id)
      expect(await api.verifyToken()).toBe(true)
      expect(await apiFor(ctx, s.id, { token: null }).passwordlessLogin('Client').then(() => 'got in', e => `refused: ${e.code}`)).toMatch(/^refused/)
      const wrongPin = createSatisfactoryApi({ transport: async (req) => {
        const { pinnedRequest } = await import('../../../../core/main/net/pinnedHttps')
        const r = await pinnedRequest('https://127.0.0.1:7777/api/v1', { method: 'POST', headers: req.headers, body: req.body, checkCert: () => 'not the pinned one' })
        return { status: r.status, headers: r.headers, body: r.body }
      } })
      await expect(wrongPin.healthCheck()).rejects.toMatchObject({ kind: 'certificate' })
      const st = await api.queryServerState()
      log(`4. state: ${JSON.stringify(st)}`)
      expect(st).toMatchObject({ isGameRunning: true, activeSessionName: s.sessionName, playerLimit: 6 })
      const ports = [bound(7777, 'tcp'), bound(7777, 'udp'), bound(8888, 'tcp')]
      log(`4. tcp 7777 ${JSON.stringify(ports[0])} udp 7777 ${JSON.stringify(ports[1])} tcp 8888 ${JSON.stringify(ports[2])}`)
      for (const p of ports) { expect(p.length).toBeGreaterThan(0); expect(p.every(x => x.addr.startsWith('127.0.0.1:'))).toBe(true) }

      // 5. a save through the API lands under $HOME (not XDG_CONFIG_HOME, not the real home)
      await api.saveGame(stopSaveName(s.sessionName))
      const w0 = worldOfServer(ctx, getServer(ctx, s.id))
      log(`5. saves: ${JSON.stringify(w0?.saves.map(x => x.file))}; home tree: ${tree(join(home, '.config')).filter(p => !p.includes('/Logs/')).slice(0, 30).join(', ')}; xdg: ${JSON.stringify(tree(join(ROOT, 'xdg-config-not-used')))}`)
      expect(w0?.saves.some(x => x.saveName === stopSaveName(s.sessionName))).toBe(true)
      expect(existsSync(join(saveRoot, 'server', `${stopSaveName(s.sessionName)}.sav`))).toBe(true)
      expect(existsSync(join(saveRoot, `ServerSettings.${s.port}.sav`))).toBe(true)

      // 6. reopening the app: a new controller adopts it from the run record
      controller = makeController(process.env)
      const adopted = await controller.adoptRunning()
      log(`6. adopted: ${JSON.stringify(adopted)}, state ${await controller.state(s.id)}`)
      expect(adopted).toEqual([s.id])
      expect(await controller.state(s.id)).toBe('running')

      // 7. graceful stop through the API (from the adopted controller): saved, not killed
      t = Date.now()
      const st1 = await controller.stop(s.id)
      log(`7. stop: ${JSON.stringify(st1)} after ${secs(t)}`)
      expect(st1).toMatchObject({ success: true, saved: true, killed: false })
      expect(alive(pid)).toBe(false)
      log(`7. scope after the stop: ${JSON.stringify(unitProps(unit, ['ActiveState']))}`)
      expect(unitProps(unit, ['ActiveState']).ActiveState).not.toBe('active')
      await waitFor('stop snapshot', () => snapshotList(ctx, s.id).some(m => m.reason === 'stop'), 60_000)
      log(`7. snapshots: ${snapshotList(ctx, s.id).map(m => `${m.reason}:${m.files} files`).join(', ')}; Game.ini after the stop: ${existsSync(installPaths(ctx, serverDir).gameIni) ? 'still there' : 'deleted by the server'}`)

      // 8. a mod with SML from ficsit.app, the LinuxServer build
      t = Date.now()
      const ch = await applyMods(ctx, getServer(ctx, s.id), [MOD], { onLine: l => log(`mods: ${l}`) })
      const ms = modState(ctx, getServer(ctx, s.id))
      log(`8. mods: ${JSON.stringify(ch)} after ${secs(t)}; installed: ${JSON.stringify(ms.installed)}`)
      expect(ch.added).toContain('SML')
      expect(ch.added).toContain(MOD)
      const modFiles = tree(installPaths(ctx, serverDir).modsDir, 3)
      log(`8. mods folder: ${modFiles.filter(p => /\.(so|uplugin|pak|smm)$/.test(p)).join(', ')}`)
      expect(modFiles.some(p => /\.so$/.test(p))).toBe(true)
      expect(modFiles.some(p => /\.dll$/i.test(p))).toBe(false)

      // 9. second start as a plain child (no systemd user manager): the stored token and pin,
      //    the same world, SML and the mod loaded
      controller = makeController(envWithoutUserManager())
      states.length = 0
      events.length = 0
      t = Date.now()
      expect((await controller.start(s.id)).success).toBe(true)
      const pid2 = controller.supervisor.handle(s.id)!.pid
      ourPid = pid2
      log(`9. pid ${pid2}, session ${JSON.stringify(sessionOf(pid2))}, unit ${unitOf(pid2)} (test process ${unitOf(process.pid)}, cgroup ${cgroupOf(pid2)})`)
      expect(cgroupOf(pid2)).toBe(cgroupOf(process.pid))
      await waitFor('running again', () => states.some(x => x.s === 'running' || x.s === 'crashed'), 3 * 60_000)
      await waitFor('ready again', () => ['ready', 'problem'].includes(liveInfo(s.id)?.phase || ''), 3 * 60_000)
      log(`9. live after ${secs(t)}: ${JSON.stringify(liveInfo(s.id))}`)
      expect(liveInfo(s.id)?.phase).toBe('ready')
      expect(liveInfo(s.id)?.claimedNow).toBeFalsy()
      const st2 = await apiFor(ctx, s.id).queryServerState()
      expect(st2.activeSessionName).toBe(s.sessionName)
      const lines = readFileSync(installPaths(ctx, serverDir).serverLog, 'utf-8').split(/\r?\n/).filter(l => /SatisfactoryModLoader|LogSML|Mod loaded|Loading mod|Easy/i.test(l)).slice(0, 12)
      log(`9. mod loader lines: ${lines.map(l => l.slice(0, 160)).join(' | ')}`)
      expect(lines.length).toBeGreaterThan(0)
      const st3 = await controller.stop(s.id)
      log(`9. stop: ${JSON.stringify(st3)}`)
      expect(st3).toMatchObject({ success: true, saved: true, killed: false })
      expect(alive(pid2)).toBe(false)

      // mods off again for later runs
      await applyMods(ctx, getServer(ctx, s.id), [])
      expect(modState(ctx, getServer(ctx, s.id)).installed).toEqual([])
    } finally {
      const left = await controller.state(s.id).catch(() => 'unknown')
      if (left !== 'stopped' && left !== 'crashed') log(`cleanup: stop ${JSON.stringify(await controller.stop(s.id).catch(e => String(e)))}`)
      if (ourPid && alive(ourPid) && /FactoryServer/.test(String(await processPath(ourPid)))) { log(`cleanup: killing ${ourPid}`); await platform.killTree(ourPid) }
      process.env.HOME = realHome
      if (realXdg === undefined) delete process.env.XDG_CONFIG_HOME
      else process.env.XDG_CONFIG_HOME = realXdg
    }
    writeFileSync(join(ROOT, 'home-tree-after.txt'), tree(home, 8).join('\n') + '\n')
    log('done')
  }, 30 * 60_000)
})
