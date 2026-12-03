import { describe, it, expect } from 'vitest'
import { mkdtempSync, writeFileSync, existsSync, renameSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import { supervisedController } from './supervisedController'
import { createJsonAdminClient } from '../../../shared/net/adminApi'
import type { AdminApiProvider, CoreContext, ServerEvent, ServerProfileBase, SupervisedServer } from '../../../shared/games/types'

// A pretend game server: node with a tiny JSON admin API (players, save, shutdown), like
// Palworld's REST API. The test joins and removes players through its /test endpoints.
const SERVER = `
const http = require('http')
const players = []
let saved = 0
const refuse = process.argv[2] === 'refuse'
const srv = http.createServer((req, res) => {
  let body = ''
  req.on('data', d => body += d)
  req.on('end', () => {
    if (req.headers.authorization !== 'Basic ' + Buffer.from('admin:pw').toString('base64')) { res.statusCode = 401; return res.end('Unauthorized') }
    const u = req.url
    if (u === '/players') return res.end(JSON.stringify({ players }))
    if (u === '/test/join') { players.push(JSON.parse(body)); return res.end() }
    if (u === '/test/leave') { players.splice(0, 1); return res.end() }
    if (u === '/save') { saved++; return res.end() }
    if (u === '/shutdown') {
      if (refuse) { res.statusCode = 500; return res.end('nope') }
      res.end(); console.log('saved ' + saved + ' times, bye'); setTimeout(() => process.exit(0), 100); return
    }
    res.statusCode = 404; res.end()
  })
})
srv.listen(0, '127.0.0.1', () => console.log('READY ' + srv.address().port))
setInterval(() => {}, 1000)
`

function setup(mode: 'ok' | 'refuse' = 'ok') {
  const dir = mkdtempSync(join(tmpdir(), 'gh-admin-'))
  const script = join(dir, 'srv.js')
  writeFileSync(script, SERVER)
  let port = 0
  const profile: ServerProfileBase = { id: 'p1', name: 'Test', installDir: dir }
  const api = (): AdminApiProvider | null => {
    if (!port) return null
    const c = createJsonAdminClient({ baseUrl: `http://127.0.0.1:${port}`, auth: { user: 'admin', password: 'pw' }, fetch: globalThis.fetch as never, timeoutMs: 2000 })
    return {
      gracefulStop: async () => {
        let saved = false
        try { await c.post('save'); saved = true } catch { /* go on */ }
        try { await c.post('shutdown', { waittime: 1 }); return { saved, shutdownAccepted: true } } catch (e) { return { saved, shutdownAccepted: false, message: (e as Error).message } }
      },
      players: async () => ((await c.get<{ players: Array<{ name: string; userId: string }> }>('players')).players).map(p => ({ name: p.name, id: p.userId })),
    }
  }
  const provider: SupervisedServer = {
    kind: 'supervised',
    profiles: async () => [profile],
    buildLaunch: () => ({ exe: process.execPath, args: [script, mode], cwd: dir, stop: { method: 'admin-api' } }),
    readyPattern: /^READY/,
    parseLine: line => { const m = line.match(/^READY (\d+)/); if (m) port = Number(m[1]); return null },
    adminApi: () => api(),
    playerPollMs: 50,
    stopTimeoutMs: 3000,
    dataPaths: () => [],
  }
  const ctx: CoreContext = { os: 'win32', dataDir: dir, steamcmdDir: '', log: { info() {}, warn() {}, error() {} } }
  const events: ServerEvent[] = []
  const lines: string[] = []
  const c = supervisedController(provider, () => ctx, {
    killTree: async pid => { try { process.kill(pid) } catch { /* gone */ } },
    onEvent: (_id, e) => events.push(e),
    onLine: (_id, l) => lines.push(l),
    preStartDir: join(dir, 'prestart'),
  })
  const test = (path: string, body: unknown = {}) => fetch(`http://127.0.0.1:${port}/test/${path}`, { method: 'POST', body: JSON.stringify(body), headers: { authorization: 'Basic ' + Buffer.from('admin:pw').toString('base64') } })
  return { c, events, lines, test, provider, dir }
}

const until = async (f: () => boolean | Promise<boolean>, ms = 5000) => { const end = Date.now() + ms; while (!(await f())) { if (Date.now() > end) throw new Error('timed out'); await new Promise(r => setTimeout(r, 25)) } }

describe('servers stopped through an admin API', () => {
  it('polls players into join/leave events and stops with a confirmed save', async () => {
    const { c, events, test } = setup()
    expect(await c.start('p1')).toEqual({ success: true })
    await until(async () => (await c.state('p1')) === 'running')
    await test('join', { name: 'Sam', userId: 'steam_1' })
    await until(() => events.some(e => e.kind === 'player-joined'))
    expect(await c.players!('p1')).toEqual([{ name: 'Sam', id: 'steam_1' }])
    await test('join', { name: 'Kim', userId: 'steam_2' })
    await test('leave')
    await until(() => events.some(e => e.kind === 'player-left' && e.name === 'Sam'))
    const r = await c.stop('p1')
    expect(r).toMatchObject({ success: true, saved: true, killed: false })
    expect(await c.state('p1')).toBe('stopped')
    // Kim was still on: she leaves with the server
    expect(events.filter(e => e.kind === 'player-left').map(e => (e as { name: string }).name)).toEqual(['Sam', 'Kim'])
    expect(await c.players!('p1')).toEqual([])
  })

  it('says so when the API refused and the server had to be closed', async () => {
    const { c, lines } = setup('refuse')
    await c.start('p1')
    await until(async () => (await c.state('p1')) === 'running')
    const r = await c.stop('p1')
    expect(r).toMatchObject({ success: true, killed: true, saved: true })
    expect(r.message).toMatch(/didn't close in time/)
    expect(lines.some(l => /couldn't be asked to save and stop/.test(l))).toBe(true)
  })
})

describe('pre-start checks with a one-click fix and undo', () => {
  it('blocks the start, fixes, undoes, and remembers the undo point', async () => {
    const { c, provider, dir } = setup()
    const bad = join(dir, 'Override.sav')
    writeFileSync(bad, 'x')
    provider.preStart = {
      check: async () => existsSync(bad) ? [{ id: 'override', level: 'error', title: 'This world ignores your settings', message: 'A file overrides them.', fix: { label: 'Use my settings', explain: 'Sets it aside.', undoExplain: 'Puts it back.' } }] : [],
      fix: async () => { renameSync(bad, `${bad}.off`); return { success: true, undo: { problemId: 'override', label: 'Put the file back', data: { file: `${bad}.off` } } } },
      undo: async (_p, u) => { renameSync(u.data!.file, bad); return { success: true } },
    }
    const blocked = await c.start('p1')
    expect(blocked.success).toBe(false)
    expect(blocked.message).toMatch(/ignores your settings/)
    expect(blocked.problems?.[0].id).toBe('override')
    expect((await c.fixPreStart!('p1', 'nope')).success).toBe(false)
    const fixed = await c.fixPreStart!('p1', 'override')
    expect(fixed.success).toBe(true)
    expect(existsSync(bad)).toBe(false)
    expect(await c.preStartUndos!('p1')).toHaveLength(1)
    expect(await c.preStartChecks!('p1')).toEqual([])
    // undo puts it back, and the journal forgets it
    expect(await c.undoPreStartFix!('p1', fixed.undo!.id)).toEqual({ success: true })
    expect(existsSync(bad)).toBe(true)
    expect(await c.preStartUndos!('p1')).toEqual([])
    expect((await c.undoPreStartFix!('p1', fixed.undo!.id)).success).toBe(false)
    // fixed again, it starts; a fix while running is refused
    await c.fixPreStart!('p1', 'override')
    expect(await c.start('p1')).toEqual({ success: true })
    await until(async () => (await c.state('p1')) === 'running')
    writeFileSync(bad, 'x')
    expect((await c.fixPreStart!('p1', 'override')).message).toMatch(/Stop the server first/)
    await c.stop('p1')
  })
})
