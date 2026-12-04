import { describe, it, expect } from 'vitest'
import { preStartProblems, PROBLEM, disabledWorldOptionName } from './preStart'
import type { WorldInfo } from './saves'

const world = (o: Partial<WorldInfo> = {}): WorldInfo => ({ id: 'A'.repeat(32), path: 'x', active: true, saved: true, players: [], hasWorldOption: false, disabledWorldOptions: [], backups: [], sizeBytes: 1, ...o })

describe('Palworld pre-start checks', () => {
  it('is quiet when all is well', () => {
    expect(preStartProblems({ installed: true, activeWorld: world() })).toEqual([])
    expect(preStartProblems({ installed: true })).toEqual([])
  })

  it('stops a start when the server is not installed or another server is in the way', () => {
    const p = preStartProblems({ installed: false, installMessage: 'Missing PalServer.exe', clash: '"A" uses game port 8211 too.' })
    expect(p.map(x => [x.id, x.level])).toEqual([[PROBLEM.notInstalled, 'error'], [PROBLEM.portClash, 'error']])
    expect(p[0].message).toBe('Missing PalServer.exe')
    expect(p.every(x => !x.fix)).toBe(true)
  })

  it('offers "Use my settings" for a world with its own WorldOption.sav', () => {
    const [p] = preStartProblems({ installed: true, activeWorld: world({ hasWorldOption: true }) })
    expect(p.id).toBe(PROBLEM.worldOption)
    expect(p.level).toBe('error')
    expect(p.fix?.label).toBe('Use my settings')
    expect(p.fix?.explain).toMatch(/Nothing is deleted/)
    expect(p.fix?.undoExplain).toMatch(/back/)
    expect(p.details).toContain('Admin password (the app needs it)')
  })

  it('names a set-aside file so it sorts and says who did it', () => {
    expect(disabledWorldOptionName(new Date('2026-12-03T10:20:30.456Z'))).toBe('WorldOption.sav.disabled-by-kestrels-nest-20261203-102030')
  })
})
