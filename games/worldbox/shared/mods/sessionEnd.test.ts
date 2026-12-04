import { describe, expect, it } from 'vitest'
import { readFileSync } from 'fs'
import { join } from 'path'
import { appEventsScript, describeSessionEnd, lastSessionEnd, logEndedCleanly, parseAppEvents } from './sessionEnd'

// the fixture is a normal session: it ends with Unity's shutdown block
const clean = readFileSync(join(__dirname, '__fixtures__', 'Player.sample.log'), 'utf8').split(/\r?\n/)
// the same session cut off mid-game, the way a freeze or a crash leaves it
const sample = clean.slice(0, clean.findIndex(l => l.startsWith('Memory Statistics:')))
const T = Date.UTC(2026, 10, 30, 10, 47, 53)
const H = 3_600_000

describe('session end', () => {
  it('tells a normal shutdown from a log that just stops', () => {
    expect(logEndedCleanly(clean)).toBe(true)
    expect(logEndedCleanly(sample)).toBe(false)
    expect(logEndedCleanly([...sample, '[CoreScale] Battalion compression consolidated 6 soldiers'])).toBe(false)
  })

  it('reports a freeze from the Windows hang event, even hours after the log stopped', () => {
    const s = lastSessionEnd({ endedCleanly: false, totalLines: sample.length, logModifiedAt: T, gameRunning: false, events: [{ kind: 'crash', time: T - 30 * H }, { kind: 'hang', time: T + 2.4 * H }] })
    expect(s).toEqual({ kind: 'froze', at: T + 2.4 * H, logEndedAt: T })
    const text = describeSessionEnd(s!, ms => new Date(ms).toISOString().slice(11, 16))
    expect(text).toBe('WorldBox stopped responding and was closed at 13:11. Its log stopped at 10:47, so it was probably frozen from then on.')
  })

  it('reports a crash, or an unexplained stop when Windows has nothing', () => {
    expect(lastSessionEnd({ endedCleanly: false, totalLines: sample.length, logModifiedAt: T, gameRunning: false, events: [{ kind: 'crash', time: T + 1000 }] })?.kind).toBe('crashed')
    expect(lastSessionEnd({ endedCleanly: false, totalLines: sample.length, logModifiedAt: T, gameRunning: false, events: [] })).toEqual({ kind: 'closed', at: T, logEndedAt: T })
  })

  it('says nothing while the game runs, after a normal exit, or for a tiny log', () => {
    expect(lastSessionEnd({ endedCleanly: false, totalLines: sample.length, logModifiedAt: T, gameRunning: true, events: [{ kind: 'hang', time: T }] })).toBeNull()
    expect(lastSessionEnd({ endedCleanly: true, totalLines: clean.length, logModifiedAt: T, gameRunning: false, events: [{ kind: 'hang', time: T }] })).toBeNull()
    expect(lastSessionEnd({ endedCleanly: false, totalLines: 2, logModifiedAt: T, gameRunning: false, events: [] })).toBeNull()
  })

  it('reads the script output and drops anything malformed', () => {
    expect(parseAppEvents([{ t: 5, k: 'hang' }, { t: 2, k: 'crash' }, { t: 'x', k: 'hang' }, { t: 3, k: 'other' }, null])).toEqual([{ kind: 'crash', time: 2 }, { kind: 'hang', time: 5 }])
    expect(parseAppEvents({ t: 7, k: 'hang' })).toEqual([{ kind: 'hang', time: 7 }])
    expect(parseAppEvents('nope')).toEqual([])
  })

  it('builds a constant script around a clamped whole number', () => {
    expect(appEventsScript(48)).toContain('AddHours(-48)')
    expect(appEventsScript(1e9)).toContain('AddHours(-336)')
    expect(appEventsScript(Number.NaN)).toContain('AddHours(-48)')
    expect(appEventsScript(2.7)).toContain('AddHours(-2)')
    expect(appEventsScript(48)).toContain("-ieq 'worldbox.exe'")
  })
})
