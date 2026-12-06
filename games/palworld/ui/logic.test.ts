import { describe, it, expect } from 'vitest'
import { serverStatus, milestones, players, ago, snapshotReason, createProblems, worldLine, CONSOLE_FRIENDS_HELP, THIRD_PARTY_TOOLS, PALWORLD_ONBOARDING } from './logic'

const live = (o = {}) => ({ ready: false, players: [], problems: [], ...o })

describe('Palworld screen wording', () => {
  it('walks through starting, ready and controllable', () => {
    expect(serverStatus('starting', null).label).toBe('Starting')
    expect(serverStatus('running', live({ ready: true })).label).toBe('Ready to join')
    expect(serverStatus('running', live({ ready: true, apiProblem: 'Unauthorized.' })).tone).toBe('danger')
    expect(serverStatus('crashed', live({ problems: ['Port in use'] })).detail).toBe('Port in use')
    expect(milestones('running', live({ ready: true, version: 'v0.6' })).every(m => m.done)).toBe(true)
    expect(milestones('running', live({ ready: true })).map(m => m.done)).toEqual([true, true, false])
    expect(milestones('stopped', null).some(m => m.done)).toBe(false)
  })

  it('says numbers and times plainly', () => {
    expect(players(0)).toBe('Nobody online')
    expect(players(1)).toBe('1 player online')
    expect(players(3)).toBe('3 players online')
    expect(ago(1000, 1000 + 30_000)).toBe('just now')
    expect(ago(0, 5 * 60_000)).toBe('5 minutes ago')
    expect(ago(0, 3 * 3600_000)).toBe('3 hours ago')
    expect(snapshotReason('stop')).toBe('When the server stopped')
    expect(snapshotReason('before-import', true)).toBe('Before bringing in a co-op world')
    expect(snapshotReason('before-restore', true)).toBe('Before a restore')
  })

  it('checks a new server', () => {
    expect(createProblems({ name: 'Pals', password: '', players: 8 })).toEqual({})
    expect(createProblems({ name: ' ', password: 'a b', players: 40 })).toEqual({ name: 'Give it a name.', password: 'No spaces or " in the password.', players: 'Between 1 and 32 players.' })
  })

  it('explains a world, the console switch and the community tools', () => {
    expect(worldLine(null)).toMatch(/first time it starts/)
    expect(worldLine({ id: 'A'.repeat(32), saved: false, players: 0, gameBackups: 0 })).toMatch(/not saved yet/)
    expect(worldLine({ id: 'ABCDEF12'.repeat(4), saved: true, players: 2, gameBackups: 1 })).toBe('Saved world: 2 players have joined it. Palworld keeps 1 backup of its own too.')
    expect(worldLine({ id: 'ABCDEF12'.repeat(4), saved: true, players: 0, gameBackups: 0 })).toBe('Saved world: nobody has joined it yet.')
    expect(CONSOLE_FRIENDS_HELP.join(' ')).toMatch(/hairpin/i)
    expect(THIRD_PARTY_TOOLS.every(t => t.url.startsWith('https://'))).toBe(true)
    expect(PALWORLD_ONBOARDING.host.tab).toBe('server')
  })
})
