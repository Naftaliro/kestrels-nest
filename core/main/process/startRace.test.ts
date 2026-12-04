// Review M1 and M2: a server must never be started twice. A second Start while the first is
// still in its checks or spawning is refused (M1), and starts wait until the servers left
// running by an earlier run of the app have been looked for (M2).
import { describe, it, expect } from 'vitest'
import { EventEmitter } from 'events'
import { mkdtempSync, mkdirSync, writeFileSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import { ProcessSupervisor } from './supervisor'
import { supervisedController } from './supervisedController'
import type { CoreContext, ServerProfileBase, SupervisedServer } from '../../../shared/games/types'

// a spawn that never really starts anything: 'spawn' fires on the next tick
function fakeSpawn() {
  const calls: string[] = []
  const spawn = ((exe: string) => {
    calls.push(exe)
    const child = new EventEmitter() as EventEmitter & { pid: number; stdout: EventEmitter; stderr: EventEmitter; stdin: null; unref(): void }
    child.pid = 40000 + calls.length
    child.stdout = new EventEmitter()
    child.stderr = new EventEmitter()
    child.stdin = null
    child.unref = () => {}
    setTimeout(() => child.emit('spawn'), 5)
    return child
  }) as unknown as typeof import('child_process').spawn
  return { spawn, calls }
}

const ctxOf = (dir: string): CoreContext => ({ os: 'win32', dataDir: dir, steamcmdDir: '', log: { info() {}, warn() {}, error() {} } })

function game(dir: string, beforeStart?: () => Promise<string | void>): SupervisedServer {
  const profile: ServerProfileBase = { id: 's1', name: 'Test', installDir: dir }
  return {
    kind: 'supervised',
    profiles: async () => [profile],
    buildLaunch: () => ({ exe: join(dir, 'server.exe'), args: [], cwd: dir }),
    readyPattern: /ready/,
    dataPaths: () => [],
    ...(beforeStart ? { beforeStart } : {}),
  }
}

describe('M1: two Starts of the same server at once', () => {
  it('the supervisor spawns only one copy', async () => {
    const { spawn, calls } = fakeSpawn()
    const sup = new ProcessSupervisor({ killTree: async () => {}, spawn, os: 'win32' })
    const spec = { exe: 'C:\\srv\\server.exe', args: [], cwd: 'C:\\srv' }
    const results = await Promise.allSettled([sup.start('s1', spec, { readyPattern: /x/ }), sup.start('s1', spec, { readyPattern: /x/ })])
    expect(results.map(r => r.status).sort()).toEqual(['fulfilled', 'rejected'])
    expect(calls).toHaveLength(1)
  })

  it('the controller refuses a second Start while the first is still in its checks', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'gh-race-'))
    const { spawn, calls } = fakeSpawn()
    let release!: () => void
    const gate = new Promise<void>(r => { release = r })
    const c = supervisedController(game(dir, async () => { await gate }), () => ctxOf(dir), { killTree: async () => {}, spawn, os: 'win32' })
    const first = c.start('s1')
    const second = await c.start('s1')
    expect(second.success).toBe(false)
    release()
    expect(await first).toEqual({ success: true })
    expect(calls).toHaveLength(1)
    // and once it runs, a third Start is refused too
    expect((await c.start('s1')).success).toBe(false)
    expect(calls).toHaveLength(1)
  })

  it('a failed start lets the next one through', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'gh-race-'))
    const { spawn, calls } = fakeSpawn()
    let n = 0
    const c = supervisedController(game(dir, async () => (n++ === 0 ? 'Not yet.' : undefined)), () => ctxOf(dir), { killTree: async () => {}, spawn, os: 'win32' })
    expect(await c.start('s1')).toEqual({ success: false, message: 'Not yet.' })
    expect(await c.start('s1')).toEqual({ success: true })
    expect(calls).toHaveLength(1)
  })
})

describe('M2: Start while servers left running are still being looked for', () => {
  it('waits for the search, then sees the old server and does not start a second copy', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'gh-adoptrace-'))
    const runDir = join(dir, 'run')
    mkdirSync(runDir)
    const exe = join(dir, 'server.exe')
    writeFileSync(join(runDir, 's1.json'), JSON.stringify({ profileId: 's1', pid: 31337, exe, startedAt: new Date().toISOString(), logFiles: [] }))
    const { spawn, calls } = fakeSpawn()
    let answer!: (p: string) => void
    const slowPath = new Promise<string>(r => { answer = r })
    const c = supervisedController(game(dir), () => ctxOf(dir), {
      killTree: async () => {}, spawn, os: 'win32', runDir,
      isPidAlive: pid => pid === 31337,
      // the PowerShell lookup takes its time on Windows
      processPath: () => slowPath,
      pollMs: 60_000,
    })
    const adoption = c.adoptRunning()
    expect(c.checkingLeftRunning()).toBe(true)
    const start = c.start('s1')
    const state = c.state('s1')
    await new Promise(r => setTimeout(r, 20))
    expect(calls).toHaveLength(0)
    answer(exe)
    expect(await adoption).toEqual(['s1'])
    const r = await start
    expect(r.success).toBe(false)
    expect(r.message).toMatch(/already running/)
    expect(await state).toBe('running')
    expect(calls).toHaveLength(0)
    expect(c.checkingLeftRunning()).toBe(false)
    c.supervisor.release('s1')
  })

  it('starts normally when nothing was left running', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'gh-adoptrace-'))
    const { spawn, calls } = fakeSpawn()
    const c = supervisedController(game(dir), () => ctxOf(dir), { killTree: async () => {}, spawn, os: 'win32', runDir: join(dir, 'run') })
    void c.adoptRunning()
    expect(await c.start('s1')).toEqual({ success: true })
    expect(calls).toHaveLength(1)
  })
})

describe('M6: starts wait for the startup recovery of half-done mod changes', () => {
  it('no server starts until the recovery is done', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'gh-recwait-'))
    const { spawn, calls } = fakeSpawn()
    let finish!: () => void
    const recovery = new Promise<void>(r => { finish = r })
    const c = supervisedController(game(dir), () => ctxOf(dir), { killTree: async () => {}, spawn, os: 'win32', waitBeforeStart: () => recovery })
    const start = c.start('s1')
    await new Promise(r => setTimeout(r, 20))
    expect(calls).toHaveLength(0)
    finish()
    expect(await start).toEqual({ success: true })
    expect(calls).toHaveLength(1)
  })
})
