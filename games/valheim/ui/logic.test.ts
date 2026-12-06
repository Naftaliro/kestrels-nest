import { describe, it, expect } from 'vitest'
import { serverStatus, milestones, players, ago, createProblems, VALHEIM_ONBOARDING, snapshotReason, snapshotLabel } from './logic'
import { valheimGame } from '../module'
import { tabsFor } from '../../index'

const live = (o: Partial<Parameters<typeof serverStatus>[1] & object> = {}) => ({ ready: false, joinable: false, players: [], playerCount: 0, plugins: [], errors: [], ...o })

describe('Valheim screens, plain words', () => {
  it('a running server goes loaded -> ready to join, and says so', () => {
    expect(serverStatus('running', live()).label).toBe('Starting')
    expect(serverStatus('running', live({ ready: true })).label).toBe('Almost ready')
    expect(serverStatus('running', live({ ready: true, joinable: true, joinCode: '123456' }))).toMatchObject({ label: 'Ready to join', tone: 'success' })
    expect(serverStatus('crashed', live({ errors: ['Failed to load world'] })).detail).toBe('Failed to load world')
    expect(milestones('running', live({ ready: true })).map(m => m.done)).toEqual([true, true, false])
    expect(milestones('stopped', live({ ready: true, joinable: true })).every(m => !m.done)).toBe(true)
  })

  it('counts, times and reasons', () => {
    expect(players(0)).toBe('Nobody online')
    expect(players(2)).toBe('2 players online')
    expect(ago(Date.now() - 5 * 60_000)).toBe('5 minutes ago')
    expect(snapshotReason('stop')).toBe('When the server stopped')
    expect(snapshotReason('auto', true)).toBe('Before a restore')
  })

  it("an old undo point's label says when, not the backup's id", () => {
    expect(snapshotLabel('Before restoring 20261203-134233')).toBe(`Before going back to ${new Date(2026, 11, 3, 13, 42, 33).toLocaleString()}`)
    expect(snapshotLabel('Before going back to 12/3/2026, 1:42:33 PM')).toBe('Before going back to 12/3/2026, 1:42:33 PM')
    expect(snapshotLabel('My own name')).toBe('My own name')
    expect(snapshotLabel(undefined)).toBeUndefined()
  })

  it('checks a new server the way Valheim will', () => {
    expect(createProblems({ name: 'Vikings', world: 'Midgard', password: 'skal-123' })).toEqual({})
    expect(createProblems({ name: 'Vikings', world: 'Mid/gard', password: 'vik' })).toEqual({ world: expect.any(String), password: 'At least 5 characters.' })
    expect(createProblems({ name: 'Vikings Hall', world: 'W', password: 'vikings' }).password).toMatch(/part of the server name/)
  })

  it('the setup guide points at tabs Valheim has', () => {
    for (const step of Object.values(VALHEIM_ONBOARDING)) expect(tabsFor(valheimGame)).toContain(step.tab)
  })
})
