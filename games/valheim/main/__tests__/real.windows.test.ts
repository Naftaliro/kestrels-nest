// The real thing on Windows, run by hand (it downloads SteamCMD, the ~2 GB Valheim server and
// mods from Thunderstore, and runs the server for a few minutes):
//
//   set GH_REAL_VALHEIM=C:\GHTest\valheim-app && npx vitest run games/valheim/main/__tests__/real.windows.test.ts
//
// Everything goes under that folder. The server always runs with -public 0. Only processes
// this test started are stopped. Skipped unless GH_REAL_VALHEIM is set.

import { describe, it, expect, vi } from 'vitest'
import { existsSync, mkdirSync, readFileSync, writeFileSync, appendFileSync } from 'fs'
import { join } from 'path'
import { createHash } from 'crypto'
import type { CoreContext, ServerEvent, ServerState } from '../../../../shared/games/types'

vi.mock('electron', () => ({ app: { getPath: () => process.env.GH_REAL_VALHEIM, getVersion: () => '0.1.0' } }))

const ROOT = process.env.GH_REAL_VALHEIM || ''
const run = !!ROOT && process.platform === 'win32'
const log = (m: string) => { console.log(`[real] ${new Date().toISOString().slice(11, 19)} ${m}`); if (ROOT) appendFileSync(join(ROOT, 'real-test.log'), `${new Date().toISOString()} ${m}\n`) }
const sha = (p: string) => createHash('sha256').update(readFileSync(p)).digest('hex')

describe.skipIf(!run)('Valheim on a real Windows machine', () => {
  it('installs, runs, stops gracefully with a save, snapshots, restores; runs modded; share code round trip', async () => {
    const { ensureSteamCmd, installApp } = await import('../../../../core/main/steam/steamcmd')
    const { platform } = await import('../../../../core/main/platform/index')
    const { processPath } = await import('../../../../core/main/process/processPath')
    const { supervisedController } = await import('../../../../core/main/process/supervisedController')
    const { createServer, updateServer, getServer, saveSettings } = await import('../store')
    const { valheimServer } = await import('../server')
    const { setRunningCheck, snapshotList, restore } = await import('../saves')
    const { saveDirOf, logFileOf, serverModsDir, profileDir, cacheDir } = await import('../paths')
    const { installMods, readSet, loaderState } = await import('../mods')
    const { IndexHost } = await import('../modIndex')
    const { inProcessIndex } = await import('../indexService')
    const { downloadPackage } = await import('../download')
    const { exportBundle, importBundle, compareWithHost } = await import('../share')
    const { encodeShareCode, decodeShareCode } = await import('../../../../shared/share/shareCode')
    const { userAgentFor } = await import('../../../../shared/brand')
    const { listSnapshots } = await import('../../../../core/main/backups/snapshots')
    const { snapshotsRoot } = await import('../paths')

    mkdirSync(ROOT, { recursive: true })
    const ctx: CoreContext = { os: 'win32', dataDir: join(ROOT, 'data'), steamcmdDir: join(ROOT, 'steamcmd'), log: { info: log, warn: log, error: (m) => log(`ERROR ${m}`) } }
    const serverDir = join(ROOT, 'server')

    // 1. SteamCMD and the server, through the app's own code (one retry after a self-update)
    let t = Date.now()
    const exe = await ensureSteamCmd(ctx.steamcmdDir)
    log(`SteamCMD ready at ${exe} (${Math.round((Date.now() - t) / 1000)} s)`)
    t = Date.now()
    let lines = 0
    const inst = await installApp(exe, 896660, serverDir, l => { lines++; if (/Success|ERROR|Update state|updated itself/i.test(l)) log(`steamcmd: ${l}`) })
    log(`install: ${JSON.stringify(inst)} after ${Math.round((Date.now() - t) / 1000)} s, ${lines} lines`)
    expect(inst.success).toBe(true)
    expect(existsSync(join(serverDir, 'valheim_server.exe'))).toBe(true)

    // 2. a server like the window makes it, run by the core's supervisor
    const running = new Set<string>()
    setRunningCheck(id => running.has(id))
    const provider = valheimServer(id => running.has(id))
    const inner = provider.onState!
    provider.onState = (p, s, c, d) => { if (s === 'stopped' || s === 'crashed') running.delete(p.id); else running.add(p.id); inner(p, s, c, d) }
    const events: Array<{ id: string; e: ServerEvent; at: number }> = []
    const states: Array<{ id: string; s: ServerState; at: number }> = []
    const controller = supervisedController(provider, () => ctx, {
      killTree: pid => platform.killTree(pid),
      onEvent: (id, e) => { events.push({ id, e, at: Date.now() }); log(`event ${id} ${JSON.stringify(e)}`) },
      onState: (id, s, d) => { states.push({ id, s, at: Date.now() }); log(`state ${id} ${s}${d ? ` (${d})` : ''}`) },
      runDir: join(ctx.dataDir, 'run'),
      processPath: pid => processPath(pid),
    })
    const s = createServer(ctx, { name: 'GH App Test', world: 'GHWorld', password: 'gh-test-pw', installDir: serverDir, port: 2496 })
    expect(s.crossplay).toBe(true)
    expect(s.public).toBe(false)
    const waitFor = async (what: string, ok: () => boolean, ms: number) => {
      const end = Date.now() + ms
      while (!ok()) { if (Date.now() > end) throw new Error(`timed out waiting for ${what}`); await new Promise(r => setTimeout(r, 1000)) }
    }

    const started = Date.now()
    const r1 = await controller.start(s.id)
    expect(r1).toEqual({ success: true })
    const pid = controller.supervisor.handle(s.id)?.pid
    log(`started pid ${pid}`)
    await waitFor('ready', () => events.some(x => x.id === s.id && x.e.kind === 'ready'), 6 * 60_000)
    log(`ready after ${Math.round((Date.now() - started) / 1000)} s`)
    await waitFor('joinable', () => events.some(x => x.id === s.id && x.e.kind === 'joinable'), 6 * 60_000)
    const joinable = events.find(x => x.e.kind === 'joinable')!
    log(`joinable after ${Math.round((joinable.at - started) / 1000)} s ${JSON.stringify(joinable.e)}`)
    // a moment for a join code when the first joinable was the Steam/world one
    await new Promise(r => setTimeout(r, 15_000))
    const code = events.find(x => x.e.kind === 'joinable' && 'joinCode' in x.e && x.e.joinCode)
    log(`join code: ${code ? JSON.stringify(code.e) : 'none seen'}`)

    // 3. graceful stop (Ctrl+C through the helper), the world saved, the stop snapshot
    const stopAt = Date.now()
    await controller.stop(s.id)
    log(`stopped after ${Math.round((Date.now() - stopAt) / 1000)} s`)
    expect(states.filter(x => x.id === s.id).map(x => x.s)).toContain('stopped')
    expect(states.some(x => x.s === 'crashed')).toBe(false)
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

    // 4. restore: break the world, go back, check it's the saved one, and the undo point exists
    const { readdirSync } = await import('fs')
    const dbName = readdirSync(world).filter(n => /\.db2$/.test(n)).sort().pop()!
    const db = join(world, dbName)
    const before = sha(db)
    writeFileSync(db, 'broken')
    const rr = await restore(ctx, s.id, snap.id)
    expect(rr.success).toBe(true)
    expect(sha(db)).toBe(before)
    expect(snapshotList(ctx, s.id).find(m => m.id === rr.undoId)).toMatchObject({ undo: true })
    log(`restored ${snap.id}; undo point ${rr.undoId}`)

    // 5. modded: the server's own mod set from Thunderstore (BepInEx in the set, starter files in the server folder)
    const ua = userAgentFor('0.1.0-test')
    const index = inProcessIndex(new IndexHost({ cacheDir: join(cacheDir(ctx), 'thunderstore'), userAgent: ua }))
    const fakeClient = join(ROOT, 'fake-client')
    mkdirSync(fakeClient, { recursive: true })
    writeFileSync(join(fakeClient, 'valheim.exe'), 'not really the game')
    saveSettings(ctx, { clientDir: fakeClient })
    const deps = {
      os: 'win32' as const,
      dirOf: (ref: { kind: 'client' | 'server'; id: string }) => (ref.kind === 'server' ? serverModsDir(ctx, ref.id) : profileDir(ctx, ref.id)),
      gameDirOf: (ref: { kind: 'client' | 'server'; id: string }) => (ref.kind === 'server' ? getServer(ctx, ref.id).installDir : fakeClient),
      index,
      download: (n: string, v: string) => downloadPackage(join(cacheDir(ctx), 'packages'), n, v, ua),
      undoDir: join(ctx.dataDir, 'undo'),
      onProgress: (m: string) => log(`mods: ${m}`),
    }
    t = Date.now()
    const st = await index.load()
    log(`Thunderstore index: ${st.packages} packages in ${Math.round((Date.now() - t) / 1000)} s; heap ${Math.round(process.memoryUsage().heapUsed / 1e6)} MB`)
    const res = await installMods(deps, { kind: 'server', id: s.id }, ['ValheimModding-Jotunn'], 'latest')
    log(`installed: ${res.installed.map(x => `${x.fullName}-${x.version}`).join(', ')}`)
    expect(loaderState(deps, { kind: 'server', id: s.id })).toMatchObject({ inSet: true, inGame: true })
    // sides as the window sets them for the share code below
    updateServer(ctx, s.id, { modded: true })
    const mstart = Date.now()
    expect(await controller.start(s.id)).toEqual({ success: true })
    await waitFor('modded joinable', () => events.some(x => x.id === s.id && x.at > mstart && x.e.kind === 'joinable'), 6 * 60_000)
    const modLog = readFileSync(logFileOf(ctx, s.id), 'utf-8')
    const bepLog = join(serverModsDir(ctx, s.id), 'BepInEx', 'LogOutput.log')
    const bep = existsSync(bepLog) ? readFileSync(bepLog, 'utf-8') : ''
    log(`modded joinable after ${Math.round((Date.now() - mstart) / 1000)} s; BepInEx log ${bep.length} chars; Jotunn loaded: ${/Jotunn/.test(bep) || /Jotunn/.test(modLog)}`)
    expect(/Jotunn/.test(bep) || /Jotunn/.test(modLog)).toBe(true)
    await controller.stop(s.id)
    expect(states.filter(x => x.at > mstart).map(x => x.s)).toContain('stopped')
    // the vanilla run after: the loader switched off by the command line
    expect(existsSync(join(serverDir, 'winhttp.dll'))).toBe(true)

    // 6. share code: host -> a code -> a friend's new profile (fake game folder)
    const bundle = await exportBundle(ctx, { profileId: s.id, address: '203.0.113.5', includePassword: true })
    const encoded = await encodeShareCode(bundle)
    log(`share code: ${encoded.length} chars, ${bundle.mods.length} mods`)
    const dec = await decodeShareCode(encoded)
    expect(dec.ok).toBe(true)
    const imp = await importBundle(ctx, deps, (dec as { ok: true; bundle: typeof bundle }).bundle)
    log(`import: ${JSON.stringify(imp)}`)
    expect(imp.success).toBe(true)
    const guest = readSet(profileDir(ctx, imp.profileId!))
    const host = readSet(serverModsDir(ctx, s.id))
    expect(guest.mods.map(m => `${m.fullName}-${m.version}`).sort()).toEqual(host.mods.map(m => `${m.fullName}-${m.version}`).sort())
    expect(guest.loader).toBe(host.loader)
    expect(compareWithHost(profileDir(ctx, imp.profileId!), (dec as { ok: true; bundle: typeof bundle }).bundle)).toEqual([])
    expect(existsSync(join(fakeClient, 'winhttp.dll'))).toBe(true)
    log('done')
  }, 60 * 60_000)
})
