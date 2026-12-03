// Real child processes (node itself stands in for a game server), so this covers what the
// supervisor really does with stdout, exit codes and stopping.

import { describe, it, expect, afterEach } from 'vitest'
import { mkdtempSync, writeFileSync, appendFileSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import { ProcessSupervisor, launchProblem } from './supervisor'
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
