import { describe, it, expect } from 'vitest'
import { serverStatus, milestones, choiceOf, changedOptions, createProblems, sideLabel, DST_ONBOARDING } from './logic'
import type { LiveInfo, ModOption } from './types'

const live = (master: boolean, caves: boolean | null): LiveInfo => ({ ready: { master, caves }, linked: !!caves, players: [], problems: [], notes: [] })

describe('DST screen logic', () => {
  it('says where a two-world start is', () => {
    expect(serverStatus('starting', live(true, false), true).detail).toMatch(/caves are loading/)
    expect(serverStatus('starting', null, false).detail).not.toMatch(/both/)
    expect(serverStatus('running', live(true, true), true).label).toBe('Ready to join')
    expect(serverStatus('crashed', { ...live(false, false), problems: ['Klei didn\'t accept the server token.'] }, true).detail).toMatch(/token/)
    expect(milestones('starting', live(true, false), true).map(m => m.done)).toEqual([true, false, false])
    expect(milestones('running', live(true, null), false).map(m => m.label)).toEqual(['Surface world up', 'Friends can join'])
  })

  it('mod options: the current choice, the default, and only what changed', () => {
    const o: ModOption = { name: 'size', label: 'Size', default: 40, choices: [{ label: '40', value: 40 }, { label: '99', value: 99 }] }
    expect(choiceOf(o, {})).toBe(0)
    expect(choiceOf(o, { size: 99 })).toBe(1)
    expect(choiceOf(o, { size: 7 })).toBe(0)
    const head: ModOption = { name: '', label: 'Heading', choices: [], heading: true }
    expect(changedOptions([head, o], {}, { size: 40 })).toEqual({})
    expect(changedOptions([head, o], {}, { size: 99 })).toEqual({ size: 99 })
    expect(changedOptions([o], { size: 99 }, { size: 40 })).toEqual({ size: 40 })
  })

  it('new server checks, sides, onboarding', () => {
    expect(createProblems({ name: ' ', password: 'a\nb', maxPlayers: 0 })).toEqual({ name: 'Give it a name.', password: expect.any(String), maxPlayers: expect.any(String) })
    expect(createProblems({ name: 'x', password: '', maxPlayers: 6 })).toEqual({})
    expect(sideLabel('all').label).toBe('Everyone')
    expect(sideLabel(undefined).label).toBe('Checking')
    expect(Object.keys(DST_ONBOARDING).sort()).toEqual(['host', 'join', 'play'])
  })
})
