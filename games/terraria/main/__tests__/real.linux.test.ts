// The real thing on Linux, run by hand (downloads both servers from their official sources, a
// small Workshop mod through SteamCMD, and runs each server for a few minutes):
//
//   GH_REAL_TERRARIA=~/kn-terraria-linux HOME=~/kn-terraria-linux/home npx vitest run games/terraria/main/__tests__/real.linux.test.ts
//
// The Linux twin of real.windows.test.ts, through the same app code with ctx.os 'linux', plus
// what only Linux does: the zip's Linux folder (TerrariaServer.bin.x86_64 started directly with
// MONO_IOMAP=all, not through the TerrariaServer script), the .NET 8.0.0 tar.gz unpacked with the
// system tar, the exec bits, each server in a systemd scope of its own when a user manager is
// there (piped child: the console is the only control), which encoding tModLoader's console
// reads on Linux (probed with both, then the app's default is checked against the answer), a
// client-less join (a real ConnectRequest packet to 127.0.0.1), and what SIGTERM and SIGINT do
// (the app never sends them: it stops with "exit"). Everything it writes goes under that folder
// (run it with HOME there too, so SteamCMD's ~/Steam and .NET's files stay in it). The servers
// listen on 127.0.0.1 only (-ip), on ports 7777 and 7778. Only processes this test started are
// stopped. Skipped unless GH_REAL_TERRARIA is set.

import { describe, it, expect, vi } from 'vitest'
import { existsSync, mkdirSync, readFileSync, appendFileSync, rmSync, writeFileSync, statSync, readdirSync } from 'fs'
import { join } from 'path'
import { createHash } from 'crypto'
import { execFileSync, spawn, type ChildProcess } from 'child_process'
import { connect } from 'net'
import type { CoreContext, ServerEvent, ServerState } from '../../../../shared/games/types'

vi.mock('electron', () => ({ app: { getPath: () => process.env.GH_REAL_TERRARIA, getVersion: () => '0.1.0' }, shell: { openPath: async () => '' } }))

const ROOT = process.env.GH_REAL_TERRARIA || ''
const run = !!ROOT && process.platform === 'linux'
const log = (m: string) => { console.log(`[real] ${new Date().toISOString().slice(11, 19)} ${m}`); if (ROOT) appendFileSync(join(ROOT, 'real-test.log'), `${new Date().toISOString()} ${m}\n`) }
const sha = (p: string) => createHash('sha256').update(readFileSync(p)).digest('hex')
const secs = (t: number) => `${Math.round((Date.now() - t) / 100) / 10} s`
const isExec = (p: string) => (statSync(p).mode & 0o111) === 0o111
const sleep = (ms: number) => new Promise(r => setTimeout(r, ms))

// A client's first packet (ConnectRequest, message 1: the version string "Terraria<release>"),
// and what the server sends back in the next 2 s, packet by packet (uint16 length, type, body):
// 2 kick (with its text), 3 your player slot, 37 password please, and whatever else it sends
type Packet = { type: number; text: string }
function joinProbe(port: number, version: string): Promise<Packet[] | null> {
  return new Promise(resolve => {
    const v = Buffer.from(version, 'utf-8')
    const body = Buffer.concat([Buffer.from([1, v.length]), v])
    const head = Buffer.alloc(2)
    head.writeUInt16LE(body.length + 2)
    let buf = Buffer.alloc(0)
    const got: Packet[] = []
    let settled = false
    const sock = connect(port, '127.0.0.1')
    const done = (r: Packet[] | null) => { if (settled) return; settled = true; sock.destroy(); resolve(r) }
    sock.on('connect', () => { sock.write(Buffer.concat([head, body])); setTimeout(() => done(got), 2000) })
    sock.on('data', d => {
      buf = Buffer.concat([buf, d])
      while (buf.length >= 3 && buf.readUInt16LE(0) >= 3 && buf.length >= buf.readUInt16LE(0)) {
        const len = buf.readUInt16LE(0)
        got.push({ type: buf[2], text: buf.subarray(3, len).toString('latin1').replace(/[^\x20-\x7e]/g, '.').slice(0, 80) })
        buf = buf.subarray(len)
      }
    })
    sock.on('close', () => done(got))
    sock.on('error', () => done(got.length ? got : null))
    setTimeout(() => done(got.length ? got : null), 10_000)
  })
}
const types = (p: Packet[] | null) => (p || []).map(x => x.type)

// a program run to its end (at most 60 s), its output given back
function execFileSyncSafe(exe: string, args: string[], cwd: string, env: NodeJS.ProcessEnv, done: (out: string) => void) {
  const c = spawn(exe, args, { cwd, env, stdio: ['ignore', 'pipe', 'pipe'] })
  let out = ''
  c.stdout!.on('data', d => { out += d })
  c.stderr!.on('data', d => { out += d })
  const t = setTimeout(() => c.kill('SIGKILL'), 60_000)
  c.on('exit', code => { clearTimeout(t); done(`exit ${code}: ${out}`) })
}

// every process whose command line mentions the test folder (ours only), but not this one
function strays(): Array<{ pid: number; cmd: string }> {
  const out: Array<{ pid: number; cmd: string }> = []
  for (const d of readdirSync('/proc').filter(n => /^\d+$/.test(n))) {
    const pid = Number(d)
    if (pid === process.pid) continue
    try {
      const cmd = readFileSync(`/proc/${d}/cmdline`, 'utf-8').split('\0').join(' ')
      if (cmd.includes(ROOT) && !/vitest/.test(cmd)) out.push({ pid, cmd: cmd.slice(0, 200) })
    } catch { /* gone */ }
  }
  return out
}

describe.skipIf(!run)('Terraria on a real Linux machine', () => {
  it('vanilla and tModLoader: Linux install, exec bits, ready in a scope, join packet, console (and its encoding), exit saves, signals, no strays', async () => {
    const { platform } = await import('../../../../core/main/platform/index')
    const { processPath } = await import('../../../../core/main/process/processPath')
    const { supervisedController } = await import('../../../../core/main/process/supervisedController')
    const { unitOf, unitProps, portsOf, alive, testScopeLauncher, parentOf } = await import('../../../../core/main/process/realLinux')
    const { createServer, getServer, patchServer } = await import('../store')
    const { terrariaServer, liveInfo, trackerOf, waitForSave, launchFor, prepare, checksFor, hasIcu } = await import('../server')
    const { setServerHooks, snapshotList, takeSnapshot, restore, planNewWorld } = await import('../saves')
    const { installTml, installVanilla, installState, realInstallDeps } = await import('../install')
    const { addWorkshopMods, serverModState } = await import('../mods')
    const { layoutOf } = await import('../../shared/storedServer')
    const { initialServerConfig } = await import('../../shared/configSchema')
    const { readWorldHeader } = await import('../../shared/worldFile')
    const { stdinEncodingOf } = await import('../../shared/launch')
    const { cleanLine, parseLine } = await import('../../shared/logParser')
    const { PROBLEM } = await import('../../shared/preStart')

    const base = join(ROOT, 'app')
    rmSync(base, { recursive: true, force: true })
    rmSync(join(ROOT, 'real-test.log'), { force: true })
    const dataDir = join(base, 'data')
    mkdirSync(dataDir, { recursive: true })
    const ctx: CoreContext = { os: 'linux', dataDir, steamcmdDir: join(ROOT, 'steamcmd'), log: { info: log, warn: log, error: (m) => log(`ERROR ${m}`) } }
    const deps = realInstallDeps('kestrels-nest-test/0.1')
    log(`HOME=${process.env.HOME} XDG_DATA_HOME=${process.env.XDG_DATA_HOME ?? '(unset)'} XDG_RUNTIME_DIR=${process.env.XDG_RUNTIME_DIR ?? '(unset)'}`)

    const running = new Set<string>()
    const provider = terrariaServer(id => running.has(id), () => ctx)
    const inner = provider.onState!
    provider.onState = (p, s, c, d) => { if (s === 'stopped' || s === 'crashed') running.delete(p.id); else running.add(p.id); inner(p, s, c, d) }
    const events: Array<{ id: string; e: ServerEvent; at: number }> = []
    const states: Array<{ id: string; s: ServerState; at: number }> = []
    // the app runs each server in a systemd scope of its own when there's a user manager
    const scopes = testScopeLauncher(process.env, l => log(`scope: ${l}`))
    const controller = supervisedController(provider, () => ctx, {
      killTree: pid => { log(`KILL ${pid}`); return platform.killTree(pid) },
      wrapLaunch: (name, launch) => scopes.wrap('terraria', name, launch),
      onEvent: (id, e) => { events.push({ id, e, at: Date.now() }); log(`event ${id} ${JSON.stringify(e)}`) },
      onState: (id, s, d) => { states.push({ id, s, at: Date.now() }); log(`state ${id} ${s}${d ? ` (${d})` : ''}`) },
      runDir: join(dataDir, 'run'),
      preStartDir: join(dataDir, 'prestart'),
      processPath: pid => processPath(pid),
    })
    const command = async (id: string, line: string) => (await controller.command?.(id, line)) ?? false
    setServerHooks(id => running.has(id), async (id) => { const before = trackerOf(id)?.saves ?? 0; return (await command(id, 'save')) && waitForSave(id, before, 60_000) })
    const waitFor = async (what: string, ok: () => boolean, ms: number) => {
      const end = Date.now() + ms
      while (Date.now() < end) { if (ok()) return; await sleep(250) }
      throw new Error(`timed out waiting for ${what}`)
    }
    const logOf = (id: string) => { const f = join(dataDir, 'servers', id, 'logs', 'server.log'); return existsSync(f) ? readFileSync(f, 'utf-8') : '' }
    const ours = new Set<number>()
    const probes = new Set<ChildProcess>()

    const make = (variant: 'vanilla' | 'tmodloader', port: number, world: Parameters<typeof planNewWorld>[2]) => {
      let s = createServer(ctx, { name: `KN ${variant}`, variant, installDir: join(base, 'servers', variant), port, players: 4, extraArgs: ['-ip', '127.0.0.1'] })
      const l = layoutOf('linux', s)
      mkdirSync(l.worldsDir, { recursive: true })
      writeFileSync(l.configFile, initialServerConfig({ variant, motd: 'kn test', password: '' }))
      s = planNewWorld(ctx, s, world)
      return s
    }

    // start through the supervisor (in its scope), wait for "Server started"
    async function startReady(id: string, label: string): Promise<number> {
      states.length = 0
      const t = Date.now()
      const r = await controller.start(id)
      log(`${label}: start ${JSON.stringify(r)}`)
      expect(r.success).toBe(true)
      const pid = controller.supervisor.handle(id)!.pid
      ours.add(pid)
      await waitFor(`${label} ready`, () => !!liveInfo(id)?.ready || states.some(x => x.s === 'crashed'), 5 * 60_000)
      expect(states.some(x => x.s === 'crashed')).toBe(false)
      log(`${label}: ready after ${secs(t)}, version ${liveInfo(id)?.version}, pid ${pid}`)
      return pid
    }

    async function stopApp(id: string, label: string, pid: number) {
      const t = Date.now()
      const st = await controller.stop(id)
      log(`${label}: stop ${JSON.stringify(st)} after ${secs(t)}`)
      expect(st.success).toBe(true)
      expect(st.killed).toBeFalsy()
      await waitFor(`${label} stopped`, () => states.some(x => x.id === id && x.s === 'stopped'), 60_000)
      expect(alive(pid)).toBe(false)
    }

    // what a signal alone does (the app never sends one): exit state, world rewritten or not
    async function signalCheck(id: string, sig: 'SIGTERM' | 'SIGINT', worldPath: string): Promise<string> {
      const pid = await startReady(id, `signal ${sig}`)
      await sleep(3000)
      const before = statSync(worldPath).mtimeMs
      const savesBefore = trackerOf(id)?.saves ?? 0
      const at = Date.now()
      process.kill(pid, sig)
      await waitFor(`exit after ${sig}`, () => states.some(x => x.s === 'crashed' || x.s === 'stopped'), 60_000).catch(e => log(`   ${sig}: ${e}`))
      const end = states.find(x => x.s === 'crashed' || x.s === 'stopped')
      const tail = logOf(id).split(/\r?\n/).filter(Boolean).slice(-4).join(' | ')
      const rewritten = statSync(worldPath).mtimeMs > before
      const r = `${sig}: ${end ? `${end.s} after ${Math.round((end.at - at) / 100) / 10} s` : 'still running'}; world rewritten: ${rewritten}; save lines: ${(trackerOf(id)?.saves ?? 0) - savesBefore}; log tail: ${tail}`
      log(`   ${r}`)
      if (!end) { await controller.stop(id) }
      await waitFor('gone', () => !alive(pid), 30_000)
      return r
    }

    try {
      // ── vanilla ──
      let t = Date.now()
      const v = make('vanilla', 7777, { name: 'KN Vanilla', size: 'small', difficulty: 'expert', evil: 'crimson', seed: '555' })
      const iv = await installVanilla('linux', v, deps, l => { if (!/Downloading/.test(l) || /100%/.test(l)) log(`vanilla install: ${l}`) })
      log(`1. vanilla install ${JSON.stringify(iv)} after ${secs(t)}`)
      expect(iv.success).toBe(true)
      const vst = installState('linux', getServer(ctx, v.id))
      expect(vst.installed).toBe(true)
      expect(vst.record).toMatchObject({ source: 'terraria.org' })
      expect(vst.record?.portable).toBeUndefined()
      const vl = layoutOf('linux', getServer(ctx, v.id))
      const bin = join(vl.programDir, 'TerrariaServer.bin.x86_64')
      const script = join(vl.programDir, 'TerrariaServer')
      log(`   program folder: ${readdirSync(vl.programDir).join(', ')}`)
      log(`   modes: bin ${(statSync(bin).mode & 0o777).toString(8)}, script ${existsSync(script) ? (statSync(script).mode & 0o777).toString(8) : 'missing'}`)
      expect(isExec(bin)).toBe(true)
      expect(existsSync(join(vl.programDir, 'portable'))).toBe(false)
      if (existsSync(script)) log(`   TerrariaServer script: ${readFileSync(script, 'utf-8').split('\n').filter(x => x.trim() && !x.startsWith('#')).join(' ; ')}`)
      const ldd = execFileSync('ldd', [bin], { encoding: 'utf-8' })
      log(`   ldd: ${ldd.split('\n').map(x => x.trim().replace(/ \(0x[0-9a-f]+\)/, '')).filter(Boolean).join(' | ')}`)
      expect(ldd).not.toMatch(/not found/)
      // does the bundled Mono read MONO_IOMAP at all (the name in the binary)?
      const binBytes = readFileSync(bin)
      log(`   "MONO_IOMAP" in the binary: ${binBytes.includes('MONO_IOMAP')}; IOMAP removal note: ${binBytes.includes('IOMAP feature has been removed') || binBytes.includes('MONO_IOMAP is deprecated')}`)
      const monoVer = binBytes.toString('latin1').match(/\b(?:Mono JIT compiler version|mono_version)[^\0]{0,40}|\b6\.\d+\.\d+\.\d+ \([^)]{0,40}\)/)
      log(`   Mono version string: ${monoVer ? monoVer[0] : 'not found'}`)
      const others = readdirSync(vl.programDir).filter(n => /\.so(\.|$)/.test(n))
      log(`   .so files: ${others.join(', ') || 'none'}`)

      // no XNA question on Linux, no portable fix
      const checks = await controller.preStartChecks!(v.id)
      log(`2. vanilla checks: ${JSON.stringify(checks.map(c => c.id))}`)
      expect(checks).toEqual([])
      expect(checksFor(ctx, getServer(ctx, v.id), () => false).some(c => c.id === 'needs-xna')).toBe(false)
      const vspec = launchFor(ctx, getServer(ctx, v.id))
      log(`   launch: ${vspec.exe} ${vspec.args.join(' ')} | cwd ${vspec.cwd} | env ${JSON.stringify(vspec.env)} | stdin ${vspec.stdinEncoding ?? 'utf8'}`)
      expect(vspec.exe).toBe(bin)
      expect(vspec.env).toEqual({ MONO_IOMAP: 'all' })
      expect(vspec.args).not.toContain('-nogns')

      // 3. first start makes the world; scope, ports, join packet, console, save, stop
      const vpid = await startReady(v.id, '3. vanilla first start (makes the world)')
      for (let i = 0; i < 40 && (await processPath(vpid)) !== bin; i++) await sleep(50)
      log(`   exe ${await processPath(vpid)}, parent ${parentOf(vpid)} (test ${process.pid}), unit ${unitOf(vpid)}`)
      expect(await processPath(vpid)).toBe(bin)
      if (process.env.XDG_RUNTIME_DIR) expect(unitOf(vpid)).toMatch(/^kestrels-nest-terraria-.*\.scope$/)
      const vunit = unitOf(vpid)
      const vports = portsOf([vpid])
      log(`   bound: ${vports.map(p => `${p.proto} ${p.addr}`).join(', ')}`)
      expect(vports.some(p => p.proto === 'tcp' && p.addr === '127.0.0.1:7777')).toBe(true)
      for (const p of vports.filter(x => x.proto === 'tcp')) expect(p.addr.startsWith('127.0.0.1:')).toBe(true)
      const vh = readWorldHeader(new Uint8Array(readFileSync(vl.worldPath)))
      log(`   world: ${JSON.stringify(vh)}`)
      expect(vh).toMatchObject({ name: 'KN Vanilla', size: 'small', difficulty: 'expert', seed: '555' })
      const vjoin = await joinProbe(7777, `Terraria${vh!.version}`)
      log(`   join packet (Terraria${vh!.version}): ${JSON.stringify(vjoin)}`)
      // the same version: a player slot (3); an old one: a kick (2)
      expect(types(vjoin)).toContain(3)
      await waitFor('connecting line', () => /127\.0\.0\.1:\d+ is connecting\.\.\./.test(logOf(v.id)), 10_000)
      const wrong = await joinProbe(7777, 'Terraria1')
      log(`   join packet (Terraria1): ${JSON.stringify(wrong)}`)
      expect(types(wrong)).toContain(2)
      expect(await command(v.id, 'say hello from the app')).toBe(true)
      expect(await command(v.id, 'playing')).toBe(true)
      await waitFor('console answers', () => /No players connected\./.test(logOf(v.id)) && /<Server> hello from the app/.test(logOf(v.id)), 15_000)
      const snap = await takeSnapshot(ctx, v.id, 'manual', { manual: true })
      log(`   snapshot while running (save first): ${snap?.id} (${snap?.files} files)`)
      expect(snap).toBeTruthy()
      const iomap = logOf(v.id).split(/\r?\n/).filter(x => /IOMAP/i.test(x))
      log(`   IOMAP lines in the output: ${iomap.length ? iomap.join(' | ') : 'none'}`)
      const vmt = statSync(vl.worldPath).mtimeMs
      await stopApp(v.id, '   vanilla', vpid)
      expect(statSync(vl.worldPath).mtimeMs).toBeGreaterThan(vmt)
      expect(logOf(v.id)).toMatch(/Saving before exit/)
      if (vunit) { const st = unitProps(vunit, ['ActiveState']).ActiveState; log(`   scope after stop: ${st || '(gone)'}`); expect(st).not.toBe('active') }
      expect(getServer(ctx, v.id).newWorld).toBeUndefined()
      await waitFor('vanilla stop snapshot', () => snapshotList(ctx, v.id).some(m => m.reason === 'stop'), 60_000)

      // 4. second start loads it; restore of the stop snapshot
      const stopSnap = snapshotList(ctx, v.id).find(m => m.reason === 'stop')!
      const before = sha(vl.worldPath)
      const vpid2 = await startReady(v.id, '4. vanilla second start (loads it)')
      await stopApp(v.id, '   vanilla', vpid2)
      expect(logOf(v.id)).not.toMatch(/Creating world/)
      expect(logOf(v.id)).toMatch(/Loading world data/i)
      const rr = await restore(ctx, v.id, stopSnap.id)
      log(`5. vanilla restore ${JSON.stringify(rr)}`)
      expect(rr.success).toBe(true)
      expect(sha(vl.worldPath)).toBe(before)

      // 6. without MONO_IOMAP: the binary straight from a plain spawn, the same arguments
      {
        const spec = launchFor(ctx, getServer(ctx, v.id))
        const env = { ...process.env }
        delete env.MONO_IOMAP
        const out: string[] = []
        const child = spawn(spec.exe, spec.args, { cwd: spec.cwd, env, stdio: ['pipe', 'pipe', 'pipe'] })
        probes.add(child)
        ours.add(child.pid!)
        const exited = new Promise<number | null>(r => child.once('exit', c => r(c)))
        for (const s of [child.stdout!, child.stderr!]) s.on('data', (d: Buffer) => out.push(...d.toString('utf-8').split(/\r?\n/).map(cleanLine).filter(Boolean)))
        const tt = Date.now()
        await waitFor('ready without MONO_IOMAP', () => out.some(x => x === 'Server started'), 120_000)
        log(`6. without MONO_IOMAP: ready after ${secs(tt)}`)
        child.stdin!.write('exit\n')
        const code = await Promise.race([exited, sleep(60_000).then(() => 'timeout' as const)])
        log(`   exit -> ${code}; lines: ${out.filter(x => /Saving|IOMAP|rror|xception/i.test(x)).slice(0, 6).join(' | ')}`)
        expect(code).toBe(0)
        probes.delete(child)
      }

      // 7. signals
      const vsig = [await signalCheck(v.id, 'SIGTERM', vl.worldPath), await signalCheck(v.id, 'SIGINT', vl.worldPath)]

      // ── tModLoader ──
      t = Date.now()
      const m = make('tmodloader', 7778, { name: 'KN Modded', size: 'small', difficulty: 'classic', evil: 'corruption' })
      const it2 = await installTml('linux', m, deps, l => { if (!/Downloading/.test(l) || /100%/.test(l)) log(`tml install: ${l}`) }, join(dataDir, 'downloads'))
      log(`8. tModLoader install ${JSON.stringify(it2)} after ${secs(t)}`)
      expect(it2.success).toBe(true)
      expect(installState('linux', getServer(ctx, m.id)).record).toMatchObject({ source: 'github', dotnet: '8.0.0' })
      const ml = layoutOf('linux', getServer(ctx, m.id))
      const dotnet = join(ml.programDir, 'dotnet', 'dotnet')
      log(`   dotnet mode ${(statSync(dotnet).mode & 0o777).toString(8)}; runtimes: ${execFileSync(dotnet, ['--list-runtimes'], { encoding: 'utf-8' }).trim()}`)
      expect(isExec(dotnet)).toBe(true)
      expect(existsSync(join(dataDir, 'downloads', 'dotnet-8.0.0.tar.gz'))).toBe(false)
      const shs = readdirSync(ml.programDir).filter(n => n.endsWith('.sh'))
      log(`   .sh in the program folder: ${shs.map(n => `${n} ${(statSync(join(ml.programDir, n)).mode & 0o777).toString(8)}`).join(', ')}`)

      t = Date.now()
      const add = await addWorkshopMods(ctx, getServer(ctx, m.id), ['2565540604'], l => log(`workshop: ${l}`))
      log(`9. Workshop add ${JSON.stringify(add)} after ${secs(t)}`)
      expect(add.success).toBe(true)
      expect(serverModState(ctx, getServer(ctx, m.id)).mods).toEqual([expect.objectContaining({ name: 'AutoTrash', enabled: true, workshopId: '2565540604' })])

      // 9b. ICU: .NET stops at once without it; a system without it gets the check and our fix
      const icu = hasIcu()
      const mchecks = await controller.preStartChecks!(m.id)
      log(`9b. ICU on this system: ${icu}; checks: ${JSON.stringify(mchecks.map(c => [c.id, c.command]))}`)
      if (!icu) {
        expect(mchecks.map(c => c.id)).toEqual([PROBLEM.needsIcu])
        const refused = await controller.start(m.id)
        log(`   start without the fix: ${JSON.stringify({ success: refused.success, problems: refused.problems?.map(p => p.id) })}`)
        expect(refused.success).toBe(false)
        // what happens without the fix: the process stops at once, and the app reads why
        const raw = launchFor(ctx, getServer(ctx, m.id))
        const plain = await new Promise<string>(res => execFileSyncSafe(raw.exe, raw.args, raw.cwd, { ...process.env, ...(raw.env || {}) }, res))
        log(`   started anyway (no fix): ${plain.split(/\r?\n/)[0].slice(0, 200)}`)
        const icuLine = (plain.split(/\r?\n/).find(x => /ICU/.test(x)) || '').replace(/^exit \S+: /, '')
        expect(icuLine).toMatch(/Couldn't find a valid ICU package/)
        log(`   the app reads it as: ${JSON.stringify(parseLine(icuLine))}`)
        expect(parseLine(icuLine)).toEqual([expect.objectContaining({ kind: 'problem', fatal: true })])
        const fx = await controller.fixPreStart!(m.id, PROBLEM.needsIcu)
        log(`   fix: ${JSON.stringify(fx)}`)
        expect(fx.success).toBe(true)
        expect(getServer(ctx, m.id).noIcu).toBe(true)
        expect(launchFor(ctx, getServer(ctx, m.id)).env).toMatchObject({ DOTNET_SYSTEM_GLOBALIZATION_INVARIANT: '1', DOTNET_SYSTEM_GLOBALIZATION_PREDEFINED_CULTURES_ONLY: '0' })
      }
      expect(await controller.preStartChecks!(m.id)).toEqual([])

      // 10. which encoding the console reads: a plain spawn of the app's command line (it makes
      //     the world), "playing" in UTF-8, then in UTF-16LE; the answer to each is looked for
      const mspec = launchFor(ctx, getServer(ctx, m.id))
      log(`10. launch: ${mspec.exe} ${mspec.args.join(' ')} | cwd ${mspec.cwd} | env ${JSON.stringify(mspec.env)} | app stdin ${mspec.stdinEncoding ?? 'utf8'}`)
      prepare(ctx, getServer(ctx, m.id))
      let works: { utf8: boolean; utf16le: boolean } = { utf8: false, utf16le: false }
      {
        const out: string[] = []
        const child = spawn(mspec.exe, mspec.args, { cwd: mspec.cwd, env: { ...process.env, ...(mspec.env || {}) }, stdio: ['pipe', 'pipe', 'pipe'] })
        probes.add(child)
        ours.add(child.pid!)
        const exited = new Promise<number | null>(r => child.once('exit', c => r(c)))
        for (const s of [child.stdout!, child.stderr!]) s.on('data', (d: Buffer) => out.push(...d.toString('utf-8').split(/\r?\n/).map(cleanLine).filter(Boolean)))
        let gone = false
        void exited.then(c => { gone = true; log(`   probe exited with ${c}`) })
        const tt = Date.now()
        await waitFor('tModLoader ready (probe)', () => out.some(x => x === 'Server started') || gone, 5 * 60_000)
        if (gone) log(`   probe output: ${out.slice(0, 15).join(' | ')}`)
        expect(gone).toBe(false)
        log(`   probe ready after ${secs(tt)}`)
        const answered = async () => { const n = out.filter(x => /^No players connected\.$/.test(x)).length; const end = Date.now() + 8000; while (Date.now() < end) { if (out.filter(x => /^No players connected\.$/.test(x)).length > n) return true; await sleep(200) } return false }
        let p = answered(); child.stdin!.write(Buffer.from('playing\n', 'utf-8')); works.utf8 = await p
        // a UTF-16 line end first ends whatever the UTF-8 bytes became
        child.stdin!.write(Buffer.from('\r\n', 'utf16le'))
        await sleep(1000)
        p = answered(); child.stdin!.write(Buffer.from('playing\r\n', 'utf16le')); works.utf16le = await p
        log(`   console reads: ${JSON.stringify(works)}; lines after ready: ${out.slice(out.indexOf('Server started') + 1).slice(0, 12).join(' | ')}`)
        const enc = works.utf16le ? 'utf16le' : works.utf8 ? 'utf8' : null
        // a line end first: the other encoding's bytes can leave a half line (a stray NUL) behind
        if (enc) child.stdin!.write(Buffer.from(enc === 'utf16le' ? '\r\nexit\r\n' : '\nexit\n', enc === 'utf16le' ? 'utf16le' : 'utf-8'))
        else child.kill('SIGKILL')
        const code = await Promise.race([exited, sleep(60_000).then(() => 'timeout' as const)])
        log(`   probe exit -> ${code}`)
        if (code === 'timeout') child.kill('SIGKILL')
        probes.delete(child)
      }
      expect(works.utf8 !== works.utf16le).toBe(true)
      // the app's default for tModLoader on Linux is the one that works
      expect(stdinEncodingOf({ platform: 'linux', variant: 'tmodloader' })).toBe(works.utf16le ? 'utf16le' : 'utf8')

      // 11. through the app: loads the probe's world, the mod, scope, ports, join packet, console, save, stop
      const mpid = await startReady(m.id, '11. tModLoader start')
      for (let i = 0; i < 40 && !/dotnet$/.test((await processPath(mpid)) || ''); i++) await sleep(50)
      log(`   exe ${await processPath(mpid)}, unit ${unitOf(mpid)}`)
      expect(await processPath(mpid)).toBe(dotnet)
      if (process.env.XDG_RUNTIME_DIR) expect(unitOf(mpid)).toMatch(/^kestrels-nest-terraria-.*\.scope$/)
      const munit = unitOf(mpid)
      const mports = portsOf([mpid])
      log(`   bound: ${mports.map(p => `${p.proto} ${p.addr}`).join(', ')}`)
      expect(mports.some(p => p.proto === 'tcp' && p.addr === '127.0.0.1:7778')).toBe(true)
      const mh = readWorldHeader(new Uint8Array(readFileSync(ml.worldPath)))
      log(`   world: ${JSON.stringify(mh)}, twld ${existsSync(ml.worldPath.replace(/\.wld$/, '.twld'))}`)
      expect(mh).toMatchObject({ name: 'KN Modded', version: 279, size: 'small' })
      const mjoin = await joinProbe(7778, 'Terraria279')
      log(`   join packet (Terraria279, a vanilla client): ${JSON.stringify(mjoin)}`)
      expect(types(mjoin).length).toBeGreaterThan(0)
      const tlog = logOf(m.id)
      expect(tlog).toMatch(/Adding Content: Auto Trash v\d/)
      expect(tlog.split(/\r?\n/).filter(l => /Generating world terrain/.test(l)).length).toBeLessThan(20)
      expect(await command(m.id, 'say hello from the app')).toBe(true)
      expect(await command(m.id, 'playing')).toBe(true)
      await waitFor('tml console answers', () => /No players connected\./.test(logOf(m.id)), 15_000)
      const msnap = await takeSnapshot(ctx, m.id, 'manual', { manual: true })
      expect(msnap).toBeTruthy()
      log(`   snapshot while running (save first): ${msnap?.id} (${msnap?.files} files)`)
      const mmt = statSync(ml.worldPath).mtimeMs
      await stopApp(m.id, '   tModLoader', mpid)
      expect(statSync(ml.worldPath).mtimeMs).toBeGreaterThanOrEqual(mmt)
      expect(logOf(m.id)).toMatch(/Saving before exit/)
      if (munit) { const st = unitProps(munit, ['ActiveState']).ActiveState; log(`   scope after stop: ${st || '(gone)'}`); expect(st).not.toBe('active') }
      expect(existsSync(ml.worldPath.replace(/\.wld$/, '.twld'))).toBe(true)
      const tmlOwnLog = join(ml.programDir, 'tModLoader-Logs', 'server.log')
      log(`   tModLoader's own log: ${existsSync(tmlOwnLog) ? tmlOwnLog : 'not there'}`)

      // 12. signals
      const msig = [await signalCheck(m.id, 'SIGTERM', ml.worldPath), await signalCheck(m.id, 'SIGINT', ml.worldPath)]

      log(`SUMMARY vanilla: ${vsig.join(' || ')}`)
      log(`SUMMARY tModLoader: ${msig.join(' || ')}`)
      log(`SUMMARY console encoding: ${JSON.stringify(works)}`)
    } finally {
      for (const c of probes) { try { c.kill('SIGKILL') } catch { /* gone */ } }
      for (const id of [...running]) { try { await controller.stop(id) } catch { /* best effort */ } }
      await sleep(1000)
      const left = strays()
      log(`stray processes: ${left.length ? JSON.stringify(left) : 'none'}; ours still alive: ${[...ours].filter(alive).join(', ') || 'none'}`)
      for (const p of [...ours].filter(alive)) { try { process.kill(p, 'SIGKILL') } catch { /* gone */ } }
      const home = process.env.HOME || ''
      for (const d of ['.local/share/Terraria', '.config/Terraria', '.dotnet', 'Steam', '.steam']) log(`after: ${home}/${d} ${existsSync(join(home, d)) ? 'exists' : 'absent'}`)
      expect(left).toEqual([])
    }
  }, 40 * 60_000)
})
