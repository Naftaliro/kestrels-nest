import { describe, it, expect } from 'vitest'
import { readFileSync } from 'fs'
import { join } from 'path'
import { SevenDaysLogTracker, READY_PATTERN } from './logParser'

// the real V3.4.0 Windows server: start, one modlet, ready, on Steam, saveworld, shutdown
// (addresses and ids replaced)
const LOG = readFileSync(join(__dirname, 'fixtures', 'server-v3.4.0-windows.txt'), 'utf-8').split(/\r?\n/)

describe('reading the server log', () => {
  it('follows a real start: version, mods, ready, then on the server list', () => {
    const t = new SevenDaysLogTracker()
    const events = LOG.flatMap(l => t.feed(l))
    expect(t.version).toBe('V 3.4.0 (b10)')
    expect(t.mods.map(m => m.name)).toEqual(['KNTestModlet', 'TFP_Harmony', 'TFP_CommandExtensions', 'TFP_MarkersExample'])
    expect(t.mods[0].version).toBe('1.0.0')
    expect(t.ready).toBe(true)
    expect(t.joinable).toBe(true)
    const kinds = events.map(e => e.kind)
    expect(kinds.indexOf('ready')).toBeLessThan(kinds.indexOf('joinable'))
    expect(kinds).toContain('saved')
    // the errors every V3.4.0 server logs (EOS device id, Xbox Live) don't count as problems
    expect(t.problems).toEqual([])
    expect(LOG.filter(l => READY_PATTERN.test(l))).toHaveLength(1)
  })
  it('turns players joining and leaving into events', () => {
    const t = new SevenDaysLogTracker()
    expect(t.feed("2026-12-04T10:00:00 100.0 INF GMSG: Player 'Bob' joined the game")).toEqual([{ kind: 'player-joined', name: 'Bob' }])
    expect([...t.players]).toEqual(['Bob'])
    expect(t.feed("2026-12-04T10:05:00 400.0 INF GMSG: Player 'Bob' left the game")).toEqual([{ kind: 'player-left', name: 'Bob' }])
    expect(t.players.size).toBe(0)
  })
  it('says in plain words why it could not start', () => {
    const t = new SevenDaysLogTracker()
    const ev = t.feed('2026-12-04T10:00:00 1.0 ERR Error parsing configfile: XmlException at line 3')
    expect(ev[0]).toMatchObject({ kind: 'problem', fatal: true, message: expect.stringMatching(/couldn't read its settings file/) })
    expect(t.feed('2026-12-04T10:00:01 1.1 EXC NullReferenceException: boom')[0]).toMatchObject({ kind: 'problem', message: 'NullReferenceException: boom' })
    expect(t.feed('ERROR: Shader Unlit/Texture shader is not supported on this GPU')).toEqual([])
  })
})
