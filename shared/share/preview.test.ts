// Review M3: the confirm step lists every mod (name, version, source, runs code) and every
// setting a code changes, not just a count.
import { describe, it, expect } from 'vitest'
import { sharePreview, previewSummary } from './preview'
import type { ShareBundle } from './shareCode'

const bundle: ShareBundle = {
  v: 1, game: 'valheim', title: 'Friday',
  mods: [
    { source: 'thunderstore', id: 'denikson-BepInExPack_Valheim', version: '5.4.2202', side: 'both' },
    { source: 'thunderstore', id: 'ValheimModding-Jotunn', version: '2.20.0', side: 'both', name: 'Jotunn' },
    { source: 'thunderstore', id: 'Evil-NotAStealer', version: '1.0.0', side: 'client', name: 'Totally Fine\nMod' },
    { source: 'thunderstore', id: 'Host-ServerTool', version: '1.0.0', side: 'server' },
    { source: 'workshop', id: '2392709985', side: 'client', name: 'tsarslib (off)' },
    { source: 'local', id: 'MyFix', side: 'client' },
  ],
  configs: { 'com.jotunn.cfg': { 'General.Debug': false, 'General.Name': 'x' } },
}

describe('share preview', () => {
  it('lists every mod with its version and source, flags code, and marks server-only and off', () => {
    const p = sharePreview(bundle)
    expect(p.mods.map(m => [m.name, m.version, m.from, m.runsCode])).toEqual([
      ['denikson-BepInExPack_Valheim', '5.4.2202', 'Thunderstore', true],
      ['Jotunn', '2.20.0', 'Thunderstore', true],
      ['Totally Fine Mod', '1.0.0', 'Thunderstore', true],
      ['Host-ServerTool', '1.0.0', 'Thunderstore', true],
      ['tsarslib', undefined, 'Steam Workshop item 2392709985', true],
      ['MyFix', undefined, 'already on your PC', false],
    ])
    expect(p.mods[3].serverOnly).toBe(true)
    expect(p.mods[4].off).toBe(true)
    expect(p.mods.find(m => m.id === 'Evil-NotAStealer')!.id).toBe('Evil-NotAStealer')
  })

  it('lists every setting it changes', () => {
    expect(sharePreview(bundle).configs).toEqual([{ file: 'com.jotunn.cfg', changes: [{ key: 'General.Debug', value: 'false' }, { key: 'General.Name', value: 'x' }] }])
    expect(previewSummary(sharePreview(bundle))).toBe('5 mods (4 can run code on your PC), 2 settings in 1 file')
    expect(previewSummary(sharePreview({ v: 1, game: 'x', mods: [] }))).toBe('no mods')
  })
})
