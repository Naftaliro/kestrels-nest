// The real thing on Linux, run by hand (it downloads SteamCMD, the Linux Valheim server and
// mods from Thunderstore, and runs the server for a few minutes):
//
//   GH_REAL_VALHEIM=~/gh-test/servers/valheim npx vitest run games/valheim/main/__tests__/real.linux.test.ts
//
// The Linux twin of real.windows.test.ts: the same app code paths with ctx.os 'linux', plus what
// only Linux does: the server started detached (own session) with its output in a run file,
// SIGINT to stop it, adopting it again from its run record (as after "Keep running in
// background" and reopening the app), BepInEx through the doorstop env vars (LD_PRELOAD, no
// script) and the exec bit on the loader's .sh files. Everything goes under that folder. The
// server always runs with -public 0 on 127.0.0.1-reachable ports 2496-2498. Only processes this
// test started are stopped. Skipped unless GH_REAL_VALHEIM is set.

import { describe, it, expect, vi } from 'vitest'
import { existsSync, mkdirSync, readFileSync, writeFileSync, appendFileSync, statSync, readdirSync } from 'fs'
import { join } from 'path'
import { createHash } from 'crypto'
import type { CoreContext, ServerEvent, ServerState } from '../../../../shared/games/types'

vi.mock('electron', () => ({ app: { getPath: () => process.env.GH_REAL_VALHEIM, getVersion: () => '0.1.0' } }))

const ROOT = process.env.GH_REAL_VALHEIM || ''
const run = !!ROOT && process.platform === 'linux'
const log = (m: string) => { console.log(`[real] ${new Date().toISOString().slice(11, 19)} ${m}`); if (ROOT) appendFileSync(join(ROOT, 'real-test.txt'), `${new Date().toISOString()} ${m}\n`) }
const sha = (p: string) => createHash('sha256').update(readFileSync(p)).digest('hex')
const isExec = (p: string) => (statSync(p).mode & 0o111) === 0o111

describe.skipIf(!run)('Valheim on a real Linux machine', () => {
  it('installs, runs detached, stops with SIGINT and a save, adopts, snapshots, restores; runs modded via doorstop env', async () => {
    const { ensureSteamCmd, installApp } = await import('../../../../core/main/steam/steamcmd')
    const { platform } = await import('../../../../core/main/platform/index')
    const { processPath } = await import('../../../../core/main/process/processPath')
    const { supervisedController } = await import('../../../../core/main/process/supervisedController')
    const { createServer, updateServer, getServer, saveSettings } = await import('../store')
    const { valheimServer, launchFor } = await import('../server')
    const { setRunningCheck, snapshotList, restore } = await import('../saves')
    const { saveDirOf, logFileOf, serverModsDir, profileDir, cacheDir } = await import('../paths')
    const { installMods, loaderState } = await import('../mods')
    const { IndexHost } = await import('../modIndex')
    const { inProcessIndex } = await import('../indexService')
    const { downloadPackage } = await import('../download')
    const { userAgentFor } = await import('../../../../shared/brand')
    const { listSnapshots } = await import('../../../../core/main/backups/snapshots')
    const { snapshotsRoot } = await import('../paths')

    mkdirSync(ROOT, { recursive: true })
    const ctx: CoreContext = { os: 'linux', dataDir: join(ROOT, 'data'), steamcmdDir: join(ROOT, 'steamcmd'), log: { info: log, warn: log, error: (m) => log(`ERROR ${m}`) } }
    const serverDir = join(ROOT, 'server')

    // 1. SteamCMD (steamcmd.sh) and the Linux server, through the app's own code
    let t = Date.now()
    const exe = await ensureSteamCmd(ctx.steamcmdDir)
    log(`SteamCMD ready at ${exe} (${Math.round((Date.now() - t) / 1000)} s)`)
    t = Date.now()
    let lines = 0
    const inst = await installApp(exe, 896660, serverDir, l => { lines++; if (/Success|ERROR|updated itself/i.test(l)) log(`steamcmd: ${l}`) })
    log(`install: ${JSON.stringify(inst)} after ${Math.round((Date.now() - t) / 1000)} s, ${lines} lines`)
    expect(inst.success).toBe(true)
    expect(existsSync(join(serverDir, 'valheim_server.x86_64'))).toBe(true)
    expect(isExec(join(serverDir, 'valheim_server.x86_64'))).toBe(true)

    // 2. a server like the window makes it, run by the core's supervisor (detached on Linux)
    const running = new Set<string>()
    setRunningCheck(id => running.has(id))
    const events: Array<{ id: string; e: ServerEvent; at: number }> = []
    const states: Array<{ id: string; s: ServerState; at: number }> = []
    // each controller is one run of the app; an old one's late callbacks (its child handle
    // still sees the exit) are ignored, as they would be once that app had quit
    let generation = 0
    const makeController = () => {
      const gen = ++generation
      const provider = valheimServer(id => running.has(id))
      const inner = provider.onState!
      provider.onState = (p, s, c, d) => { if (gen !== generation) return; if (s === 'stopped' || s === 'crashed') running.delete(p.id); else running.add(p.id); inner(p, s, c, d) }
      return supervisedController(provider, () => ctx, {
        killTree: pid => platform.killTree(pid),
        onEvent: (id, e) => { if (gen !== generation) return; events.push({ id, e, at: Date.now() }); log(`event ${id} ${JSON.stringify(e)}`) },
        onState: (id, s, d) => { if (gen !== generation) return; states.push({ id, s, at: Date.now() }); log(`state ${id} ${s}${d ? ` (${d})` : ''}`) },
        runDir: join(ctx.dataDir, 'run'),
        processPath: pid => processPath(pid),
      })
    }
    let controller = makeController()
    const s = createServer(ctx, { name: 'GH Linux Test', world: 'GHWorld', password: 'gh-test-pw', installDir: serverDir, port: 2496 })
    expect(s.public).toBe(false)
    const spec = launchFor(ctx, s)
    log(`launch: ${spec.exe} ${spec.args.join(' ')} | LD_LIBRARY_PATH=${spec.env?.LD_LIBRARY_PATH} SteamAppId=${spec.env?.SteamAppId}`)
    expect(spec.stop).toEqual({ method: 'sigint' })
    const waitFor = async (what: string, ok: () => boolean, ms: number) => {
      const end = Date.now() + ms
      while (!ok()) { if (Date.now() > end) throw new Error(`timed out waiting for ${what}`); await new Promise(r => setTimeout(r, 1000)) }
    }

    const started = Date.now()
    const r1 = await controller.start(s.id)
    expect(r1).toEqual({ success: true })
    const pid = controller.supervisor.handle(s.id)?.pid
    log(`started pid ${pid}`)
    // detached: its own session (setsid), so a Ctrl+C in the app's terminal doesn't reach it
    const stat = readFileSync(`/proc/${pid}/stat`, 'utf-8').split(') ')[1].split(' ')
    log(`/proc stat: pgid ${stat[2]} sid ${stat[3]} (app pid ${process.pid})`)
    expect(Number(stat[3])).toBe(pid)
    expect(existsSync(join(ctx.dataDir, 'run', `${s.id}.json`))).toBe(true)
    await waitFor('ready', () => events.some(x => x.id === s.id && x.e.kind === 'ready'), 6 * 60_000)
    log(`ready after ${Math.round((Date.now() - started) / 1000)} s`)
    await waitFor('joinable', () => events.some(x => x.id === s.id && x.e.kind === 'joinable'), 6 * 60_000)
    const joinable = events.find(x => x.e.kind === 'joinable')!
    log(`joinable after ${Math.round((joinable.at - started) / 1000)} s ${JSON.stringify(joinable.e)}`)
    await new Promise(r => setTimeout(r, 15_000))
    const code = events.find(x => x.e.kind === 'joinable' && 'joinCode' in x.e && x.e.joinCode)
    log(`join code: ${code ? JSON.stringify(code.e) : 'none seen'}`)

    // 3. "keep running in background" + reopening the app: a new controller adopts it from the run record
    const exeOfPid = await processPath(pid!)
    log(`readlink /proc/${pid}/exe = ${exeOfPid}`)
    expect(controller.supervisor.runningServers()).toEqual([{ profileId: s.id, detachable: true }])
    controller = makeController()
    const adopted = await controller.adoptRunning()
    log(`adopted: ${JSON.stringify(adopted)}`)
    expect(adopted).toEqual([s.id])
    expect(await controller.state(s.id)).toBe('running')

    // 4. graceful stop: SIGINT, the world saved, the stop snapshot
    const stopAt = Date.now()
    const st = await controller.stop(s.id)
    log(`stopped after ${Math.round((Date.now() - stopAt) / 1000)} s: ${JSON.stringify(st)}`)
    expect(st).toMatchObject({ success: true, killed: false })
    expect(states.filter(x => x.id === s.id).map(x => x.s)).toContain('stopped')
    expect(states.some(x => x.s === 'crashed')).toBe(false)
    expect(existsSync(`/proc/${pid}`)).toBe(false)
    const logText = readFileSync(logFileOf(ctx, s.id), 'utf-8')
    const saveLine = logText.split(/\r?\n/).filter(l => /World saved|World save \(5\/5\) done/i.test(l))
    log(`save lines: ${saveLine.slice(-3).join(' | ')}`)
    expect(saveLine.length).toBeGreaterThan(0)
    expect(logText).toMatch(/OnApplicationQuit|Net scene destroyed|Shuting down|Shutting down/i)
    const world = join(saveDirOf(ctx, s), 'worlds_local', 'GHWorld')
    expect(existsSync(world)).toBe(true)
    await waitFor('stop snapshot', () => listSnapshots(snapshotsRoot(ctx, s.id)).some(m => m.reason === 'stop'), 60_000)
    const snap = snapshotList(ctx, s.id).find(m => m.reason === 'stop')!
    log(`snapshot ${snap.id}: ${snap.files} files, ${snap.sizeBytes} bytes`)

    // 5. restore
    const dbName = readdirSync(world).filter(n => /\.db2?$/.test(n)).sort().pop()!
    const db = join(world, dbName)
    const before = sha(db)
    writeFileSync(db, 'broken')
    const rr = await restore(ctx, s.id, snap.id)
    expect(rr.success).toBe(true)
    expect(sha(db)).toBe(before)
    log(`restored ${snap.id}; undo point ${rr.undoId}`)

    // 6. modded: the server's own mod set from Thunderstore, BepInEx through the doorstop env
    const ua = userAgentFor('0.1.0-test')
    const index = inProcessIndex(new IndexHost({ cacheDir: join(cacheDir(ctx), 'thunderstore'), userAgent: ua }))
    const fakeClient = join(ROOT, 'fake-client')
    mkdirSync(fakeClient, { recursive: true })
    writeFileSync(join(fakeClient, 'valheim.x86_64'), 'not really the game')
    saveSettings(ctx, { clientDir: fakeClient })
    const deps = {
      os: 'linux' as const,
      dirOf: (ref: { kind: 'client' | 'server'; id: string }) => (ref.kind === 'server' ? serverModsDir(ctx, ref.id) : profileDir(ctx, ref.id)),
      gameDirOf: (ref: { kind: 'client' | 'server'; id: string }) => (ref.kind === 'server' ? getServer(ctx, ref.id).installDir : fakeClient),
      index,
      download: (n: string, v: string) => downloadPackage(join(cacheDir(ctx), 'packages'), n, v, ua),
      undoDir: join(ctx.dataDir, 'undo'),
      onProgress: (m: string) => log(`mods: ${m}`),
    }
    t = Date.now()
    const ist = await index.load()
    log(`Thunderstore index: ${ist.packages} packages in ${Math.round((Date.now() - t) / 1000)} s`)
    const res = await installMods(deps, { kind: 'server', id: s.id }, ['ValheimModding-Jotunn'], 'latest')
    log(`installed: ${res.installed.map(x => `${x.fullName}-${x.version}`).join(', ')}`)
    expect(loaderState(deps, { kind: 'server', id: s.id })).toMatchObject({ inSet: true, inGame: true })
    // the loader's Linux starter files in the server folder, scripts made executable by the plan executor
    expect(existsSync(join(serverDir, 'doorstop_libs', 'libdoorstop_x64.so'))).toBe(true)
    const scripts = readdirSync(serverDir).filter(n => n.endsWith('.sh'))
    log(`.sh in server folder: ${scripts.map(n => `${n} ${(statSync(join(serverDir, n)).mode & 0o777).toString(8)}`).join(', ')}`)
    expect(existsSync(join(serverDir, 'winhttp.dll'))).toBe(false)
    updateServer(ctx, s.id, { modded: true })
    const mspec = launchFor(ctx, getServer(ctx, s.id))
    log(`modded env: ${['DOORSTOP_ENABLED', 'DOORSTOP_TARGET_ASSEMBLY', 'LD_PRELOAD', 'LD_LIBRARY_PATH'].map(k => `${k}=${mspec.env?.[k]}`).join(' ')}`)
    expect(mspec.env?.DOORSTOP_TARGET_ASSEMBLY).toBe(join(serverModsDir(ctx, s.id), 'BepInEx', 'core', 'BepInEx.Preloader.dll'))
    const mstart = Date.now()
    expect(await controller.start(s.id)).toEqual({ success: true })
    await waitFor('modded joinable', () => events.some(x => x.id === s.id && x.at > mstart && x.e.kind === 'joinable'), 6 * 60_000)
    const modLog = readFileSync(logFileOf(ctx, s.id), 'utf-8')
    const bepLog = join(serverModsDir(ctx, s.id), 'BepInEx', 'LogOutput.log')
    const bep = existsSync(bepLog) ? readFileSync(bepLog, 'utf-8') : ''
    log(`modded joinable after ${Math.round((Date.now() - mstart) / 1000)} s; BepInEx log ${bep.length} chars at ${bepLog}; Jotunn loaded: ${/Jotunn/.test(bep) || /Jotunn/.test(modLog)}`)
    expect(/Jotunn/.test(bep) || /Jotunn/.test(modLog)).toBe(true)
    const mst = await controller.stop(s.id)
    log(`modded stop: ${JSON.stringify(mst)}`)
    expect(states.filter(x => x.at > mstart).map(x => x.s)).toContain('stopped')
    expect(readFileSync(logFileOf(ctx, s.id), 'utf-8')).toMatch(/World saved|World save \(5\/5\) done/i)

    // the client profile side: start_game_bepinex.sh in the (fake) game folder, executable
    const cres = await installMods(deps, { kind: 'client', id: 'linux-test' }, ['ValheimModding-Jotunn'], 'latest').catch(e => ({ error: String(e) }))
    log(`client install: ${JSON.stringify(cres).slice(0, 300)}`)
    const gameSh = join(fakeClient, 'start_game_bepinex.sh')
    if (existsSync(gameSh)) { log(`start_game_bepinex.sh mode ${(statSync(gameSh).mode & 0o777).toString(8)}`); expect(isExec(gameSh)).toBe(true) }
    log('done')
  }, 60 * 60_000)
})
