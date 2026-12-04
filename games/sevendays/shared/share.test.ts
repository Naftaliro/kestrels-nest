import { describe, it, expect } from 'vitest'
import { bundleProblem, cleanBundle } from '../../../shared/share/shareCode'
import { buildShareBundle, shareableSettings, previewLines, modsPlayersNeed, readExtra } from './share'

const plain = {
  ServerName: 'Friday', ServerPassword: 'secret', TelnetPassword: 'tp', TelnetPort: '8081', UserDataFolder: 'C:\\x',
  GameWorld: 'Navezgane', SandboxCode: 'AAAEABEACEADEARKBNE', PlayerKillingMode: '0', ServerMaxPlayerCount: '6', EACEnabled: 'false', BuildCreate: 'false',
}

describe('7 Days share codes', () => {
  it('only shares what friends care about, never passwords or folders', () => {
    const s = shareableSettings(plain)
    expect(s).toEqual({ ServerName: 'Friday', GameWorld: 'Navezgane', SandboxCode: 'AAAEABEACEADEARKBNE', PlayerKillingMode: 0, ServerMaxPlayerCount: 6, EACEnabled: false, BuildCreate: false })
    expect(JSON.stringify(s)).not.toMatch(/secret|tp|KNTest|8081/)
  })
  it('lists the mods players need with where to get them, and server-only ones apart', () => {
    const b = buildShareBundle({
      title: 'Friday', version: 'V 3.4.0 (b10)', address: '203.0.113.7', port: 26900, settings: shareableSettings(plain),
      mods: [
        { id: 'KN_Stacks', name: 'Bigger stacks', playersNeedIt: false },
        { id: 'Guns', name: 'More guns', version: '2.0', playersNeedIt: true, author: 'Someone', website: 'https://example.com/guns' },
        { id: 'bad id!', name: 'x', playersNeedIt: true },
      ],
    })
    expect(bundleProblem(b)).toBeNull()
    const clean = cleanBundle(b)
    expect(clean.mods).toEqual([
      { source: 'custom', id: 'KN_Stacks', side: 'server', name: 'Bigger stacks' },
      { source: 'custom', id: 'Guns', side: 'both', name: 'More guns', version: '2.0' },
    ])
    expect(modsPlayersNeed(clean)).toEqual([{ id: 'Guns', name: 'More guns', version: '2.0', author: 'Someone', website: 'https://example.com/guns' }])
    expect(readExtra(clean.extra).eacOff).toBe(true)
    const lines = previewLines(clean)
    expect(lines).toContain('Server: 203.0.113.7:26900')
    expect(lines).toContain('Difficulty: Survivalist (Brutal)')
    expect(lines).toContain('No player killing.')
    expect(lines.find(l => l.startsWith('You need'))).toBe('You need this mod to join: More guns 2.0.')
    expect(lines.find(l => l.startsWith('Server-only'))).toMatch(/Bigger stacks/)
    expect(lines.some(l => /without EAC/.test(l))).toBe(true)
  })
  it('checks the extra part of a code from someone else', () => {
    expect(readExtra({ eacOff: 'yes', links: [{ id: '../x' }, { id: 'A', website: 'http://plain.example', author: 'x\ny' }] })).toEqual({ eacOff: false, links: [{ id: 'A', author: 'x y' }] })
    expect(readExtra(undefined)).toEqual({ eacOff: false, links: [] })
  })
  it('a vanilla server: nothing to install', () => {
    const b = buildShareBundle({ port: 26900, settings: shareableSettings({ ...plain, EACEnabled: 'true' }), mods: [] })
    expect(previewLines(b)).toContain('Nothing to install: join from 7 Days to Die, Join a Game, Connect to IP.')
  })
})
