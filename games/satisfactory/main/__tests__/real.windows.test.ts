// The real thing on Windows, run by hand (SteamCMD's update check on an installed server, then
// the server runs for a few minutes, twice, the second time with one small mod):
//
//   set KN_REAL_SATISFACTORY=C:\KNTest\satisfactory && npx vitest run games/satisfactory/main/__tests__/real.windows.test.ts
//
// Expects under that folder: server\ (an installed Satisfactory dedicated server) and steamcmd\.
// Everything the app writes goes under that folder, except the server's own saves: Satisfactory
// always writes those to %LOCALAPPDATA%\FactoryGame (docs/SATISFACTORY.md); the test lists what
// is there afterwards in manifest-after-real-test.txt. The server listens on 127.0.0.1 only
// (-multihome), ports 7777 (UDP game, TCP HTTPS API) and 8888 (TCP). Only the process this test
// started is stopped. Skipped unless KN_REAL_SATISFACTORY is set.
// KN_REAL_SATISFACTORY_MOD=<mod reference> also installs that mod (with SML) for the second run
// (used: Easy_Recipes, a small content mod with a WindowsServer build).

import { describe, it, expect, vi } from 'vitest'
import { appendFileSync, copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'fs'
import { join } from 'path'
import { createHash } from 'crypto'
import type { CoreContext, ServerEvent, ServerState } from '../../../../shared/games/types'

vi.mock('electron', () => ({ app: { getPath: () => process.env.KN_REAL_SATISFACTORY, getVersion: () => '0.1.0' }, shell: { openPath: async () => '' } }))

const ROOT = process.env.KN_REAL_SATISFACTORY || ''
const MOD = process.env.KN_REAL_SATISFACTORY_MOD || ''
const run = !!ROOT && process.platform === 'win32'
const log = (m: string) => { console.log(`[real] ${new Date().toISOString().slice(11, 19)} ${m}`); if (ROOT) appendFileSync(join(ROOT, 'real-test.log'), `${new Date().toISOString()} ${m}\n`) }
const sha = (p: string) => createHash('sha256').update(readFileSync(p)).digest('hex')
const secs = (t: number) => `${Math.round((Date.now() - t) / 100) / 10} s`

function manifest(dir: string): string[] {
  const out: string[] = []
  const walk = (d: string) => {
    for (const n of readdirSync(d)) {
      const p = join(d, n)
      const st = statSync(p)
      if (st.isDirectory()) { out.push(`${p}\\\tdir`); walk(p) } else out.push(`${p}\t${st.size}\t${st.mtime.toISOString()}`)
    }
  }
  if (existsSync(dir)) walk(dir)
  return out
}

describe.skipIf(!run)('Satisfactory on a real Windows machine', () => {
  it('update check, start, claim, new world, API settings, save, download and upload, graceful stop, ini edit, snapshot and restore, second start with a mod', async () => {
    const { installSteamServer, realSteamServerDeps } = await import('../../../../core/main/steam/steamServer')
    const { platform } = await import('../../../../core/main/platform/index')
    const { processPath } = await import('../../../../core/main/process/processPath')
    const { supervisedController } = await import('../../../../core/main/process/supervisedController')
    const { createSecretStore, secretsFile } = await import('../../../../core/main/security/secrets')
    const { writeConfigValues, readConfig } = await import('../../../../core/main/configs')
    const { satisfactoryGame } = await import('../../module')
    const { SATISFACTORY_SERVER_TEMPLATE } = await import('../../shared/serverTemplate')
    const { readSaveHeader } = await import('../../shared/saveHeader')
    const { stopSaveName, createSatisfactoryApi } = await import('../../shared/api')
    const { adminKeyOf, joinKeyOf, tokenKeyOf } = await import('../../shared/storedServer')
    const { ueKey } = await import('../../shared/ueIni')
    const { createServer, getServer } = await import('../store')
    const { satisfactoryServer, liveInfo } = await import('../server')
    const { apiFor, logFingerprints } = await import('../api')
    const { setServerHooks, snapshotList, takeSnapshot, restore, worldOfServer } = await import('../saves')
    const { satisfactoryConfigs } = await import('../configs')
    const { applyMods, modState, undoLastModChange } = await import('../mods')
    const { logFileOf, installPaths, saveRootOf } = await import('../paths')

    const dataDir = join(ROOT, 'data')
    mkdirSync(dataDir, { recursive: true })
    const ctx: CoreContext = {
      os: 'win32', dataDir, steamcmdDir: join(ROOT, 'steamcmd'),
      log: { info: log, warn: log, error: (m) => log(`ERROR ${m}`) },
      // the app keeps them with safeStorage; here a plain file under the test folder
      secrets: createSecretStore(secretsFile(dataDir), null),
    }
    const serverDir = join(ROOT, 'server')
    const saveRoot = saveRootOf(ctx)!
    log(`saves folder: ${saveRoot}; before: ${manifest(join(process.env.LOCALAPPDATA!, 'FactoryGame')).length} entries`)

    // 1. install / update check through the core's SteamCMD template (already installed: a quick check)
    let t = Date.now()
    const inst = await installSteamServer(SATISFACTORY_SERVER_TEMPLATE, 'win32', serverDir, realSteamServerDeps(ctx.steamcmdDir), { onLine: l => { if (/downloading|verifying|Success|ERROR|up to date/i.test(l)) log(`install: ${l}`) } })
    log(`1. install/update: ${JSON.stringify(inst)} after ${secs(t)}`)
    expect(inst.success).toBe(true)

    // 2. a server like the window makes it, run by the core's supervisor
    const running = new Set<string>()
    const provider = satisfactoryServer(() => ctx)
    const inner = provider.onState!
    provider.onState = (p, s, c, d) => { if (s === 'stopped' || s === 'crashed') running.delete(p.id); else running.add(p.id); inner(p, s, c, d) }
    const events: Array<{ e: ServerEvent; at: number }> = []
    const states: Array<{ s: ServerState; at: number }> = []
    const controller = supervisedController(provider, () => ctx, {
      killTree: pid => { log(`KILL ${pid} (timeout)`); return platform.killTree(pid) },
      onEvent: (_id, e) => { events.push({ e, at: Date.now() }); log(`event ${JSON.stringify(e)}`) },
      onState: (_id, s, d) => { states.push({ s, at: Date.now() }); log(`state ${s}${d ? ` (${d})` : ''}`) },
      runDir: join(dataDir, 'run'),
      preStartDir: join(dataDir, 'prestart'),
      processPath: pid => processPath(pid),
    })
    setServerHooks(id => running.has(id), async (id) => { try { await apiFor(ctx, id).saveGame(stopSaveName(getServer(ctx, id).sessionName)); return true } catch { return false } })
    const s = createServer(ctx, { name: 'KN Satisfactory Test', installDir: serverDir, port: 7777, reliablePort: 8888, bindAddress: '127.0.0.1', maxPlayers: 6, newGame: { startingLocation: 'Grass Fields', skipTutorial: true } })
    ctx.secrets!.getOrCreate(adminKeyOf(s.id), 20)
    ctx.secrets!.set(joinKeyOf(s.id), 'kn-join-pw')
    log(`2. server ${s.id}, world "${s.sessionName}"`)
    const waitFor = async (what: string, ok: () => boolean, ms: number) => {
      const end = Date.now() + ms
      while (!ok()) { if (Date.now() > end) throw new Error(`timed out waiting for ${what}`); await new Promise(r => setTimeout(r, 500)) }
    }
    const configDeps = { game: satisfactoryGame, provider: satisfactoryConfigs, ctx, allowedFolders: () => [], serverState: (id: string) => controller.state(id) }

    // whatever happens below, the server this test started is stopped (by the API, then its own PID)
    let ourPid: number | undefined
    try {
    t = Date.now()
    const r1 = await controller.start(s.id)
    log(`2. start: ${JSON.stringify(r1)}`)
    expect(r1.success).toBe(true)
    const pid1 = (controller.supervisor as any).handle(s.id)?.pid
    ourPid = pid1
    log(`2. pid ${pid1}`)
    await waitFor('running', () => states.some(x => x.s === 'running'), 3 * 60_000)
    log(`2. running (API up) after ${secs(t)}`)
    await waitFor('ready (claimed, world made)', () => ['ready', 'problem'].includes(liveInfo(s.id)?.phase || ''), 3 * 60_000)
    log(`2. live after ${secs(t)}: ${JSON.stringify(liveInfo(s.id))}`)
    expect(liveInfo(s.id)?.phase).toBe('ready')
    expect(liveInfo(s.id)?.claimedNow).toBe(true)
    expect(getServer(ctx, s.id).claimed).toBe(true)
    await waitFor('joinable (world map loaded, from the log file)', () => events.some(x => x.e.kind === 'joinable'), 30_000)

    // 3. the claim is real: the certificate is pinned to the fingerprint in the log, our token
    //    works, a wrong password doesn't, a client can't get in without the join password
    const pin = getServer(ctx, s.id).certPin
    log(`3. pin ${pin}, log fingerprint ${logFingerprints.get(s.id)}`)
    expect(pin).toBe(logFingerprints.get(s.id))
    const token = ctx.secrets!.get(tokenKeyOf(s.id))
    expect(token).toBeTruthy()
    const api = apiFor(ctx, s.id)
    for (const data of [undefined, {}]) {
      const probe = await api.call('VerifyAuthenticationToken', data).then(() => 'ok', e => `${e.code || e.kind}`)
      log(`3. VerifyAuthenticationToken with data ${JSON.stringify(data)}: ${probe}`)
    }
    expect(await api.verifyToken()).toBe(true)
    expect(await apiFor(ctx, s.id, { token: 'bm90IGEgdG9rZW4=' }).verifyToken().catch(() => 'threw')).not.toBe(true)
    await expect(apiFor(ctx, s.id, { token: null }).passwordLogin('Administrator', 'not-the-password')).rejects.toMatchObject({ kind: 'wrong-password' })
    const clientNoPw = await apiFor(ctx, s.id, { token: null }).passwordlessLogin('Client').then(() => 'got in', e => `refused: ${e.code}`)
    log(`3. passwordless client: ${clientNoPw}`)
    expect(clientNoPw).toMatch(/^refused/)
    const st = await api.queryServerState()
    log(`3. state: ${JSON.stringify(st)}`)
    expect(st).toMatchObject({ isGameRunning: true, activeSessionName: s.sessionName, playerLimit: 6, numConnectedPlayers: 0 })
    // a certificate that isn't the pinned one is refused before anything is sent
    const wrongPin = createSatisfactoryApi({ transport: async (req) => {
      const { pinnedRequest } = await import('../../../../core/main/net/pinnedHttps')
      const r = await pinnedRequest('https://127.0.0.1:7777/api/v1', { method: 'POST', headers: req.headers, body: req.body, checkCert: () => 'not the pinned one' })
      return { status: r.status, headers: r.headers, body: r.body }
    } })
    await expect(wrongPin.healthCheck()).rejects.toMatchObject({ kind: 'certificate' })

    // 4. options and game settings through the API
    await api.applyServerOptions({ 'FG.AutosaveInterval': '600.0', 'FG.DSAutoPause': 'True' })
    const opts = await api.getServerOptions()
    log(`4. options: ${JSON.stringify(opts)}`)
    expect(opts.serverOptions['FG.AutosaveInterval']).toBe('600.0')

    // 5. save, download it, upload it under another name (not loaded)
    await api.saveGame(stopSaveName(s.sessionName))
    const sessions = await api.enumerateSessions()
    log(`5. sessions: ${JSON.stringify(sessions.sessions.map(x => [x.sessionName, x.saveHeaders.map(h => h.saveName)]))}`)
    expect(sessions.sessions.some(x => x.sessionName === s.sessionName)).toBe(true)
    const bytes = await apiFor(ctx, s.id, { maxBytes: 512 * 1024 * 1024 }).downloadSaveGame(stopSaveName(s.sessionName))
    const head = readSaveHeader(bytes)
    log(`5. downloaded ${bytes.length} bytes, header ${JSON.stringify(head)}`)
    expect(head?.sessionName).toBe(s.sessionName)
    writeFileSync(join(ROOT, 'downloaded.sav'), bytes)
    await api.uploadSaveGame(`${s.sessionName}_uploaded`, bytes, { load: false })
    const after = await api.enumerateSessions()
    expect(after.sessions.find(x => x.sessionName === s.sessionName)?.saveHeaders.some(h => h.saveName === `${s.sessionName}_uploaded`)).toBe(true)
    log('5. upload seen by the server')

    // 6. ini files can't be saved while it runs
    const locked = await writeConfigValues(configDeps, 'engine', s.id, { [ueKey('/Script/FactoryGame.FGSaveSession', 'mNumRotatingAutosaves')]: 5 })
    log(`6. ini save while running: ${JSON.stringify(locked)}`)
    expect(locked.success).toBe(false)

    // 7. graceful stop: saved through the API, no kill
    t = Date.now()
    const st1 = await controller.stop(s.id)
    log(`7. stop: ${JSON.stringify(st1)} after ${secs(t)}`)
    expect(st1).toMatchObject({ success: true, saved: true, killed: false })
    expect(states.some(x => x.s === 'crashed')).toBe(false)
    let alive = true
    try { process.kill(pid1, 0) } catch { alive = false }
    expect(alive).toBe(false)
    const w1 = worldOfServer(ctx, getServer(ctx, s.id))
    log(`7. world: ${JSON.stringify(w1?.saves.map(x => x.file))}`)
    expect(w1?.saves.some(x => x.saveName === stopSaveName(s.sessionName))).toBe(true)

    // 8. ini edit while stopped, by the core's editor and our UE codec, on the server's real Engine.ini
    const doc = await readConfig(configDeps, 'engine', s.id)
    expect(doc.lockedReason).toBeFalsy()
    const saved = await writeConfigValues(configDeps, 'engine', s.id, { [ueKey('/Script/FactoryGame.FGSaveSession', 'mNumRotatingAutosaves')]: 5 })
    log(`8. ini save while stopped: ${JSON.stringify(saved)}`)
    expect(saved.success).toBe(true)
    const engine = readFileSync(installPaths(ctx, serverDir).engineIni, 'utf-8')
    expect(engine).toMatch(/\[\/Script\/FactoryGame\.FGSaveSession\][\r\n]+mNumRotatingAutosaves=5/)
    expect(engine.split(/\r?\n/)[0]).toMatch(/^;METADATA/)
    // the server deleted Game.ini when it stopped (the app writes MaxPlayers before every start)
    log(`8. Game.ini after the stop: ${existsSync(installPaths(ctx, serverDir).gameIni) ? 'still there' : 'deleted by the server'}`)

    // 9. snapshots: the one made at stop, then a "newer save" and a changed one; going back
    await waitFor('stop snapshot', () => snapshotList(ctx, s.id).some(m => m.reason === 'stop'), 60_000)
    const snap = snapshotList(ctx, s.id).find(m => m.reason === 'stop')!
    log(`9. snapshots: ${snapshotList(ctx, s.id).map(m => `${m.reason}:${m.files} files`).join(', ')}`)
    const stopFile = join(saveRoot, 'server', `${stopSaveName(s.sessionName)}.sav`)
    const good = sha(stopFile)
    const extra = join(saveRoot, 'server', `${s.sessionName}_autosave_9.sav`)
    copyFileSync(stopFile, extra)
    writeFileSync(stopFile, readFileSync(join(ROOT, 'downloaded.sav')).subarray(0, 4096))
    expect(sha(stopFile)).not.toBe(good)
    const rr = await restore(ctx, s.id, snap.id)
    log(`9. restore: ${JSON.stringify(rr)}`)
    expect(rr.success).toBe(true)
    expect(sha(stopFile)).toBe(good)
    expect(existsSync(extra)).toBe(false)
    expect(snapshotList(ctx, s.id).some(m => m.undo)).toBe(true)
    const manual = await takeSnapshot(ctx, s.id, 'manual', { manual: true })
    expect(manual?.files).toBeGreaterThan(0)

    // 10. a mod (with SML) from ficsit.app for the second run
    if (MOD) {
      t = Date.now()
      const ch = await applyMods(ctx, getServer(ctx, s.id), [MOD], { onLine: l => log(`mods: ${l}`) })
      log(`10. mods: ${JSON.stringify(ch)} after ${secs(t)}; installed: ${JSON.stringify(modState(ctx, getServer(ctx, s.id)).installed)}`)
      expect(ch.added).toContain('SML')
      expect(ch.added).toContain(MOD)
    }

    // 11. second start: the stored token and pin, the world loads again (not a new one)
    states.length = 0
    events.length = 0
    t = Date.now()
    const r2 = await controller.start(s.id)
    expect(r2.success).toBe(true)
    ourPid = (controller.supervisor as any).handle(s.id)?.pid
    await waitFor('running again', () => states.some(x => x.s === 'running'), 3 * 60_000)
    await waitFor('ready again', () => ['ready', 'problem'].includes(liveInfo(s.id)?.phase || ''), 3 * 60_000)
    log(`11. live after ${secs(t)}: ${JSON.stringify(liveInfo(s.id))}`)
    expect(liveInfo(s.id)?.phase).toBe('ready')
    expect(liveInfo(s.id)?.claimedNow).toBeFalsy()
    const st2 = await apiFor(ctx, s.id).queryServerState()
    log(`11. state: ${JSON.stringify(st2)}`)
    expect(st2.activeSessionName).toBe(s.sessionName)
    expect(st2.totalGameDuration).toBeGreaterThan(0)
    expect(st2.playerLimit).toBe(6)
    expect(readFileSync(installPaths(ctx, serverDir).gameIni, 'utf-8')).toMatch(/MaxPlayers=6/)
    if (MOD) {
      const lines = readFileSync(installPaths(ctx, serverDir).serverLog, 'utf-8').split(/\r?\n/).filter(l => /SatisfactoryModLoader|LogSML|Mod loaded|Loading mod/i.test(l)).slice(0, 12)
      log(`11. mod loader lines: ${lines.join(' | ')}`)
      expect(lines.length).toBeGreaterThan(0)
    }
    const st3 = await controller.stop(s.id)
    log(`11. stop: ${JSON.stringify(st3)}`)
    expect(st3).toMatchObject({ success: true, saved: true, killed: false })
    // what we put in Engine.ini survives the server writing it back
    expect(readFileSync(installPaths(ctx, serverDir).engineIni, 'utf-8')).toMatch(/mNumRotatingAutosaves=5/)

    // 12. mods off again, and undo of that works
    if (MOD) {
      await applyMods(ctx, getServer(ctx, s.id), [])
      expect(modState(ctx, getServer(ctx, s.id)).installed).toEqual([])
      await undoLastModChange(ctx, getServer(ctx, s.id))
      expect(modState(ctx, getServer(ctx, s.id)).installed.map(m => m.reference).sort()).toEqual([MOD, 'SML'].sort())
      await applyMods(ctx, getServer(ctx, s.id), [])
      log('12. mods removed, undo checked, removed again')
    }

    } finally {
      const left = await controller.state(s.id)
      if (left !== 'stopped' && left !== 'crashed') {
        log(`cleanup: stopping our server (state ${left})`)
        const r = await controller.stop(s.id).catch(e => ({ success: false, message: String(e) }))
        log(`cleanup: ${JSON.stringify(r)}`)
      }
      // only if that PID is still our server program (not a number reused by something else)
      if (ourPid && /FactoryServer/i.test(String(await processPath(ourPid).catch(() => '') || ''))) { log(`cleanup: killing our pid ${ourPid}`); await platform.killTree(ourPid) }
    }

    writeFileSync(join(ROOT, 'manifest-after-real-test.txt'), [`# %LOCALAPPDATA%\\FactoryGame after the real test, last stop ${new Date().toISOString()}`, ...manifest(join(process.env.LOCALAPPDATA!, 'FactoryGame'))].join('\n') + '\n')
    log(`done; app log ${logFileOf(ctx, s.id)}`)
  }, 30 * 60_000)
})
