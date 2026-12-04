import { describe, it, expect } from 'vitest'
import { serverStatus, milestones, players, snapshotReason, worldName, worldLine, difficultyName, createProblems, codeFor, sideLabel, WORLD_CHOICES, SEVENDAYS_ONBOARDING, NO_EAC_STEPS } from './logic'

const live = (o = {}) => ({ ready: false, joinable: false, players: [], mods: [], problems: [], ...o })
const ok = { name: 'A', password: '', maxPlayers: 8, world: 'Navezgane', seed: 'MyGame', preset: 'adventurer', customCode: '' }

describe('7 Days screen wording', () => {
  it('walks through starting, world loaded and on the server list', () => {
    expect(serverStatus('starting', null).label).toBe('Starting')
    expect(serverStatus('running', live({ ready: true })).label).toBe('Ready to join')
    expect(serverStatus('running', live({ ready: true, consoleProblem: 'No answer.' })).tone).toBe('danger')
    expect(serverStatus('crashed', live({ problems: ['Port in use'] })).detail).toBe('Port in use')
    expect(milestones('running', live({ ready: true })).map(m => m.done)).toEqual([true, true, false])
    expect(milestones('running', live({ ready: true, joinable: true })).every(m => m.done)).toBe(true)
    expect(players(0)).toBe('Nobody online')
    expect(players(2)).toBe('2 players online')
    expect(snapshotReason('stop')).toBe('When the server stopped')
    expect(snapshotReason('manual', true)).toBe('Before a restore')
  })
  it('names worlds and difficulties plainly', () => {
    expect(worldName('Pregen08k02')).toBe('Ready-made 8 km map no. 2')
    expect(WORLD_CHOICES.map(w => w.value)).toEqual(['Navezgane', 'Pregen06k01', 'Pregen06k02', 'Pregen08k01', 'Pregen08k02', 'RWG'])
    expect(worldLine(null)).toMatch(/first time it starts/)
    expect(worldLine({ world: 'Navezgane', game: 'MyGame', generated: false })).toBe('World: Navezgane (the hand-made map), save "MyGame".')
    expect(difficultyName('warrior')).toBe('Warrior')
    expect(difficultyName('custom')).toBe('Custom rules')
  })
  it('checks the New server dialog', () => {
    expect(createProblems(ok)).toEqual({})
    expect(createProblems({ ...ok, name: ' ', password: 'a b', maxPlayers: 0 })).toEqual({ name: 'Give it a name.', password: expect.any(String), maxPlayers: expect.any(String) })
    expect(createProblems({ ...ok, world: 'RWG', seed: '' }).seed).toBeTruthy()
    expect(createProblems({ ...ok, preset: 'custom', customCode: 'AAAJA' }).customCode).toBeTruthy()
    expect(codeFor('warrior', '')).toBe('AAAGABGACGADGARJ')
    expect(codeFor('custom', ' AAAJ ')).toBe('AAAJ')
  })
  it('says who needs a mod, and how to play without the anti-cheat', () => {
    expect(sideLabel({ side: 'server', playersNeedIt: false })).toEqual({ label: 'Server only', tone: 'success' })
    expect(sideLabel({ side: 'both', playersNeedIt: true }).label).toBe('Everyone needs it')
    expect(NO_EAC_STEPS.join(' ')).toMatch(/Launch game without EAC/)
    expect(Object.keys(SEVENDAYS_ONBOARDING).sort()).toEqual(['host', 'join', 'play'])
  })
})
