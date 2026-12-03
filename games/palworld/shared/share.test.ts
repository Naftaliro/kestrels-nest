import { describe, it, expect } from 'vitest'
import { buildShareBundle, previewLines, shareableSettings } from './share'

describe('Palworld share codes', () => {
  const plain = { ServerName: 'Pals', AdminPassword: 'secret-admin', ServerPassword: 'join', ExpRate: '2.000000', bIsPvP: 'True', DeathPenalty: 'Item', RESTAPIPort: '8212', CrossplayPlatforms: '(Steam,Xbox)' }

  it('keeps only client-safe settings, typed', () => {
    const s = shareableSettings(plain, 8)
    expect(s).toMatchObject({ ServerName: 'Pals', ExpRate: 2, bIsPvP: true, DeathPenalty: 'Item', ServerPlayerMaxNum: 8 })
    expect(s).not.toHaveProperty('AdminPassword')
    expect(s).not.toHaveProperty('ServerPassword')
    expect(s).not.toHaveProperty('RESTAPIPort')
    expect(JSON.stringify(s)).not.toContain('secret-admin')
  })

  it('puts the join password in only when asked, never the admin password', () => {
    const settings = shareableSettings(plain)
    const without = buildShareBundle({ title: 'Pals', address: '1.2.3.4', port: 8211, settings, mods: [] })
    expect(without.server).toEqual({ address: '1.2.3.4', port: 8211 })
    const withPw = buildShareBundle({ address: '1.2.3.4', port: 8211, password: 'join', settings, mods: [] })
    expect(withPw.server?.password).toBe('join')
    expect(JSON.stringify(withPw)).not.toContain('secret-admin')
    expect(buildShareBundle({ port: 8211, settings, mods: [] }).server).toBeUndefined()
  })

  it('lists Workshop mods by their item id, others by package name', () => {
    const b = buildShareBundle({ port: 8211, settings: {}, mods: [
      { packageName: 'BetterPals', workshopId: '3412345678', side: 'server', name: 'Better Pals', version: '1.2' },
      { packageName: 'LocalThing', side: 'both' },
    ] })
    expect(b.game).toBe('palworld')
    expect(b.mods).toEqual([
      { source: 'workshop', id: '3412345678', side: 'server', name: 'Better Pals', version: '1.2' },
      { source: 'custom', id: 'LocalThing', side: 'both' },
    ])
  })

  it('explains a code in plain words', () => {
    const b = buildShareBundle({ address: 'pals.example.net', port: 8211, password: 'join', settings: shareableSettings(plain, 8), mods: [] })
    const lines = previewLines(b)
    expect(lines[0]).toBe('Server: pals.example.net:8211 (the join password is included)')
    expect(lines).toContain('Rates: Experience x2')
    expect(lines).toContain('When you die you drop items.')
    expect(lines).toContain('PvP is on.')
    expect(lines).toContain('Up to 8 players.')
    expect(lines.at(-1)).toMatch(/Join Multiplayer Game/)
  })
})
