import { describe, it, expect } from 'vitest'
import { mkdtempSync, writeFileSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import { supervisedController } from './supervisedController'
import type { CoreContext, ServerProfileBase, SupervisedServer } from '../../../shared/games/types'

// a pretend game whose server is node printing a few lines
describe('a supervised game server, end to end', () => {
  it('starts from the profile, follows players from the log, and stops', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'gh-ctl-'))
    const script = join(dir, 'srv.js')
    writeFileSync(script, `
      console.log('World loaded')
      setTimeout(() => console.log('Player Sam joined'), 100)
      setTimeout(() => console.log('Player Kim joined'), 150)
      setTimeout(() => console.log('Player Sam left'), 200)
      process.stdin.on('data', d => { if (String(d).includes('say')) console.log('Said ' + String(d).trim()); if (String(d).includes('quit')) process.exit(0) })
      setInterval(() => {}, 1000)
    `)
    const profile: ServerProfileBase = { id: 'p1', name: 'Test', installDir: dir }
    const provider: SupervisedServer = {
      kind: 'supervised',
      profiles: async () => [profile],
      buildLaunch: () => ({ exe: process.execPath, args: [script], cwd: dir, stop: { method: 'stdin', command: 'quit' } }),
      readyPattern: /World loaded/,
      parseLine: line => {
        const m = line.match(/^Player (\w+) (joined|left)$/)
        return m ? { kind: m[2] === 'joined' ? 'player-joined' : 'player-left', name: m[1] } : null
      },
      stopTimeoutMs: 5000,
      dataPaths: () => [],
    }
    const ctx: CoreContext = { os: 'win32', dataDir: dir, steamcmdDir: '', log: { info() {}, warn() {}, error() {} } }
    const c = supervisedController(provider, () => ctx, { killTree: async pid => { try { process.kill(pid) } catch { /* gone */ } } })
    expect(await c.start('p1')).toEqual({ success: true })
    const until = async (f: () => Promise<boolean>) => { for (let i = 0; i < 200 && !(await f()); i++) await new Promise(r => setTimeout(r, 25)) }
    await until(async () => (await c.players!('p1')).map(p => p.name).join() === 'Kim' && (await c.state('p1')) === 'running')
    expect(await c.players!('p1')).toEqual([{ name: 'Kim' }])
    expect(await c.start('nope')).toMatchObject({ success: false })
    // typing into its console
    expect(await c.command!('p1', 'say hi')).toBe(true)
    expect(await c.command!('nope', 'say hi')).toBe(false)
    await c.stop('p1')
    expect(await c.command!('p1', 'say hi')).toBe(false)
    expect(await c.state('p1')).toBe('stopped')
    expect(await c.players!('p1')).toEqual([])
  })
})
