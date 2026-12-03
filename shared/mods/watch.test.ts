import { describe, it, expect } from 'vitest'
import { judgeSession, updateWarning, observeBuild } from './watch'

const T0 = Date.UTC(2026, 11, 3, 12, 0, 0)
const min = (m: number) => T0 + m * 60000

describe('clean sessions', () => {
  const end = (m: number, exit: 'stopped' | 'crashed' | 'exited' = 'exited') => ({ targetKey: 'client', profileId: 'p-1', startedAt: T0, endedAt: min(m), exit })

  it('counts a long run that quit normally as clean', () => {
    expect(judgeSession(end(42), 'client', null)).toEqual({ clean: true, reason: 'ran 42 minutes and quit normally', minutes: 42 })
    expect(judgeSession(end(25, 'stopped'), 'server', null).clean).toBe(true)
  })

  it('a short run is not proof that it works', () => {
    const v = judgeSession(end(3), 'client', null)
    expect(v.clean).toBe(false)
    expect(v.reason).toMatch(/only ran 3 minutes/)
    expect(judgeSession(end(15, 'stopped'), 'server', null).clean).toBe(false)
    expect(judgeSession(end(6), 'client', null, 5).clean).toBe(true)
  })

  it('a crash or a log with a failed mod is never clean, however long it ran', () => {
    expect(judgeSession(end(120, 'crashed'), 'server', null)).toMatchObject({ clean: false, reason: 'crashed after 120 minutes' })
    const crash = { crashed: true, summary: '1 mod failed to load', suspects: [] }
    expect(judgeSession(end(60), 'client', crash)).toMatchObject({ clean: false, reason: 'the log shows a problem: 1 mod failed to load' })
    // a log that was read and is fine
    expect(judgeSession(end(60), 'client', { crashed: false, summary: '', suspects: [] }).clean).toBe(true)
  })
})

describe('update warnings', () => {
  it('remembers the first build without warning', () => {
    const r = observeBuild({}, '100', new Date(T0))
    expect(r).toEqual({ state: { seenBuild: '100' }, changed: false })
  })

  it('notices a new build once', () => {
    const a = observeBuild({ seenBuild: '100' }, '101', new Date(T0))
    expect(a.changed).toBe(true)
    expect(a.state).toMatchObject({ seenBuild: '101', previousBuild: '100' })
    expect(observeBuild(a.state, '101', new Date(T0)).changed).toBe(false)
    // an unreadable manifest changes nothing
    expect(observeBuild(a.state, undefined, new Date(T0)).state).toBe(a.state)
  })

  it('warns when the build moved past the last clean run of a modded profile', () => {
    expect(updateWarning({ currentBuild: '101', state: { seenBuild: '101' }, lastGoodBuild: '100', modded: true })).toEqual({ warn: true, fromBuild: '100', toBuild: '101' })
    // same build as the clean run
    expect(updateWarning({ currentBuild: '101', state: {}, lastGoodBuild: '101', modded: true }).warn).toBe(false)
    // vanilla: nothing to break
    expect(updateWarning({ currentBuild: '101', state: {}, lastGoodBuild: '100', modded: false }).warn).toBe(false)
  })

  it('falls back to the build seen before the update when the profile never ran clean', () => {
    expect(updateWarning({ currentBuild: '101', state: { seenBuild: '101', previousBuild: '100' }, modded: true })).toMatchObject({ warn: true, fromBuild: '100' })
    expect(updateWarning({ currentBuild: '101', state: { seenBuild: '101' }, modded: true }).warn).toBe(false)
  })

  it('"Play anyway" silences this build only', () => {
    const state = { seenBuild: '101', previousBuild: '100', ackBuild: '101' }
    expect(updateWarning({ currentBuild: '101', state, lastGoodBuild: '100', modded: true }).warn).toBe(false)
    expect(updateWarning({ currentBuild: '102', state: { ...state, seenBuild: '102' }, lastGoodBuild: '100', modded: true }).warn).toBe(true)
  })
})
