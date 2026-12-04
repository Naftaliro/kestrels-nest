import { describe, expect, it } from 'vitest'
import type { BundledMod, FoundMod } from './discovery'
import { parseModJson } from './modJson'
import {
  bindWorld, CLASSIC_PROFILE, convertLegacyWorldKey, defaultProfilesState, deleteProfile, importLegacyStudioConfig, MODERN_PROFILE,
  normalizeProfilesState, planProfile, saveProfileFromCurrent,
} from './profiles'

function bundledMod(folder: string, tier: 'core' | 'expansion' = 'core'): BundledMod {
  return { folder, tier, path: `/b/${folder}`, contentHash: 'h', decl: parseModJson(JSON.stringify({ name: folder, author: 'naftaliro', GUID: `dev.3hz.worldbox.${folder.toLowerCase()}` })) }
}

const BUNDLED = [bundledMod('SuiteHub'), bundledMod('CoreScale'), bundledMod('ModernAge', 'expansion')]

function found(uid: string, enabled: boolean, extra: Partial<FoundMod> = {}): FoundMod {
  const folder = extra.folder ?? uid
  return { uid, folder, path: `/g/Mods/${folder}`, declDir: `/g/Mods/${folder}`, source: 'mods', decl: parseModJson('{"name":"x","author":"y"}'), enabled, isSuite: uid.startsWith('DEV_3HZ'), hasCode: true, ...extra }
}

describe('built-in profiles', () => {
  it('Classic is the core pack, Modern adds the expansion; neither is exclusive', () => {
    const s = defaultProfilesState(BUNDLED)
    const classic = s.profiles.find(p => p.name === CLASSIC_PROFILE)!
    const modern = s.profiles.find(p => p.name === MODERN_PROFILE)!
    expect(classic.mods).toEqual(['DEV_3HZ_WORLDBOX_SUITEHUB', 'DEV_3HZ_WORLDBOX_CORESCALE'])
    expect(modern.mods).toContain('DEV_3HZ_WORLDBOX_MODERNAGE')
    expect(classic.exclusive).toBe(false)
  })

  it('switching to Classic turns ModernAge off but leaves third-party mods alone', () => {
    const s = defaultProfilesState(BUNDLED)
    const mods = [
      found('DEV_3HZ_WORLDBOX_SUITEHUB', true), found('DEV_3HZ_WORLDBOX_CORESCALE', false),
      found('DEV_3HZ_WORLDBOX_MODERNAGE', true), found('SOMEONE_MAPS', true),
    ]
    const plan = planProfile(s.profiles.find(p => p.name === CLASSIC_PROFILE)!, mods, BUNDLED)
    expect(plan).toEqual({ enable: ['DEV_3HZ_WORLDBOX_CORESCALE'], disable: ['DEV_3HZ_WORLDBOX_MODERNAGE'], installFromBundle: [], missing: [] })
  })

  it('Modern asks to install ModernAge when it is missing', () => {
    const s = defaultProfilesState(BUNDLED)
    const plan = planProfile(s.profiles.find(p => p.name === MODERN_PROFILE)!, [found('DEV_3HZ_WORLDBOX_SUITEHUB', true)], BUNDLED)
    expect(plan.installFromBundle).toEqual(['DEV_3HZ_WORLDBOX_CORESCALE', 'DEV_3HZ_WORLDBOX_MODERNAGE'])
  })
})

describe('custom profiles', () => {
  it('saves the current state as an exclusive profile', () => {
    let s = defaultProfilesState(BUNDLED)
    const mods = [found('A', true), found('B', false), found('C', true, { shadowedBy: '/x' })]
    s = saveProfileFromCurrent(s, ' Mine ', mods)
    const p = s.profiles.find(x => x.name === 'Mine')!
    expect(p).toEqual({ name: 'Mine', mods: ['A'], exclusive: true })
    const plan = planProfile(p, [found('A', false), found('B', true), found('Z', false)], BUNDLED)
    expect(plan).toEqual({ enable: ['A'], disable: ['B'], installFromBundle: [], missing: [] })
    expect(() => saveProfileFromCurrent(s, 'classic medieval', mods)).toThrow(/built-in/)
  })

  it('binds worlds and drops bindings when a profile is deleted', () => {
    let s = saveProfileFromCurrent(defaultProfilesState(BUNDLED), 'Mine', [])
    s = bindWorld(s, 'slot:save3', 'Mine')
    s = bindWorld(s, 'slot:save4', CLASSIC_PROFILE)
    expect(() => bindWorld(s, 'slot:save5', 'Nope')).toThrow()
    s = deleteProfile(s, 'Mine')
    expect(s.worldProfiles).toEqual({ 'slot:save4': CLASSIC_PROFILE })
    expect(deleteProfile(s, CLASSIC_PROFILE)).toBe(s)
  })

  it('normalizes stored state and refreshes built-ins', () => {
    const s = normalizeProfilesState({ profiles: [{ name: CLASSIC_PROFILE, mods: ['old'], exclusive: true }, { name: 'X', mods: ['A', 3 as unknown as string], exclusive: false }], worldProfiles: { a: 'X', b: 5 as unknown as string } }, BUNDLED)
    expect(s.profiles.find(p => p.name === CLASSIC_PROFILE)!.mods).toHaveLength(2)
    expect(s.profiles.find(p => p.name === 'X')).toEqual({ name: 'X', mods: ['A'], exclusive: false, description: undefined })
    expect(s.worldProfiles).toEqual({ a: 'X' })
  })
})

describe('legacy studio_config.json import', () => {
  // Same shape as %LOCALAPPDATA%\WorldBoxSuite\local\studio_config.json
  const legacy = {
    saves_dir: 'C:\\Users\\p\\AppData\\Local\\WorldBoxSuite\\local\\saves',
    output_dir: 'C:\\Users\\p\\AppData\\Local\\WorldBoxSuite\\local\\output',
    game_streaming_assets: 'C:\\Program Files (x86)\\Steam\\steamapps\\common\\worldbox',
    worldbox_slots_dir: 'C:\\Users\\p\\AppData\\LocalLow\\mkarpenko\\WorldBox\\saves',
    profiles: {
      'Classic Medieval': ['SuiteHub', 'CoreScale'],
      'Modern Warfare': ['SuiteHub', 'CoreScale', 'ModernAge'],
      'My Mix': ['SuiteHub', 'ThirdParty', 'Gone'],
    },
    world_profiles: { 'slots:save5_map.wbox': 'Classic Medieval', 'output:big.wbox': 'My Mix', 'weird': 'My Mix' },
  }

  it('keeps custom profiles as UIDs, maps world keys, reports what it could not match', () => {
    const mods = [found('DEV_3HZ_WORLDBOX_SUITEHUB', true, { folder: 'SuiteHub' }), found('OTHER_THIRDPARTY', true, { folder: 'ThirdParty' })]
    const res = importLegacyStudioConfig(legacy, defaultProfilesState(BUNDLED), mods, BUNDLED)
    expect(res.state.profiles.find(p => p.name === 'My Mix')).toEqual({ name: 'My Mix', mods: ['DEV_3HZ_WORLDBOX_SUITEHUB', 'OTHER_THIRDPARTY'], exclusive: true })
    expect(res.state.profiles.filter(p => p.name === CLASSIC_PROFILE)).toHaveLength(1)
    expect(res.unresolved).toEqual(['Gone'])
    expect(res.state.worldProfiles).toEqual({
      'slot:save5': CLASSIC_PROFILE,
      'file:C:\\Users\\p\\AppData\\Local\\WorldBoxSuite\\local\\output\\big.wbox': 'My Mix',
    })
    expect(res.settings.gameDir).toBe(legacy.game_streaming_assets)
    expect(res.settings.extraSaveDirs).toHaveLength(2)
  })

  it('converts world keys', () => {
    expect(convertLegacyWorldKey('slots:save12_map.wbox', {})).toBe('slot:save12')
    expect(convertLegacyWorldKey('saves:a.wbox', { saves_dir: '/home/p/saves/' })).toBe('file:/home/p/saves/a.wbox')
    expect(convertLegacyWorldKey('saves:a.wbox', {})).toBeNull()
  })

  it('survives garbage', () => {
    expect(importLegacyStudioConfig(null, defaultProfilesState(BUNDLED), [], BUNDLED).state.profiles).toHaveLength(2)
  })
})
