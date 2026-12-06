// Real child processes (node itself stands in for a game server), so this covers what the
// supervisor really does with stdout, exit codes and stopping.

import { describe, it, expect, afterEach } from 'vitest'
import { mkdtempSync, writeFileSync, appendFileSync, mkdirSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import { ProcessSupervisor, launchProblem, stdinBytes } from './supervisor'
import type { ServerState } from '../../../shared/games/types'

const NODE = process.execPath

// a fake server: prints its lines, then waits for "quit" on stdin (or not)
function fakeServer(dir: string, o: { ready?: string; crash?: string; ignoreQuit?: boolean; exitAfterMs?: number }) {
  const script = join(dir, 'server.js')
  writeFileSync(script, `
    console.log('Loading world...')
    ${o.ready ? `setTimeout(() => console.log(${JSON.stringify(o.ready)}), 100)` : ''}
    ${o.crash ? `setTimeout(() => console.error(${JSON.stringify(o.crash)}), 150)` : ''}
    ${o.exitAfterMs ? `setTimeout(() => process.exit(3), ${o.exitAfterMs})` : ''}
    process.stdin.setEncoding('utf8')
    process.stdin.on('data', d => {
      console.log('got ' + d.trim())
      if (d.includes('quit') && !${!!o.ignoreQuit}) { console.log('Saving...'); setTimeout(() => process.exit(0), 50) }
    })
    setInterval(() => {}, 1000)
  `)
  return { exe: NODE, args: [script], cwd: dir }
}

function track() {
  const lines: string[] = []
  const states: ServerState[] = []
  const killed: number[] = []
  const sup = new ProcessSupervisor({
    killTree: async pid => { killed.push(pid); try { process.kill(pid) } catch { /* gone */ } },
    onLine: (_id, l) => lines.push(l),
    onState: (_id, s) => states.push(s),
  })
  return { sup, lines, states, killed }
}

const until = async (check: () => boolean, ms = 8000) => {
  const end = Date.now() + ms
  while (!check()) {
    if (Date.now() > end) throw new Error('timed out')
    await new Promise(r => setTimeout(r, 25))
  }
}

let cleanup: Array<() => Promise<void>> = []
afterEach(async () => { for (const c of cleanup) await c(); cleanup = [] })

describe('process supervisor', () => {
  it('goes from starting to running on the ready line, and stops gracefully', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'gh-sup-'))
    const t = track()
    cleanup.push(() => t.sup.stopAll())
    await t.sup.start('a', fakeServer(dir, { ready: 'Game server is up' }), {
      readyPattern: /server is up/,
      gracefulStop: async h => { h.write('quit') },
      stopTimeoutMs: 5000,
    })
    expect(t.sup.state('a')).toBe('starting')
    await until(() => t.sup.state('a') === 'running')
    expect(t.lines).toContain('Loading world...')
    await t.sup.stop('a')
    expect(t.sup.state('a')).toBe('stopped')
    expect(t.lines).toContain('got quit')
    expect(t.killed).toEqual([])
    expect(t.states).toEqual(['starting', 'running', 'stopping', 'stopped'])
  })

  it('kills the tree by PID when the graceful stop takes too long', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'gh-sup-'))
    const t = track()
    cleanup.push(() => t.sup.stopAll())
    const h = await t.sup.start('b', fakeServer(dir, { ready: 'ready', ignoreQuit: true }), {
      readyPattern: /ready/,
      gracefulStop: async x => { x.write('quit') },
      stopTimeoutMs: 400,
    })
    await until(() => t.sup.state('b') === 'running')
    await t.sup.stop('b')
    expect(t.killed).toEqual([h.pid])
    expect(t.sup.state('b')).toBe('stopped')
  })

  it('says crashed when it exits on its own or prints a crash line', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'gh-sup-'))
    const t = track()
    cleanup.push(() => t.sup.stopAll())
    await t.sup.start('c', fakeServer(dir, { exitAfterMs: 200 }), { readyPattern: /never/ })
    await until(() => t.sup.state('c') === 'crashed')
    expect(t.sup.isRunning('c')).toBe(false)

    await t.sup.start('d', fakeServer(dir, { crash: 'FATAL: world is corrupt' }), { readyPattern: /never/, crashPatterns: [/^FATAL/] })
    await until(() => t.sup.state('d') === 'crashed')
    await until(() => t.killed.length === 1)
  })

  it('reads a log file the game writes besides its output', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'gh-sup-'))
    const log = join(dir, 'server.log')
    writeFileSync(log, 'old line from last time\n')
    const t = track()
    cleanup.push(() => t.sup.stopAll())
    await t.sup.start('e', fakeServer(dir, {}), { readyPattern: /Server started/, logFiles: [log], stopTimeoutMs: 300 })
    appendFileSync(log, 'Server started on port 2456\n')
    await until(() => t.sup.state('e') === 'running')
    expect(t.lines).not.toContain('old line from last time')
  })

  it("uses the launch spec's stop method and the game's line parser", async () => {
    const dir = mkdtempSync(join(tmpdir(), 'gh-sup-'))
    const events: string[] = []
    const t = track()
    const sup = new ProcessSupervisor({
      killTree: async pid => { try { process.kill(pid) } catch { /* gone */ } },
      onLine: (_id, l) => t.lines.push(l),
      onEvent: (_id, e) => events.push(e.kind === 'joinable' ? `joinable:${e.joinCode}` : e.kind),
    })
    cleanup.push(() => sup.stopAll())
    const spec = { ...fakeServer(dir, { ready: 'Session "x" registered with join code 123456' }), stop: { method: 'stdin' as const, command: 'quit' } }
    await sup.start('g', spec, {
      readyPattern: /never matches/,
      parseLine: line => {
        const m = line.match(/join code ([0-9]+)/)
        return m ? [{ kind: 'ready' }, { kind: 'joinable', joinCode: m[1] }] : null
      },
      stopTimeoutMs: 5000,
    })
    await until(() => sup.isJoinable('g'))
    expect(sup.state('g')).toBe('running')
    expect(events).toEqual(['ready', 'joinable:123456'])
    await sup.stop('g')
    expect(t.lines).toContain('got quit')
    expect(sup.state('g')).toBe('stopped')
  })

  it("hands the console, the parser and the ready check the game's cleaned-up lines", async () => {
    const dir = mkdtempSync(join(tmpdir(), 'gh-sup-'))
    const t = track()
    cleanup.push(() => t.sup.stopAll())
    const parsed: string[] = []
    // a server whose ready line comes glued to another one behind a marker
    await t.sup.start('c', fakeServer(dir, { ready: 'GLUED:Version 1|Game server is up' }), {
      readyPattern: /^Game server is up$/,
      gracefulStop: async h => { h.write('quit') },
      stopTimeoutMs: 5000,
      cleanLine: l => l.startsWith('GLUED:') ? l.slice(6).split('|') : [l],
      parseLine: l => { parsed.push(l); return null },
    })
    await until(() => t.states.includes('running'))
    expect(t.lines).toEqual(expect.arrayContaining(['Loading world...', 'Version 1', 'Game server is up']))
    expect(t.lines.some(l => l.includes('GLUED'))).toBe(false)
    expect(parsed).toEqual(expect.arrayContaining(['Version 1', 'Game server is up']))
  })

  it('a cleanLine that throws leaves the line as it came', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'gh-sup-'))
    const t = track()
    cleanup.push(() => t.sup.stopAll())
    await t.sup.start('d', fakeServer(dir, { ready: 'Game server is up' }), {
      readyPattern: /server is up/,
      gracefulStop: async h => { h.write('quit') },
      stopTimeoutMs: 5000,
      cleanLine: () => { throw new Error('bug') },
    })
    await until(() => t.states.includes('running'))
    expect(t.lines).toContain('Game server is up')
  })

  it('types console lines as UTF-16 + CRLF for a server whose console reads UTF-16', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'gh-sup-'))
    const script = join(dir, 'utf16.js')
    // like tModLoader on Windows: reads its console as UTF-16LE, lines end in CRLF
    writeFileSync(script, `
      console.log('Server started')
      let buf = ''
      process.stdin.setEncoding('utf16le')
      process.stdin.on('data', d => {
        buf += d
        let i
        while ((i = buf.indexOf('\\r\\n')) >= 0) {
          const line = buf.slice(0, i); buf = buf.slice(i + 2)
          console.log('got ' + line)
          if (line === 'exit') setTimeout(() => process.exit(0), 20)
        }
      })
      setInterval(() => {}, 1000)
    `)
    const t = track()
    cleanup.push(() => t.sup.stopAll())
    await t.sup.start('u', { exe: NODE, args: [script], cwd: dir, stop: { method: 'stdin', command: 'exit' }, stdinEncoding: 'utf16le' }, { readyPattern: /Server started/, stopTimeoutMs: 5000 })
    await until(() => t.sup.state('u') === 'running')
    expect(t.sup.handle('u')!.write('say héllo\nthere')).toBe(true)
    await until(() => t.lines.includes('got say héllo there'))
    const r = await t.sup.stop('u')
    expect(r.killed).toBe(false)
    expect(t.lines).toContain('got exit')
  })

  it('stdinBytes: UTF-8 + LF by default, UTF-16LE + CRLF on request, never a second line', () => {
    expect(stdinBytes('save')).toEqual(Buffer.from('save\n'))
    expect(stdinBytes('help', 'utf16le')).toEqual(Buffer.from('h\0e\0l\0p\0\r\0\n\0', 'binary'))
    expect(stdinBytes('a\r\nexit')).toEqual(Buffer.from('a exit\n'))
  })

  it("won't start one server twice or start a broken command line", async () => {
    const dir = mkdtempSync(join(tmpdir(), 'gh-sup-'))
    const t = track()
    cleanup.push(() => t.sup.stopAll())
    await t.sup.start('f', fakeServer(dir, {}), { readyPattern: /x/, stopTimeoutMs: 300 })
    await expect(t.sup.start('f', fakeServer(dir, {}), { readyPattern: /x/ })).rejects.toThrow(/already running/)
    const nul = String.fromCharCode(0)
    expect(launchProblem({ exe: NODE, args: [`a${nul}b`], cwd: dir })).toMatch(/character/)
    expect(launchProblem({ exe: '', args: [], cwd: dir })).toMatch(/program/)
    expect(launchProblem({ exe: NODE, args: [], cwd: dir })).toBeNull()
  })
})

// ── Servers that can outlive the app ─────────────────────────────────────────

import { existsSync, readFileSync, readdirSync } from 'fs'
import { spawn } from 'child_process'
import { readRunRecords, runMode } from './supervisor'

// a fake server that logs to a file and saves on SIGINT (Ctrl+C on Windows)
function fileServer(dir: string, log: string) {
  const script = join(dir, 'fsrv.js')
  writeFileSync(script, `
    const fs = require('fs')
    fs.writeFileSync(${JSON.stringify(log)}, 'Starting\\n')
    console.log('stdout line')
    setTimeout(() => fs.appendFileSync(${JSON.stringify(log)}, 'Game server connected\\n'), 150)
    process.on('SIGINT', () => { fs.appendFileSync(${JSON.stringify(log)}, 'World saved\\n'); setTimeout(() => process.exit(0), 50) })
    setInterval(() => {}, 1000)
  `)
  return script
}

describe('servers that can outlive the app', () => {
  it('picks how a spec runs on each OS', () => {
    expect(runMode({ needsOwnConsole: true }, 'win32', true)).toBe('own-console')
    expect(runMode({ needsOwnConsole: true, detachable: true }, 'linux', true)).toBe('detached')
    expect(runMode({ detachable: true }, 'linux', false)).toBe('piped')
    expect(runMode({ detachable: true }, 'win32', true)).toBe('piped')
    expect(runMode({}, 'linux', true)).toBe('piped')
  })

  it('Linux: runs it in its own session with output in a file, leaves a run record, stops it with SIGINT', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'gh-det-'))
    const runDir = join(dir, 'run')
    const log = join(dir, 'server.log')
    const lines: string[] = []
    const states: ServerState[] = []
    const sup = new ProcessSupervisor({
      os: 'linux', runDir,
      killTree: async pid => { try { process.kill(pid) } catch { /* gone */ } },
      onLine: (_id, l) => lines.push(l), onState: (_id, s) => states.push(s),
    })
    cleanup.push(() => sup.stopAll())
    const h = await sup.start('lin', { exe: NODE, args: [fileServer(dir, log)], cwd: dir, detachable: true, stop: { method: 'sigint' } }, {
      readyPattern: /Game server connected/, logFiles: [log], stopTimeoutMs: 5000,
    })
    await until(() => sup.state('lin') === 'running')
    await until(() => lines.includes('stdout line'))
    const recs = readRunRecords(runDir)
    expect(recs).toHaveLength(1)
    expect(recs[0]).toMatchObject({ profileId: 'lin', pid: h.pid, exe: NODE, stop: { method: 'sigint' } })
    expect(recs[0].logFiles).toContain(log)
    expect(sup.runningServers()).toEqual([{ profileId: 'lin', detachable: true }])
    await sup.stop('lin')
    expect(sup.state('lin')).toBe('stopped')
    expect(readRunRecords(runDir)).toEqual([])
    expect(states).toEqual(['starting', 'running', 'stopping', 'stopped'])
  })

  it('Windows own console: follows it by PID and stops it with the Ctrl+C helper', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'gh-own-'))
    const runDir = join(dir, 'run')
    const log = join(dir, 'server.log')
    let child: ReturnType<typeof spawn> | null = null
    const sent: number[] = []
    const sup = new ProcessSupervisor({
      os: 'win32', runDir, pollMs: 50,
      killTree: async pid => { try { process.kill(pid) } catch { /* gone */ } },
      // stand-ins for the PowerShell helper: start a node child, "Ctrl+C" = kill it
      startOwnConsole: async spec => { child = spawn(spec.exe, spec.args, { cwd: spec.cwd, stdio: 'ignore' }); await new Promise(r => child!.once('spawn', r)); return child.pid! },
      ctrlC: async pid => { sent.push(pid); process.kill(pid); return 'sent' },
    })
    cleanup.push(() => sup.stopAll())
    const h = await sup.start('win', { exe: NODE, args: [fileServer(dir, log)], cwd: dir, needsOwnConsole: true, stop: { method: 'ctrl-c' } }, {
      readyPattern: /Game server connected/, logFiles: [log], stopTimeoutMs: 5000,
    })
    expect(h.write('x')).toBe(false)
    await until(() => sup.state('win') === 'running')
    expect(existsSync(join(runDir, 'win.json'))).toBe(true)
    await sup.stop('win')
    expect(sent).toEqual([h.pid])
    expect(sup.state('win')).toBe('stopped')
    expect(readdirSync(runDir).filter(n => n.endsWith('.json'))).toEqual([])
  })

  it('finds a server left running from before, only if the PID is still that program', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'gh-adopt-'))
    const runDir = join(dir, 'run')
    const log = join(dir, 'server.log')
    const child = spawn(NODE, [fileServer(dir, log)], { cwd: dir, stdio: 'ignore' })
    await new Promise(r => child.once('spawn', r))
    cleanup.push(async () => { try { process.kill(child.pid!) } catch { /* gone */ } })
    await until(() => existsSync(log) && readFileSync(log, 'utf-8').includes('Game server connected'))
    const lines: string[] = []
    const make = (path: string | null) => new ProcessSupervisor({
      os: 'win32', runDir, pollMs: 50,
      killTree: async pid => { try { process.kill(pid) } catch { /* gone */ } },
      onLine: (_id, l) => lines.push(l),
      processPath: async () => path,
      ctrlC: async pid => { process.kill(pid); return 'sent' },
    })
    const rec = { profileId: 'old', pid: child.pid!, exe: NODE, startedAt: new Date().toISOString(), logFiles: [log], stop: { method: 'ctrl-c' as const } }
    mkdirSync(runDir, { recursive: true })
    writeFileSync(join(runDir, 'old.json'), JSON.stringify(rec))

    // a reused PID (some other program now): the record goes, nothing is adopted
    const wrong = make('C:\\Windows\\System32\\notepad.exe')
    expect(await wrong.adopt(rec, { readyPattern: /Game server connected/ })).toBe(false)
    expect(existsSync(join(runDir, 'old.json'))).toBe(false)

    writeFileSync(join(runDir, 'old.json'), JSON.stringify(rec))
    const sup = make(NODE)
    cleanup.push(() => sup.stopAll())
    expect(await sup.adopt(rec, { readyPattern: /Game server connected/ })).toBe(true)
    expect(sup.state('old')).toBe('running')
    // the log is read from the top again, so the game's state comes back
    await until(() => lines.includes('Game server connected'))
    // "keep running" when the app quits: the record stays for next time
    sup.release('old')
    expect(existsSync(join(runDir, 'old.json'))).toBe(true)
    expect(sup.runningServers()).toEqual([])
  })
})

// The real helper end to end on Windows: own hidden console, ready from the log file, Ctrl+C, saved
describe.skipIf(process.platform !== 'win32')('own console with the real Ctrl+C helper (Windows)', () => {
  it('starts, gets ready, and stops with a save instead of a kill', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'gh-realown-'))
    const log = join(dir, 'server.log')
    const killed: number[] = []
    const sup = new ProcessSupervisor({ runDir: join(dir, 'run'), pollMs: 200, killTree: async pid => { killed.push(pid); try { process.kill(pid) } catch { /* gone */ } } })
    cleanup.push(() => sup.stopAll())
    await sup.start('real', { exe: NODE, args: [fileServer(dir, log)], cwd: dir, needsOwnConsole: true, stop: { method: 'ctrl-c' } }, {
      readyPattern: /Game server connected/, logFiles: [log], stopTimeoutMs: 20_000,
    })
    await until(() => sup.state('real') === 'running', 20_000)
    await sup.stop('real')
    expect(killed).toEqual([])
    expect(readFileSync(log, 'utf-8')).toContain('World saved')
    expect(sup.state('real')).toBe('stopped')
  }, 60_000)
})
