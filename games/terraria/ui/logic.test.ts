import { describe, it, expect } from 'vitest'
import { serverStatus, milestones, worldLine, createProblems, ago, players } from './logic'

describe('Terraria screens, in words', () => {
  it('status from the server state and its ready line', () => {
    expect(serverStatus('starting', null, true).detail).toMatch(/new world/)
    expect(serverStatus('running', { ready: true, players: [], problems: [] }, false)).toMatchObject({ label: 'Ready to join', tone: 'success' })
    expect(serverStatus('crashed', { ready: false, players: [], problems: ['Port 7777 is taken'] }, false).detail).toBe('Port 7777 is taken')
    expect(milestones('running', { ready: true, players: [], problems: [] }).every(m => m.done)).toBe(true)
  })
  it('the world line, made or to be made', () => {
    expect(worldLine(null, { name: 'Ours', size: 'medium', difficulty: 'expert', evil: 'crimson' })).toBe('New world "Ours" (Medium, Expert, Crimson) is made on the first start.')
    expect(worldLine({ file: 'A.wld', name: 'A', sizeBytes: 1, modifiedAtMs: 0, size: 'small', difficulty: 'classic', versionLabel: 'Terraria 1.4.4', modded: true }, null)).toBe('World "A" · Small · Classic · Terraria 1.4.4 · modded')
  })
  it('create form problems', () => {
    expect(createProblems({ name: '', players: 0, world: { name: '', size: 'small', difficulty: 'classic', evil: 'random' } })).toMatchObject({ name: expect.any(String), players: expect.any(String), worldName: expect.any(String) })
    expect(createProblems({ name: 'x', players: 8, world: null })).toEqual({})
    expect(ago(Date.now() - 5 * 60_000)).toBe('5 min ago')
    expect(players(1)).toBe('1 player on')
  })
})
