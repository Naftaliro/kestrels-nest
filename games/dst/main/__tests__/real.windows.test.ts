// The real thing on Windows, run by hand (it runs SteamCMD's update check on the installed
// Don't Starve Together server, downloads one small Workshop mod, and runs both worlds):
//
//   set GH_REAL_DST=C:\KNTest\dst && npx vitest run games/dst/main/__tests__/real.windows.test.ts
//
// Expects under that folder: steamcmd\ (SteamCMD) and servers\dst\ (the dedicated server, where
// the app puts it next to SteamCMD; installed or updated by step 1). Everything it writes goes
// under that folder. The server is a home-network (offline) one that only listens on 127.0.0.1,
// on ports 10999 and 11000 (worlds), 10888 (the link between them), 27018 and 27019 (Steam);
// step 2 checks that nothing else is bound. Only the processes this test started are stopped.
// Workshop mod 356930882 ("Infinite Tent Uses", 6.6 KB, server-only) is the test mod.
// Skipped unless GH_REAL_DST is set.

import { describe, it, expect, vi } from 'vitest'
import { existsSync, mkdirSync, readdirSync, readFileSync, appendFileSync, rmSync } from 'fs'
import { join } from 'path'
import { execFileSync } from 'child_process'
import type { CoreContext, ServerEvent, ServerState } from '../../../../shared/games/types'

vi.mock('electron', () => ({ app: { getPath: () => process.env.GH_REAL_DST, getVersion: () => '0.1.0' }, shell: { openPath: async () => '', openExternal: async () => undefined } }))

const ROOT = process.env.GH_REAL_DST || ''
const run = !!ROOT && process.platform === 'win32'
const log = (m: string) => { console.log(`[real] ${new Date().toISOString().slice(11, 19)} ${m}`); if (ROOT) appendFileSync(join(ROOT, 'real-test.log'), `${new Date().toISOString()} ${m}\n`) }
const secs = (t: number) => `${Math.round((Date.now() - t) / 100) / 10} s`
const ALLOWED = new Set([10999, 11000, 10888, 27018, 27019])
const TEST_MOD = '356930882'

// UDP/TCP ports bound by these PIDs (local side), from netstat
function boundPorts(pids: number[]): number[] {
  const out = execFileSync('netstat', ['-ano'], { encoding: 'utf-8' })
  const ports = new Set<number>()
  for (const l of out.split(/\r?\n/)) {
    const m = /^\s*(TCP|UDP)\s+(\S+):(\d+)\s+(\S+)\s+(?:(LISTENING|\S+)\s+)?(\d+)\s*$/.exec(l)
    if (!m || !pids.includes(Number(m[6]))) continue
    if (m[1] === 'TCP' && m[5] !== 'LISTENING') continue
    ports.add(Number(m[3]))
  }
  return [...ports].sort((a, b) => a - b)
}

describe.skipIf(!run)("Don't Starve Together on a real Windows machine", () => {
  it('update check, Workshop mod, both worlds start and link, ports, graceful stop with a save, snapshot and restore, token checks', async () => {
    const { installSteamServer, realSteamServerDeps } = await import('../../../../core/main/steam/steamServer')
    const { platform } = await import('../../../../core/main/platform/index')
    const { processPath } = await import('../../../../core/main/process/processPath')
    const { supervisedController } = await import('../../../../core/main/process/supervisedController')
    const { createSecretStore, secretsFile } = await import('../../../../core/main/security/secrets')
    const { DST_SERVER_TEMPLATE } = await import('../../shared/serverTemplate')
    const { tokenKey } = await import('../../shared/token')
    const { createServer, getServer, updateServer } = await import('../store')
    const { dstServer, liveInfo, PROBLEM } = await import('../server')
    const { setServerHooks, snapshotList, takeSnapshot, restore } = await import('../saves')
    const { createClusterFiles, shardPath, tokenFilePath, worldExists } = await import('../files')
    const { addMods, modState } = await import('../mods')
    const { defaultInstallDir, logFileOf } = await import('../paths')

    const dataDir = join(ROOT, 'app-data')
    rmSync(dataDir, { recursive: true, force: true })
    mkdirSync(dataDir, { recursive: true })
    const ctx: CoreContext = {
      os: 'win32', dataDir, steamcmdDir: join(ROOT, 'steamcmd'),
      log: { info: log, warn: log, error: (m) => log(`ERROR ${m}`) },
      secrets: createSecretStore(secretsFile(dataDir), null),
    }
    const installDir = defaultInstallDir(ctx)
    expect(installDir).toBe(join(ROOT, 'servers', 'dst'))
    // the test mod from an earlier run goes, so this one really downloads it
    rmSync(join(installDir, 'mods', `workshop-${TEST_MOD}`), { recursive: true, force: true })

    // 1. install / update check through the core's SteamCMD template
    let t = Date.now()
    const inst = await installSteamServer(DST_SERVER_TEMPLATE, 'win32', installDir, realSteamServerDeps(ctx.steamcmdDir), { validate: false, onLine: l => { if (/downloading|verifying|Success|ERROR|up to date/i.test(l)) log(`install: ${l}`) } })
    log(`1. install/update: ${JSON.stringify(inst)} after ${secs(t)}`)
    expect(inst.success).toBe(true)

    // 2. a server like the window makes it (home network, caves on, this PC only)
    const running = new Set<string>()
    const notes: string[] = []
    const provider = dstServer(id => running.has(id), () => ctx, (_id, l) => { notes.push(l); log(`note: ${l}`) })
    const inner = provider.onState!
    provider.onState = (p, s, c, d) => { if (s === 'stopped' || s === 'crashed') running.delete(p.id); else running.add(p.id); inner(p, s, c, d) }
    const events: Array<{ e: ServerEvent; at: number }> = []
    const states: Array<{ s: ServerState; at: number; d?: string }> = []
    const controller = supervisedController(provider, () => ctx, {
      killTree: pid => platform.killTree(pid),
      onEvent: (_id, e) => { events.push({ e, at: Date.now() }); log(`event ${JSON.stringify(e)}`) },
      onState: (_id, s, d) => { states.push({ s, at: Date.now(), ...(d ? { d } : {}) }); log(`state ${s}${d ? ` (${d})` : ''}`) },
      runDir: join(dataDir, 'run'),
      preStartDir: join(dataDir, 'prestart'),
      processPath: pid => processPath(pid),
    })
    setServerHooks(id => running.has(id), async (id) => { const ok = await controller.command!(id, 'c_save()', 'master'); if (ok) await new Promise(r => setTimeout(r, 4000)); return ok })
    const waitFor = async (what: string, ok: () => boolean, ms: number) => {
      const end = Date.now() + ms
      while (!ok()) { if (Date.now() > end) throw new Error(`timed out waiting for ${what}`); await new Promise(r => setTimeout(r, 500)) }
    }
    const s0 = createServer(ctx, { name: 'GH DST Test', caves: true, access: 'home', localOnly: true, world: { playstyle: 'relaxed', settings: { world_size: 'small' } } })
    createClusterFiles(ctx, s0, { name: 'GH DST Test', maxPlayers: 4, pvp: false, caves: true, access: 'home', password: 'gh-join-pw' })
    log(`2. server ${s0.id}, ports ${JSON.stringify(s0.ports)}`)
    expect([s0.ports.master, s0.ports.caves, s0.ports.shard, s0.ports.steamMaster, s0.ports.steamCaves]).toEqual([10999, 11000, 10888, 27018, 27019])

    // 3. a Workshop mod by its link (Steam's keyless API), downloaded by SteamCMD before the start
    const added = await addMods(ctx, s0.id, `https://steamcommunity.com/sharedfiles/filedetails/?id=${TEST_MOD}`)
    log(`3. add mod: ${JSON.stringify(added)}`)
    expect(added.added).toEqual(['Infinite Tent Uses'])
    expect(modState(ctx, getServer(ctx, s0.id)).mods[0]).toMatchObject({ id: TEST_MOD, enabled: true, side: 'server' })

    // 4. start: both worlds load and link; the group is running only then
    t = Date.now()
    const r1 = await controller.start(s0.id)
    log(`4. start: ${JSON.stringify(r1)}`)
    expect(r1.success).toBe(true)
    await waitFor('running', () => states.some(x => x.s === 'running') || states.some(x => x.s === 'crashed'), 5 * 60_000)
    expect(states.some(x => x.s === 'crashed')).toBe(false)
    const live1 = liveInfo(s0.id)!
    log(`4. running after ${secs(t)}: ${JSON.stringify(live1)}`)
    expect(live1.ready).toEqual({ master: true, caves: true })
    expect(live1.linked).toBe(true)
    expect(notes.some(n => /Downloading 1 mod/.test(n))).toBe(true)
    const st = modState(ctx, getServer(ctx, s0.id)).mods[0]
    log(`4. mod after download: ${st.title} ${st.version} installed=${st.installed} side=${st.side}`)
    expect(st.installed).toBe(true)
    const masterLog = () => existsSync(logFileOf(ctx, s0.id, 'master')) ? readFileSync(logFileOf(ctx, s0.id, 'master'), 'utf-8') : ''
    const cavesLog = () => existsSync(logFileOf(ctx, s0.id, 'caves')) ? readFileSync(logFileOf(ctx, s0.id, 'caves'), 'utf-8') : ''
    await waitFor('logs written', () => masterLog().length > 0, 5000)
    expect(masterLog()).toMatch(new RegExp(`Loading mod: workshop-${TEST_MOD}`))
    expect(cavesLog()).toMatch(new RegExp(`Loading mod: workshop-${TEST_MOD}`))
    expect(masterLog()).toMatch(/LanOnly: true/)

    // 5. only the agreed ports, on this PC
    const pids = ['master', 'caves'].map(part => (controller as any).supervisor.handle(s0.id, part)?.pid).filter(Boolean) as number[]
    expect(pids.length).toBe(2)
    const ports = boundPorts(pids)
    log(`5. pids ${pids.join(',')} bound ${ports.join(',')}`)
    for (const p of ports) expect(ALLOWED.has(p) || p >= 49152).toBe(true)
    for (const p of ALLOWED) expect(ports).toContain(p)

    // 6. the console: a save through the surface
    const savesBefore = events.filter(x => x.e.kind === 'saved').length
    expect(await controller.command!(s0.id, 'c_save()', 'master')).toBe(true)
    await waitFor('save event', () => events.filter(x => x.e.kind === 'saved').length > savesBefore, 30_000)
    log('6. c_save() on the surface: saved')

    // 7. graceful stop: c_shutdown(true) on both, both save and exit, nothing killed
    t = Date.now()
    const st1 = await controller.stop(s0.id)
    log(`7. stop: ${JSON.stringify(st1)} after ${secs(t)}`)
    expect(st1.success).toBe(true)
    expect(st1.killed).toBeFalsy()
    expect(states[states.length - 1].s).toBe('stopped')
    expect(masterLog()).toMatch(/RemoteCommandInput: "c_shutdown\(true\)"/)
    expect(cavesLog()).toMatch(/RemoteCommandInput: "c_shutdown\(true\)"/)
    expect(cavesLog()).toMatch(/Serializing world/)
    expect(worldExists(ctx, getServer(ctx, s0.id), 'master') && worldExists(ctx, getServer(ctx, s0.id), 'caves')).toBe(true)
    const session = readdirSync(join(shardPath(ctx, getServer(ctx, s0.id), 'master'), 'save', 'session'))[0]
    log(`7. surface world ${session}`)

    // 8. snapshots: the one made at stop, a manual one, break the world, go back
    await waitFor('stop snapshot', () => snapshotList(ctx, s0.id).some(m => m.reason === 'stop'), 60_000)
    const manual = await takeSnapshot(ctx, s0.id, 'manual', { manual: true })
    expect(manual).toBeTruthy()
    log(`8. snapshots: ${snapshotList(ctx, s0.id).map(m => `${m.reason}:${m.files} files`).join(', ')}`)
    const snapFiles = readdirSync(join(ROOT, 'app-data', 'snapshots', s0.id, manual!.id, 'files'), { recursive: true }) as string[]
    expect(snapFiles.some(f => /cluster_token/.test(f))).toBe(false)
    expect(snapFiles.some(f => /Caves[\\/]save[\\/]session/.test(f))).toBe(true)
    rmSync(join(shardPath(ctx, getServer(ctx, s0.id), 'master'), 'save'), { recursive: true, force: true })
    expect(worldExists(ctx, getServer(ctx, s0.id))).toBe(false)
    const rr = await restore(ctx, s0.id, manual!.id)
    log(`8. restore: ${JSON.stringify(rr)}`)
    expect(rr.success).toBe(true)
    expect(readdirSync(join(shardPath(ctx, getServer(ctx, s0.id), 'master'), 'save', 'session'))).toContain(session)

    // 9. the restored world loads again (the same world, not a new one)
    states.length = 0
    t = Date.now()
    expect((await controller.start(s0.id)).success).toBe(true)
    await waitFor('running after restore', () => states.some(x => x.s === 'running') || states.some(x => x.s === 'crashed'), 5 * 60_000)
    expect(states.some(x => x.s === 'crashed')).toBe(false)
    log(`9. running again after ${secs(t)}`)
    expect(masterLog()).toMatch(new RegExp(`Loading world: session/${session}/`))
    const st2 = await controller.stop(s0.id)
    log(`9. stop: ${JSON.stringify(st2)}`)
    expect(st2.success && !st2.killed).toBe(true)

    // 10. online without a token: stopped before it starts, with the reason
    updateServer(ctx, s0.id, { access: 'internet' })
    const r3 = await controller.start(s0.id)
    log(`10. start without token: ${JSON.stringify({ success: r3.success, message: r3.message, problems: r3.problems?.map(p => p.id) })}`)
    expect(r3.success).toBe(false)
    expect(r3.problems?.map(p => p.id)).toContain(PROBLEM.token)

    // 11. a wrong token: Klei refuses it, the server says it won't start and hangs; the app
    // treats that line as a crash, closes both worlds, and removes the token file again
    ctx.secrets!.set(tokenKey(s0.id), 'pds-g^KU_notarealtoken^thisisnotvalidAAAAAAAAAAAAAAAA=')
    states.length = 0
    t = Date.now()
    const r4 = await controller.start(s0.id)
    expect(r4.success).toBe(true)
    expect(existsSync(tokenFilePath(ctx, getServer(ctx, s0.id)))).toBe(true)
    await waitFor('crashed', () => states.some(x => x.s === 'crashed' || x.s === 'stopped'), 3 * 60_000)
    await waitFor('settled', () => ['crashed', 'stopped'].includes(states[states.length - 1].s), 120_000)
    log(`11. wrong token: ${states.map(x => x.s + (x.d ? `(${x.d})` : '')).join(' > ')} after ${secs(t)}; problems ${JSON.stringify(liveInfo(s0.id)?.problems)}`)
    expect(states.some(x => x.s === 'crashed')).toBe(true)
    expect(liveInfo(s0.id)?.problems.join(' ')).toMatch(/token/i)
    expect(existsSync(tokenFilePath(ctx, getServer(ctx, s0.id)))).toBe(false)
    expect(await controller.state(s0.id)).not.toBe('running')
    // no process of ours left
    expect(pids.every(p => { try { process.kill(p, 0); return false } catch { return true } })).toBe(true)
  }, 30 * 60_000)
})
