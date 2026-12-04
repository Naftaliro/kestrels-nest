import { describe, it, expect } from 'vitest'
import { readFileSync } from 'fs'
import { join } from 'path'
import { READY_PATTERN, SatisfactoryLogTracker, stripLogPrefix } from './logParser'

// stdout of a real 1.2.5.2 Windows server (CL 523335): first start, API claimed, new game made,
// saved, upload + load, shut down through the API (user folder renamed)
const CAPTURE = readFileSync(join(__dirname, 'fixtures', 'server-stdout-1.2.5.txt'), 'utf8').split(/\r?\n/).filter(Boolean)

describe('the real stdout capture', () => {
  it('finds ready once, the fingerprint, the world loaded and the remote shutdown, and no problems', () => {
    const t = new SatisfactoryLogTracker()
    const events = CAPTURE.flatMap(l => t.feed(l))
    expect(events.filter(e => e.kind === 'ready')).toHaveLength(1)
    expect(events.filter(e => e.kind === 'joinable')).toHaveLength(1)
    expect(t.fingerprint).toBe('hJ2CVWxkDaCpPS3pK4aHNAXrz97c/fncjjYMewU/8XE=')
    expect(t.listening).toEqual({ address: '127.0.0.1', port: 7777 })
    expect(t.remoteShutdown).toBe(true)
    // the engine's own harmless errors (online schema, string tables) aren't problems
    expect(t.problems).toEqual([])
  })

  it('the entry map a new server sits on is not a world (joinable only after the real map)', () => {
    const t = new SatisfactoryLogTracker()
    const firstLoaded = CAPTURE.findIndex(l => /level loading is done/.test(l))
    const before = CAPTURE.slice(0, firstLoaded + 1).flatMap(l => t.feed(l))
    expect(before.some(e => e.kind === 'joinable')).toBe(false)
  })

  it('ready comes from a line the capture really has', () => {
    expect(CAPTURE.some(l => READY_PATTERN.test(l))).toBe(true)
  })
})

describe('the log file (timestamped lines)', () => {
  it('strips the prefix and reads joins (UE line, log file only)', () => {
    expect(stripLogPrefix('[2026.12.04-14.56.51:237][  0]LogServer: Display: Server API listening on 127.0.0.1:7777')).toBe('LogServer: Display: Server API listening on 127.0.0.1:7777')
    const t = new SatisfactoryLogTracker()
    t.feed('[2026.12.04-14.56.51:237][  0]LogServer: Display: Server API listening on 127.0.0.1:7777')
    // the same line from stdout too: still one ready
    expect(t.feed('LogServer: Display: Server API listening on 127.0.0.1:7777')).toEqual([])
    expect(t.feed('[2026.12.04-15.00.00:000][ 99]LogNet: Join succeeded: Pioneer One')).toEqual([])
    t.feed('LogNet: Join succeeded: Second')
    expect(t.trimPlayers(1)).toEqual(['Pioneer One'])
    expect(t.players).toEqual(['Second'])
  })

  it('reports a crash as fatal and a taken port plainly, once each', () => {
    const t = new SatisfactoryLogTracker()
    const a = t.feed('LogWindows: Error: Fatal error: [File:Unknown] [Line: 0]')
    expect(a).toEqual([expect.objectContaining({ kind: 'problem', fatal: true })])
    expect(t.feed('LogWindows: Error: Fatal error: again')).toEqual([])
    expect(t.feed('LogNet: Warning: Could not create socket for bind address 127.0.0.1, got error SE_EADDRINUSE')[0]).toMatchObject({ kind: 'problem' })
  })
})

// the log file of a real start where the app made the world through the API (key lines only):
// no "loading is done" line at all, so joinable comes from the map load
const LOGFILE = readFileSync(join(__dirname, 'fixtures', 'server-logfile-1.2.5.txt'), 'utf8').split(/\r?\n/).filter(Boolean)

describe('the real log file of a new world made through the API', () => {
  it('is joinable once the world map has loaded, not at the entry map', () => {
    const t = new SatisfactoryLogTracker()
    const entry = LOGFILE.findIndex(l => /Load map complete \/Game\/FactoryGame\/Map\/DedicatedserverEntry/.test(l))
    expect(LOGFILE.slice(0, entry + 1).flatMap(l => t.feed(l)).some(e => e.kind === 'joinable')).toBe(false)
    const rest = LOGFILE.slice(entry + 1).flatMap(l => t.feed(l))
    expect(rest.filter(e => e.kind === 'joinable')).toHaveLength(1)
    expect(t.fingerprint).toBe('p0dyiaASMYSBGBmYVteJu99juakjT1cSpmxMxAsCHsI=')
    expect(t.problems).toEqual([])
  })
})
