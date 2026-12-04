// Servers made of several processes (Don't Starve Together's surface and caves shards):
// real node children stand in for the shards, through the supervisor and the controller.

import { describe, it, expect, afterEach } from 'vitest'
import { mkdtempSync, writeFileSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import { ProcessSupervisor } from './supervisor'
import { supervisedController } from './supervisedController'
import type { CoreContext, ServerEvent, ServerProfileBase, ServerState, SupervisedServer } from '../../../shared/games/types'

const NODE = process.execPath

// a fake shard: prints its name, says ready after readyMs, saves and quits on "shutdown"
function shard(dir: string, name: string, o: { readyMs?: number; exitAfterMs?: number; ignoreQuit?: boolean } = {}) {
  const script = join(dir, `${name}.js`)
  writeFileSync(script, `
    console.log('Starting ${name}')
    setTimeout(() => console.log('Sim paused'), ${o.readyMs ?? 100})
    ${o.exitAfterMs ? `setTimeout(() => process.exit(5), ${o.exitAfterMs})` : ''}
    process.stdin.setEncoding('utf8')
    process.stdin.on('data', d => {
      console.log('${name} got ' + d.trim())
      if (d.includes('join')) console.log('[Join Announcement] Wilson')
      if (d.includes('shutdown') && !${!!o.ignoreQuit}) { console.log('Serializing world'); setTimeout(() => process.exit(0), 50) }
    })
    setInterval(() => {}, 1000)
  `)
  return { exe: NODE, args: [script], cwd: dir }
}

const until = async (check: () => boolean, ms = 8000) => {
  const end = Date.now() + ms
  while (!check()) {
    if (Date.now() > end) throw new Error('timed out')
    await new Promise(r => setTimeout(r, 25))
  }
}

function track() {
  const lines: string[] = []
  const states: Array<{ s: ServerState; d?: string }> = []
  const events: ServerEvent[] = []
  const killed: number[] = []
  const sup = new ProcessSupervisor({
    killTree: async pid => { killed.push(pid); try { process.kill(pid) } catch { /* gone */ } },
    onLine: (_id, l) => lines.push(l),
    onState: (_id, s, d) => states.push({ s, ...(d ? { d } : {}) }),
    onEvent: (_id, e) => events.push(e),
  })
  return { sup, lines, states, events, killed }
}

const stdinStop = (h: { write(l: string): boolean }) => { h.write('shutdown'); return Promise.resolve() }

let cleanup: Array<() => Promise<void>> = []
afterEach(async () => { for (const c of cleanup) await c(); cleanup = [] })

describe('a server made of several processes', () => {
  it('is running only when every part is ready, and stops all of them', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'gh-grp-'))
    const t = track()
    cleanup.push(() => t.sup.stopAll())
    const opts = { readyPattern: /Sim paused/, gracefulStop: stdinStop, stopTimeoutMs: 5000 }
    const h = await t.sup.startGroup('s1', [
      { id: 'master', label: 'Surface', spec: shard(dir, 'master', { readyMs: 50 }), opts },
      { id: 'caves', label: 'Caves', spec: shard(dir, 'caves', { readyMs: 600 }), opts },
    ])
    expect(h.part).toBe('master')
    expect(t.sup.isRunning('s1')).toBe(true)
    expect(t.sup.runningServers()).toEqual([{ profileId: 's1', detachable: false }])
    // the surface is up, the caves aren't yet: still starting
    await until(() => t.lines.includes('[Surface] Sim paused'))
    expect(t.sup.state('s1')).toBe('starting')
    await until(() => t.sup.state('s1') === 'running')
    expect(t.lines).toContain('[Caves] Starting caves')
    // typing into one part
    expect(t.sup.handle('s1', 'caves')!.write('hello')).toBe(true)
    await until(() => t.lines.includes('[Caves] caves got hello'))
    expect(t.sup.handle('s1', 'nope')).toBeUndefined()
    const r = await t.sup.stop('s1')
    expect(r).toEqual({ killed: false })
    expect(t.lines).toContain('[Surface] master got shutdown')
    expect(t.lines).toContain('[Caves] caves got shutdown')
    expect(t.sup.state('s1')).toBe('stopped')
    expect(t.sup.isRunning('s1')).toBe(false)
    expect(t.states.map(x => x.s)).toEqual(['starting', 'running', 'stopping', 'stopped'])
    expect(t.killed).toEqual([])
  })

  it('when one part closes on its own, saves and stops the others, then says crashed', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'gh-grp-'))
    const t = track()
    cleanup.push(() => t.sup.stopAll())
    const opts = { readyPattern: /Sim paused/, gracefulStop: stdinStop, stopTimeoutMs: 5000 }
    await t.sup.startGroup('s2', [
      { id: 'master', label: 'Surface', spec: shard(dir, 'master'), opts },
      { id: 'caves', label: 'Caves', spec: shard(dir, 'caves', { exitAfterMs: 500 }), opts },
    ])
    await until(() => t.sup.state('s2') === 'crashed')
    expect(t.lines).toContain('[Surface] master got shutdown')
    expect(t.states.map(x => x.s)).toEqual(['starting', 'running', 'stopping', 'crashed'])
    expect(t.states[t.states.length - 1].d).toMatch(/^Caves: It closed on its own \(exit code 5\)/)
    expect(t.sup.isRunning('s2')).toBe(false)
    // and it can start again
    await t.sup.startGroup('s2', [{ id: 'master', label: 'Surface', spec: shard(dir, 'master'), opts }])
    await until(() => t.sup.state('s2') === 'running')
    await t.sup.stop('s2')
  })

  it('kills a part that ignores the stop after its timeout', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'gh-grp-'))
    const t = track()
    cleanup.push(() => t.sup.stopAll())
    const opts = { readyPattern: /Sim paused/, gracefulStop: stdinStop, stopTimeoutMs: 800 }
    await t.sup.startGroup('s3', [
      { id: 'master', label: 'Surface', spec: shard(dir, 'master'), opts },
      { id: 'caves', label: 'Caves', spec: shard(dir, 'caves', { ignoreQuit: true }), opts },
    ])
    await until(() => t.sup.state('s3') === 'running')
    const r = await t.sup.stop('s3')
    expect(r.killed).toBe(true)
    expect(t.killed).toHaveLength(1)
    expect(t.sup.state('s3')).toBe('stopped')
  })

  it('refuses bad part names and stops what started when a later part can not start', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'gh-grp-'))
    const t = track()
    const opts = { readyPattern: /Sim paused/, gracefulStop: stdinStop, stopTimeoutMs: 3000 }
    await expect(t.sup.startGroup('s4', [])).rejects.toThrow()
    await expect(t.sup.startGroup('s4', [
      { id: 'a', label: 'A', spec: shard(dir, 'a'), opts }, { id: 'a', label: 'A2', spec: shard(dir, 'a2'), opts },
    ])).rejects.toThrow(/bad or repeated/)
    await expect(t.sup.startGroup('s4', [
      { id: 'master', label: 'Surface', spec: shard(dir, 'master'), opts },
      { id: 'caves', label: 'Caves', spec: { exe: join(dir, 'no-such-program.exe'), args: [], cwd: dir }, opts },
    ])).rejects.toThrow()
    await until(() => !t.lines.length || t.lines.includes('[Surface] master got shutdown') || !t.sup.isRunning('s4'))
    expect(t.sup.isRunning('s4')).toBe(false)
    expect(t.sup.runningServers()).toEqual([])
  })

  it('through the controller: processes(), parseLine per part, players, command to a part', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'gh-grp-'))
    const seen: Array<[string, string | undefined]> = []
    const profile: ServerProfileBase = { id: 'c1', name: 'Cluster', installDir: dir }
    const provider: SupervisedServer = {
      kind: 'supervised',
      profiles: async () => [profile],
      buildLaunch: () => ({ ...shard(dir, 'master'), stop: { method: 'stdin', command: 'shutdown' } }),
      processes: () => [
        { id: 'master', label: 'Surface', launch: { ...shard(dir, 'master'), stop: { method: 'stdin', command: 'shutdown' } } },
        { id: 'caves', label: 'Caves', launch: { ...shard(dir, 'caves'), stop: { method: 'stdin', command: 'shutdown' } } },
      ],
      readyPattern: /Sim paused/,
      parseLine: (line, _p, part) => {
        seen.push([line, part])
        const m = line.match(/^\[Join Announcement\] (.+)$/)
        return m ? { kind: 'player-joined', name: m[1] } : null
      },
      stopTimeoutMs: 5000,
      dataPaths: () => [],
    }
    const ctx: CoreContext = { os: 'win32', dataDir: dir, steamcmdDir: '', log: { info() {}, warn() {}, error() {} } }
    const states: ServerState[] = []
    const c = supervisedController(provider, () => ctx, {
      killTree: async pid => { try { process.kill(pid) } catch { /* gone */ } },
      onState: (_id, s) => states.push(s),
    })
    cleanup.push(async () => { await c.stop('c1') })
    expect(await c.start('c1')).toEqual({ success: true })
    expect(await c.start('c1')).toMatchObject({ success: false })
    await until(() => states.includes('running'))
    expect(await c.command!('c1', 'join', 'caves')).toBe(true)
    await until(() => seen.some(([l, p]) => l === '[Join Announcement] Wilson' && p === 'caves'))
    expect(seen.some(([l, p]) => l === 'Starting master' && p === 'master')).toBe(true)
    // parseLine gets the shard's own line, without the label the log view shows
    expect(seen.some(([l]) => l.startsWith('['))).toBe(true)
    expect(seen.every(([l]) => !l.startsWith('[Surface]') && !l.startsWith('[Caves]'))).toBe(true)
    expect(await c.players!('c1')).toEqual([{ name: 'Wilson' }])
    expect(await c.command!('c1', 'hello')).toBe(true)
    expect(await c.command!('c1', 'hello', 'nope')).toBe(false)
    const st = await c.stop('c1')
    expect(st).toMatchObject({ success: true, killed: false })
    expect(await c.state('c1')).toBe('stopped')
    expect(states).toEqual(['starting', 'running', 'stopping', 'stopped'])
  })
})
