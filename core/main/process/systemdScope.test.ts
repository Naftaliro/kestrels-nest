// Game servers in a systemd scope of their own (systemdScope.ts, docs/HEADLESS.md review O3):
// the command line, when it's used and when not, and that the supervisor starts, stops and
// groups servers through it as before. A small node script stands in for systemd-run: like
// systemd-run --scope it becomes the server in the same process (same PID, same pipes).

import { describe, it, expect } from 'vitest'
import { mkdtempSync, readFileSync, writeFileSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import { findSystemdRun, makeScopeLauncher, scopeBlocked, scopeCommand, scopeUnitName, unitsFromCgroup, userManagerThere, type ScopeDeps } from './systemdScope'
import { ProcessSupervisor, readRunRecords } from './supervisor'
import type { ServerState } from '../../../shared/games/types'

const CG_SERVICE = '0::/user.slice/user-1000.slice/user@1000.service/app.slice/kestrels-nest-headless.service\n'
const CG_CHROMIUM = '0::/user.slice/user-1000.slice/user@1000.service/app.slice/app-kestrels\\x2dnest-4242.scope\n'
// the desktop app, started from the menu: GNOME puts it in a scope, KDE (Plasma 5.25+) in a
// transient service, both with the desktop file's name escaped; from a terminal or an older
// desktop it's in the login session (the system manager's)
const CG_GNOME = '0::/user.slice/user-1000.slice/user@1000.service/app.slice/app-gnome-kestrels\\x2dnest-1234.scope\n'
const CG_KDE = '0::/user.slice/user-1000.slice/user@1000.service/app.slice/app-kestrels\\x2dnest@0f3c9a7be4d24a51a2c3d4e5f6a7b8c9.service\n'
const CG_KDE_PLAIN = '0::/user.slice/user-1000.slice/user@1000.service/app.slice/app-kestrels-nest@0f3c9a7b-e4d2-4a51-a2c3-d4e5f6a7b8c9.service\n'
const CG_SESSION = '0::/user.slice/user-1000.slice/session-2.scope\n'

describe('systemd scope: the pieces', () => {
  it('finds systemd-run on PATH or where distributions put it', () => {
    const has = (...p: string[]) => (x: string) => p.includes(x)
    expect(findSystemdRun({ PATH: '/opt/x:/usr/local/sbin' }, has('/usr/local/sbin/systemd-run'))).toBe('/usr/local/sbin/systemd-run')
    expect(findSystemdRun({}, has('/usr/bin/systemd-run'))).toBe('/usr/bin/systemd-run')
    expect(findSystemdRun({ PATH: 'relative:/bin/' }, has('relative/systemd-run', '/bin/systemd-run'))).toBe('/bin/systemd-run')
    expect(findSystemdRun({ PATH: '/usr/bin' }, has())).toBeNull()
  })

  it('only counts a user manager that is really there', () => {
    expect(userManagerThere({ XDG_RUNTIME_DIR: '/run/user/1000' }, p => p === '/run/user/1000/systemd/private')).toBe(true)
    expect(userManagerThere({ XDG_RUNTIME_DIR: '/run/user/1000' }, p => p === '/run/user/1000/bus')).toBe(true)
    expect(userManagerThere({ XDG_RUNTIME_DIR: '/run/user/1000' }, () => false)).toBe(false)
    // a system unit has no XDG_RUNTIME_DIR
    expect(userManagerThere({}, () => true)).toBe(false)
  })

  it('reads the app\'s own user units from its cgroup', () => {
    expect(unitsFromCgroup(CG_SERVICE)).toEqual(['kestrels-nest-headless.service'])
    expect(unitsFromCgroup(CG_CHROMIUM)).toEqual(['app-kestrels\\x2dnest-4242.scope'])
    // cgroup v1 with the systemd hierarchy
    expect(unitsFromCgroup('12:cpu:/\n1:name=systemd:/user.slice/user-1000.slice/user@1000.service/app.slice/kn.service\n')).toEqual(['kn.service'])
    // a login session (the system manager's) or a system service: nothing to order against
    expect(unitsFromCgroup('0::/user.slice/user-1000.slice/session-3.scope\n')).toEqual([])
    expect(unitsFromCgroup('0::/system.slice/kestrels-nest-headless.service\n')).toEqual([])
    expect(unitsFromCgroup('')).toEqual([])
  })

  it('reads the desktop app\'s scope or service, escapes and all', () => {
    expect(unitsFromCgroup(CG_GNOME)).toEqual(['app-gnome-kestrels\\x2dnest-1234.scope'])
    expect(unitsFromCgroup(CG_KDE)).toEqual(['app-kestrels\\x2dnest@0f3c9a7be4d24a51a2c3d4e5f6a7b8c9.service'])
    expect(unitsFromCgroup(CG_KDE_PLAIN)).toEqual(['app-kestrels-nest@0f3c9a7b-e4d2-4a51-a2c3-d4e5f6a7b8c9.service'])
    expect(unitsFromCgroup(CG_SESSION)).toEqual([])
    // cgroup v1 with v2 alongside (hybrid): the systemd line counts, the others are ignored
    expect(unitsFromCgroup(`12:pids:/user.slice\n1:name=systemd:/user.slice/user-1000.slice/user@1000.service/app.slice/app-gnome-kestrels\\x2dnest-1234.scope\n0::/user.slice/user-1000.slice/user@1000.service/app.slice/app-gnome-kestrels\\x2dnest-1234.scope\n`))
      .toEqual(['app-gnome-kestrels\\x2dnest-1234.scope'])
  })

  it('knows where systemd-run is out of reach or the wrong tool', () => {
    const none = () => false
    expect(scopeBlocked({ XDG_CURRENT_DESKTOP: 'GNOME' }, none)).toBeNull()
    expect(scopeBlocked({ XDG_CURRENT_DESKTOP: 'KDE', XDG_SESSION_DESKTOP: 'KDE' }, none)).toBeNull()
    expect(scopeBlocked({}, p => p === '/.flatpak-info')).toMatch(/Flatpak/)
    expect(scopeBlocked({ FLATPAK_ID: 'net.example.App' }, none)).toMatch(/Flatpak/)
    expect(scopeBlocked({ SNAP: '/snap/kn/1', SNAP_NAME: 'kn' }, none)).toMatch(/Snap/)
    // Steam Deck, Game Mode (gamescope session); its desktop mode is KDE and gets scopes
    expect(scopeBlocked({ XDG_CURRENT_DESKTOP: 'gamescope' }, none)).toMatch(/Game Mode/)
    expect(scopeBlocked({ GAMESCOPE_WAYLAND_DISPLAY: 'gamescope-0' }, none)).toMatch(/Game Mode/)
    expect(scopeBlocked({ SteamGamepadUI: '1' }, none)).toMatch(/Game Mode/)
    // an AppImage isn't a sandbox: systemd-run is the system's own
    expect(scopeBlocked({ APPIMAGE: '/home/me/KN.AppImage', APPDIR: '/tmp/.mount_KN' }, none)).toBeNull()
  })

  it('names each server\'s scope clearly', () => {
    expect(scopeUnitName('valheim', 'srv_Friday', 36 ** 3)).toBe('kestrels-nest-valheim-srv_Friday-1000.scope')
    expect(scopeUnitName('pz', 'My server!/..', 0)).toBe('kestrels-nest-pz-My-server-0.scope')
    expect(scopeUnitName('dst', '', 1)).toBe('kestrels-nest-dst-server-1.scope')
  })

  it('builds the command: the server\'s own program and arguments untouched after --', () => {
    const c = scopeCommand({
      systemdRun: '/usr/bin/systemd-run', unit: 'kestrels-nest-valheim-a-1.scope', description: "Kestrel's Nest: valheim server a",
      before: ['kestrels-nest-headless.service', 'app-kestrels\\x2dnest-4242.scope', 'bad unit; rm -rf'],
      launch: { exe: '/srv/valheim/valheim_server.x86_64', args: ['-name', 'My "world"', '-password', 'p a$s', '--', '-x'] },
    })
    expect(c.exe).toBe('/usr/bin/systemd-run')
    expect(c.args).toEqual([
      '--user', '--scope', '--quiet', '--collect', '--unit=kestrels-nest-valheim-a-1.scope', "--description=Kestrel's Nest: valheim server a",
      // systemd-run reads the value with backslash escapes: the one in Chromium's scope name doubled
      '--property=Before=kestrels-nest-headless.service', '--property=Before=app-kestrels\\\\x2dnest-4242.scope',
      // stopped before the user's bus, so the bus waits for the app too (review H12)
      '--property=After=dbus.socket', '--property=After=dbus.service',
      '--', '/srv/valheim/valheim_server.x86_64', '-name', 'My "world"', '-password', 'p a$s', '--', '-x',
    ])
  })
})

function fakeDeps(o: Partial<ScopeDeps> & { probeCode?: number | null; cgroup?: string } = {}) {
  const runs: Array<{ exe: string; args: string[] }> = []
  let t = 1_000_000
  let cgroup = o.cgroup ?? CG_SERVICE
  const logs: string[] = []
  const deps: ScopeDeps = {
    platform: 'linux',
    env: { PATH: '/usr/bin', XDG_RUNTIME_DIR: '/run/user/1000' },
    exists: p => p === '/usr/bin/systemd-run' || p === '/run/user/1000/systemd/private',
    readCgroup: () => cgroup,
    run: async (exe, args) => { runs.push({ exe, args }); return o.probeCode === undefined ? 0 : o.probeCode },
    now: () => (t += 1000),
    log: l => logs.push(l),
    ...o,
  }
  return { deps, runs, logs, setCgroup: (c: string) => { cgroup = c } }
}

describe('systemd scope: when it is used', () => {
  const launch = { exe: '/srv/v/valheim_server.x86_64', args: ['-name', 'x'] }

  it('wraps the start, ordered after the app\'s service and the scope Chromium moved it into', async () => {
    const f = fakeDeps()
    const l = makeScopeLauncher(f.deps)
    l.rememberStartUnits()
    f.setCgroup(CG_CHROMIUM)
    const w = await l.wrap('valheim', 'friday', launch)
    expect(w?.exe).toBe('/usr/bin/systemd-run')
    expect(w?.args).toContain('--property=Before=kestrels-nest-headless.service')
    expect(w?.args).toContain('--property=Before=app-kestrels\\\\x2dnest-4242.scope')
    expect(w?.args.slice(-3)).toEqual(['/srv/v/valheim_server.x86_64', '-name', 'x'])
    // one test start first, then it's remembered for a while
    expect(f.runs).toHaveLength(1)
    expect(f.runs[0].args).toEqual(expect.arrayContaining(['--user', '--scope', '--', 'true']))
    await l.wrap('valheim', 'saturday', launch)
    expect(f.runs).toHaveLength(1)
  })

  it('takes the service from KN_SYSTEMD_UNIT when the unit file names it', async () => {
    const f = fakeDeps({ cgroup: CG_CHROMIUM })
    f.deps.env.KN_SYSTEMD_UNIT = 'my-kn.service'
    const w = await makeScopeLauncher(f.deps).wrap('valheim', 'a', launch)
    expect(w?.args).toContain('--property=Before=my-kn.service')
    f.deps.env.KN_SYSTEMD_UNIT = 'not a unit'
    const w2 = await makeScopeLauncher(f.deps).wrap('valheim', 'a', launch)
    expect(w2?.args.join(' ')).not.toContain('not a unit')
  })

  it('falls back to a plain start: not Linux, no systemd-run, no user manager, a failed test start, or turned off', async () => {
    expect(await makeScopeLauncher({ ...fakeDeps().deps, platform: 'win32' }).wrap('valheim', 'a', launch)).toBeNull()
    expect(await makeScopeLauncher({ ...fakeDeps().deps, exists: p => p === '/run/user/1000/systemd/private' }).wrap('valheim', 'a', launch)).toBeNull()
    // a system unit: no XDG_RUNTIME_DIR, no user bus
    expect(await makeScopeLauncher({ ...fakeDeps().deps, env: { PATH: '/usr/bin' } }).wrap('valheim', 'a', launch)).toBeNull()
    const failing = fakeDeps({ probeCode: 1 })
    expect(await makeScopeLauncher(failing.deps).wrap('valheim', 'a', launch)).toBeNull()
    expect(failing.logs.join('\n')).toMatch(/children of the app/)
    const timedOut = fakeDeps({ probeCode: null })
    expect(await makeScopeLauncher(timedOut.deps).wrap('valheim', 'a', launch)).toBeNull()
    const off = fakeDeps()
    off.deps.env.KN_NO_SERVER_SCOPE = '1'
    expect(await makeScopeLauncher(off.deps).wrap('valheim', 'a', launch)).toBeNull()
    expect(off.runs).toEqual([])
  })

  it('the desktop app: ordered after the scope GNOME started it in, and the one Chromium moved it to', async () => {
    const f = fakeDeps({ cgroup: CG_GNOME })
    f.deps.env.XDG_CURRENT_DESKTOP = 'GNOME'
    const l = makeScopeLauncher(f.deps)
    l.rememberStartUnits()
    f.setCgroup(CG_CHROMIUM)
    const w = await l.wrap('valheim', 'friday', launch)
    const before = w?.args.filter(a => a.startsWith('--property=Before='))
    // the backslash doubled for systemd-run's own unescaping, or Before= names a unit that isn't there
    expect(before).toEqual(['--property=Before=app-gnome-kestrels\\\\x2dnest-1234.scope', '--property=Before=app-kestrels\\\\x2dnest-4242.scope'])
    expect(w?.args).toContain('--property=After=dbus.service')
    expect(f.logs.join('\n')).toContain('stopped after app-gnome-kestrels\\x2dnest-1234.scope, app-kestrels\\x2dnest-4242.scope')
  })

  it('the desktop app: ordered after the service KDE started it in', async () => {
    const f = fakeDeps({ cgroup: CG_KDE })
    const l = makeScopeLauncher(f.deps)
    l.rememberStartUnits()
    const w = await l.wrap('valheim', 'friday', launch)
    expect(w?.args.filter(a => a.startsWith('--property=Before='))).toEqual(['--property=Before=app-kestrels\\\\x2dnest@0f3c9a7be4d24a51a2c3d4e5f6a7b8c9.service'])
  })

  it('the desktop app: falls back in a Flatpak or Snap and in Steam\'s Game Mode, and says why once', async () => {
    for (const env of [{ FLATPAK_ID: 'x.y.Z' }, { SNAP: '/snap/kn/1', SNAP_NAME: 'kn' }, { XDG_CURRENT_DESKTOP: 'gamescope' }]) {
      const f = fakeDeps({ cgroup: CG_GNOME })
      Object.assign(f.deps.env, env)
      const l = makeScopeLauncher(f.deps)
      expect(await l.wrap('valheim', 'a', launch)).toBeNull()
      expect(await l.wrap('valheim', 'b', launch)).toBeNull()
      // no test start: it isn't tried at all
      expect(f.runs).toEqual([])
      expect(f.logs).toHaveLength(1)
      expect(f.logs[0]).toMatch(/children of the app \((inside a Flatpak|inside a Snap|in Steam's Game Mode)\)/)
    }
  })

  it('still wraps when the app runs from a login session (no unit of its own to order against)', async () => {
    const f = fakeDeps({ cgroup: '0::/user.slice/user-1000.slice/session-3.scope\n' })
    const w = await makeScopeLauncher(f.deps).wrap('valheim', 'a', launch)
    expect(w?.args.some(a => a.startsWith('--property=Before='))).toBe(false)
    expect(w?.args).toContain('--scope')
  })
})

// ── through the supervisor, with real child processes ──

const NODE = process.execPath

function setup() {
  const dir = mkdtempSync(join(tmpdir(), 'kn-scope-'))
  // stands in for systemd-run --scope: notes the scope, then becomes the server in this very
  // process (no new PID), like the exec systemd-run does
  const fakeRun = join(dir, 'fake-systemd-run.js')
  writeFileSync(fakeRun, `
    const a = process.argv.slice(2)
    const i = a.indexOf('--')
    const unit = (a.find(x => x.startsWith('--unit=')) || '').slice(7)
    console.log('scope ' + unit + ' pid ' + process.pid)
    const rest = a.slice(i + 1)
    process.argv = [process.argv[0], ...rest.slice(1)]
    require(rest[1])
  `)
  const server = join(dir, 'server.js')
  writeFileSync(server, `
    console.log('pid ' + process.pid + ' ready ' + process.argv.slice(2).join(','))
    process.stdin.setEncoding('utf8')
    process.stdin.on('data', d => { if (d.includes('quit')) { console.log('Saving...'); setTimeout(() => process.exit(0), 50) } })
    setInterval(() => {}, 1000)
  `)
  const lines: string[] = []
  const states: ServerState[] = []
  const names: string[] = []
  const sup = new ProcessSupervisor({
    killTree: async pid => { try { process.kill(pid) } catch { /* gone */ } },
    onLine: (id, l) => lines.push(`${id}: ${l}`),
    onState: (_id, s) => states.push(s),
    // what core/main/games.ts passes in headless mode, with the fake systemd-run
    wrapLaunch: async (name, l) => { names.push(name); return { exe: NODE, args: [fakeRun, `--unit=kn-test-${name}.scope`, '--', l.exe, ...l.args] } },
  })
  return { dir, server, sup, lines, states, names }
}

const until = async (ok: () => boolean, ms = 5000) => { const end = Date.now() + ms; while (!ok() && Date.now() < end) await new Promise(r => setTimeout(r, 20)) }

describe('systemd scope: the supervisor through it', () => {
  it('starts the server in its scope with the same PID and pipes, and stops it its own way', async () => {
    const s = setup()
    const h = await s.sup.start('friday', { exe: NODE, args: [s.server, 'a b', 'c'], cwd: s.dir, stop: { method: 'stdin', command: 'quit' } }, { readyPattern: /ready/ })
    await until(() => s.states.includes('running'))
    const text = s.lines.join('\n')
    expect(text).toContain('scope kn-test-friday.scope')
    // the arguments arrived as they were, and the server is the very process the app started
    expect(text).toContain(`friday: pid ${h.pid} ready a b,c`)
    expect(text).toContain(`pid ${h.pid}`)
    expect(s.names).toEqual(['friday'])
    const r = await s.sup.stop('friday')
    expect(r.killed).toBe(false)
    expect(s.lines.join('\n')).toContain('Saving...')
    expect(s.states.at(-1)).toBe('stopped')
  })

  it('puts each part of a server made of several in a scope of its own', async () => {
    const s = setup()
    const part = (id: string) => ({ id, label: id, spec: { exe: NODE, args: [s.server, id], cwd: s.dir, stop: { method: 'stdin' as const, command: 'quit' } }, opts: { readyPattern: /ready/ } })
    await s.sup.startGroup('cluster', [part('master'), part('caves')])
    await until(() => s.states.includes('running'))
    expect(s.names).toEqual(['cluster-master', 'cluster-caves'])
    expect(s.lines.join('\n')).toMatch(/scope kn-test-cluster-master\.scope/)
    await s.sup.stop('cluster')
    expect(s.states.at(-1)).toBe('stopped')
  })

  it('a server kept running in its own scope is found again on the next start (desktop "Keep running", --keep-servers-on-exit)', async () => {
    const s = setup()
    const runDir = join(s.dir, 'run')
    const log = join(s.dir, 'server.log')
    const detachable = join(s.dir, 'detached.js')
    writeFileSync(detachable, `
      const fs = require('fs')
      fs.writeFileSync(${JSON.stringify(log)}, 'pid ' + process.pid + ' ready\\n')
      process.on('SIGINT', () => { fs.appendFileSync(${JSON.stringify(log)}, 'World saved\\n'); setTimeout(() => process.exit(0), 50) })
      setInterval(() => {}, 1000)
    `)
    const names: string[] = []
    const make = () => new ProcessSupervisor({
      os: 'linux', runDir, pollMs: 50,
      killTree: async pid => { try { process.kill(pid) } catch { /* gone */ } },
      // the PID is the server itself (systemd-run exec'd it), so its program is the server's
      processPath: async () => NODE,
      wrapLaunch: async (name, l) => { names.push(name); return { exe: NODE, args: [join(s.dir, 'fake-systemd-run.js'), `--unit=kn-test-${name}.scope`, '--', l.exe, ...l.args] } },
    })
    const first = make()
    const h = await first.start('kept', { exe: NODE, args: [detachable], cwd: s.dir, detachable: true, stop: { method: 'sigint' } }, { readyPattern: /ready/, logFiles: [log], stopTimeoutMs: 5000 })
    await until(() => first.state('kept') === 'running')
    expect(names).toEqual(['kept'])
    // the run record names the server's own program and PID, not systemd-run
    const [rec] = readRunRecords(runDir)
    expect(rec).toMatchObject({ profileId: 'kept', pid: h.pid, exe: NODE })
    expect(readFileSync(log, 'utf-8')).toContain(`pid ${h.pid} ready`)
    // the app quits with "Keep running": the server stays, the record too
    first.release('kept')
    expect(first.runningServers()).toEqual([])

    const next = make()
    expect(await next.adopt(rec, { readyPattern: /ready/ })).toBe(true)
    expect(next.state('kept')).toBe('running')
    // and the next quit with "Stop servers" (or a logout's signal) stops it its own way
    await next.stop('kept')
    expect(next.state('kept')).toBe('stopped')
    expect(readRunRecords(runDir)).toEqual([])
  })

  it('starts it as before when the launcher says no', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'kn-scope-'))
    const server = join(dir, 'server.js')
    writeFileSync(server, "console.log('ready'); process.stdin.on('data', () => process.exit(0)); setInterval(() => {}, 1000)")
    const lines: string[] = []
    const sup = new ProcessSupervisor({ killTree: async pid => { try { process.kill(pid) } catch { /* gone */ } }, onLine: (_i, l) => lines.push(l), wrapLaunch: async () => null })
    await sup.start('a', { exe: NODE, args: [server], cwd: dir, stop: { method: 'stdin', command: 'quit' } }, { readyPattern: /ready/ })
    await until(() => lines.includes('ready'))
    expect(lines).toEqual(['ready'])
    await sup.stop('a')
  })
})
