import { describe, it, expect } from 'vitest'
import { createProblems, matchLine, matchSummary, milestones, players, serverStatus, snapshotReason, worldLine } from './logic'

describe('Satisfactory screen words', () => {
  it('says where a start is', () => {
    expect(serverStatus('running', { phase: 'making-world', players: 0, problems: [] })).toMatchObject({ label: 'Starting', detail: expect.stringContaining('new world') })
    expect(serverStatus('running', { phase: 'ready', players: 0, problems: [], paused: true }).detail).toContain('paused')
    expect(serverStatus('running', { phase: 'problem', players: 0, problems: [], apiProblem: 'Wrong password.' })).toMatchObject({ tone: 'danger' })
    expect(milestones('running', { phase: 'loading-world', players: 0, problems: [] }).map(m => m.done)).toEqual([true, true, false])
  })

  it('counts players with the limit', () => {
    expect(players(0)).toBe('Nobody online')
    expect(players(2, 8)).toBe('2 players online (room for 8)')
  })

  it('names snapshots and worlds', () => {
    expect(snapshotReason('before-upload')).toBe('Before loading an uploaded save')
    expect(worldLine(null, 'Base')).toContain('not made yet')
    expect(worldLine({ session: 'Base', saves: 3, playSeconds: 3720 }, 'Base')).toBe('World "Base": 3 saves, 1 h 2 min played.')
  })

  it('says what to do about mods', () => {
    expect(matchLine({ reference: 'SML', want: '3.12.1', state: 'missing' })).toBe("SML 3.12.1: you don't have it")
    expect(matchLine({ reference: 'SML', want: '3.12.1', have: '3.11.0', state: 'different' })).toContain('you have 3.11.0')
    expect(matchSummary([])).toMatchObject({ tone: 'success' })
    expect(matchSummary([{ reference: 'A', state: 'extra', have: '1' }]).text).toBe('1 mod to sort out before you can join.')
  })

  it('checks the new server form', () => {
    expect(createProblems({ name: '', adminPassword: '', joinPassword: '', maxPlayers: 4 })).toEqual({ name: 'Give it a name.' })
    expect(createProblems({ name: 'A', adminPassword: 'abc', joinPassword: 'abc', maxPlayers: 99 })).toEqual({ adminPassword: expect.any(String), joinPassword: expect.any(String), maxPlayers: expect.any(String) })
  })
})
