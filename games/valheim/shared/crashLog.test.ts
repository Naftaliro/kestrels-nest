import { describe, it, expect } from 'vitest'
import { readFileSync } from 'fs'
import { join } from 'path'
import { readBepInExLog, modMatcher, type LogModRef } from './crashLog'

const fixture = (n: string) => readFileSync(join(__dirname, 'fixtures', n), 'utf-8')

const MODS: LogModRef[] = [
  { id: 'ValheimModding-Jotunn', name: 'Jotunn', dlls: ['Jotunn'] },
  { id: 'Advize-PlantEverything', name: 'PlantEverything', dlls: ['PlantEverything'] },
  { id: 'ishid4-BetterArchery', name: 'BetterArchery', dlls: ['BetterArchery'] },
  { id: 'RandyKnapp-EpicLoot', name: 'EpicLoot', dlls: ['EpicLoot'] },
  { id: 'valheimPlus-ValheimPlus', name: 'ValheimPlus', dlls: ['ValheimPlus'] },
  { id: 'nex-MapSharing', name: 'MapSharing', dlls: ['MapSharing'] },
]

describe('Valheim: likely culprits from BepInEx LogOutput.log', () => {
  it('ranks the mod that failed to load first, with the lines that show it', () => {
    const r = readBepInExLog(fixture('LogOutput-broken.log'), MODS)
    expect(r.crashed).toBe(true)
    expect(r.summary).toBe('1 mod failed to load, 1 was skipped (missing what it needs)')
    expect(r.suspects.map(s => s.modId)).toEqual(['valheimPlus-ValheimPlus', 'RandyKnapp-EpicLoot', 'Advize-PlantEverything', 'ishid4-BetterArchery'])
    const vp = r.suspects[0]
    expect(vp.reasons).toEqual(['failed to load'])
    expect(vp.evidence[0]).toMatch(/Error loading \[Valheim Plus 0\.9\.9\.11\]/)
    expect(r.suspects[1].reasons[0]).toBe("couldn't load: it needs randyknapp.mods.auga (v1.3.0 or newer)")
  })

  it('follows stack traces and the plugin\'s own error lines to the mod', () => {
    const r = readBepInExLog(fixture('LogOutput-broken.log'), MODS)
    const pe = r.suspects.find(s => s.modId === 'Advize-PlantEverything')!
    expect(pe.reasons).toEqual(['threw 2 errors (NullReferenceException)', 'logged 2 errors of its own'])
    expect(pe.evidence[0]).toMatch(/NullReferenceException.*PlantEverything\.PlantEverything\.InitPieceRefs/)
    // Jotunn and Map Sharing loaded fine and did nothing wrong
    expect(r.suspects.some(s => s.modId === 'ValheimModding-Jotunn' || s.modId === 'nex-MapSharing')).toBe(false)
  })

  it('a clean run is clean, even with the usual harmless Unity errors', () => {
    const r = readBepInExLog(fixture('LogOutput-clean.log'), MODS)
    expect(r).toEqual({ crashed: false, summary: 'No mod problems in the log.', suspects: [] })
  })

  it('names a plugin the profile does not know by its own name', () => {
    const r = readBepInExLog('[Error  :   BepInEx] Error loading [Hand Made Thing 1.0] : boom\n[Message:   BepInEx] Chainloader startup complete (0 loaded, 0 skipped, 1 failed)', MODS)
    expect(r.suspects[0]).toMatchObject({ modId: 'Hand Made Thing', name: 'Hand Made Thing' })
  })

  it('matches display names, package names and DLL names', () => {
    const m = modMatcher(MODS)
    expect(m('Valheim Plus')?.id).toBe('valheimPlus-ValheimPlus')
    expect(m('Epic Loot')?.id).toBe('RandyKnapp-EpicLoot')
    expect(m('PlantEverything')?.id).toBe('Advize-PlantEverything')
    expect(m('Player')).toBeNull()
    expect(m('UI')).toBeNull()
  })
})
