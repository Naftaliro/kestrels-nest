import { describe, it, expect } from 'vitest'
import path from 'path'
import { existsSync } from 'fs'
import { readConfigSchemas, type ConfigSchema } from './configs'
import { PRESETS, checkPreset, presetChanges, settingLabel, findPreset } from './presets'

// the real mods' settings, from a worldbox-suite checkout (read only); those checks skip without it
const REPO = process.env.WORLDBOX_SUITE_DIR ? path.resolve(process.env.WORLDBOX_SUITE_DIR) : ''
const HAS_REPO = !!REPO && existsSync(path.join(REPO, 'mods'))

async function schemasFor(folder: string): Promise<ConfigSchema[] | undefined> {
  for (const base of ['mods', 'expansions']) {
    const dir = path.join(REPO, base, folder)
    if (existsSync(dir)) return readConfigSchemas(dir)
  }
  return undefined
}

async function allSchemas(): Promise<Record<string, ConfigSchema[]>> {
  const folders = new Set(PRESETS.flatMap(p => Object.keys(p.settings)))
  const out: Record<string, ConfigSchema[]> = {}
  for (const f of folders) {
    const s = await schemasFor(f)
    if (s) out[f] = s
  }
  return out
}

describe('presets data', () => {
  it('has the five presets with unique ids', () => {
    expect(PRESETS.map(p => p.id)).toEqual(['classic', 'peaceful-sandbox', 'endless-wars', 'long-chronicle', 'chaos'])
    for (const p of PRESETS) {
      expect(p.name.length).toBeGreaterThan(0)
      expect(p.description.length).toBeGreaterThan(20)
    }
  })

  it.skipIf(!HAS_REPO)('every value names a real setting and fits its type and range', async () => {
    const schemas = await allSchemas()
    const problems = PRESETS.flatMap(p => checkPreset(p, schemas))
    expect(problems).toEqual([])
  })

  it.skipIf(!HAS_REPO)('Classic equals the mods\' own defaults', async () => {
    const schemas = await allSchemas()
    const classic = findPreset('classic')!
    const off: string[] = []
    for (const [folder, files] of Object.entries(classic.settings)) {
      for (const [fileName, values] of Object.entries(files)) {
        const schema = schemas[folder]!.find(s => s.fileName === fileName)!
        for (const [key, v] of Object.entries(values)) {
          const field = schema.fields.find(f => f.name === key)!
          if (JSON.stringify(field.default) !== JSON.stringify(v)) off.push(`${folder}.${key}: default ${JSON.stringify(field.default)} preset ${JSON.stringify(v)}`)
        }
      }
    }
    expect(off).toEqual([])
  })
})

describe('legendary ascensions', () => {
  const apex = (id: string) => findPreset(id)!.settings.ApexFactions?.['apexfactions_config.json'] ?? {}
  const classicChance = apex('classic').AscendedLegendaryChance as number

  it('Chaos lifts the cap and makes legends common', () => {
    expect(apex('chaos').AscendedRealmMaxPopulation).toBe(0)
    expect(apex('chaos').AscendedLegendaryChance as number).toBeGreaterThanOrEqual(0.5)
  })

  it('the calm presets make legends rarer than Classic', () => {
    for (const id of ['peaceful-sandbox', 'long-chronicle']) {
      expect(apex(id).AscendedLegendaryChance as number).toBeLessThan(classicChance)
    }
  })
})

describe('fire', () => {
  const core = (id: string) => findPreset(id)!.settings.CoreScale?.['corescale_config.json'] ?? {}
  const classicShare = core('classic').FireElementalLandShare as number

  it('fire elementals get less land than generalists by default, and Chaos keeps it high', () => {
    expect(classicShare).toBeLessThan(0.25)
    expect(core('chaos').FireElementalLandShare as number).toBeGreaterThanOrEqual(0.25)
    expect(core('chaos').FireBudgetPer1000Tiles as number).toBeGreaterThan(core('classic').FireBudgetPer1000Tiles as number)
  })

  it('Long Chronicle burns less than Classic', () => {
    expect(core('long-chronicle').FireElementalLandShare as number).toBeLessThan(classicShare)
    expect(core('long-chronicle').FireBudgetPer1000Tiles as number).toBeLessThan(core('classic').FireBudgetPer1000Tiles as number)
  })
})

describe('presetChanges', () => {
  const preset = {
    id: 't', name: 'T', tagline: '', description: '',
    settings: { A: { 'a.json': { On: true, Rate: 2.5 } }, B: { 'b.json': { X: 1 } } },
  }

  it('lists only what changes and skips missing mods', () => {
    const res = presetChanges(preset, { A: { 'a.json': { On: true, Rate: 1 } } })
    expect(res.changes).toEqual([{ folder: 'A', fileName: 'a.json', key: 'Rate', label: 'Rate', from: 1, to: 2.5 }])
    expect(res.unchanged).toBe(1)
    expect(res.skipped).toEqual(['B'])
  })

  it('treats a missing file as all-new values', () => {
    const res = presetChanges(preset, { A: {}, B: {} })
    expect(res.changes.map(c => c.key)).toEqual(['On', 'Rate', 'X'])
  })
})

describe('settingLabel', () => {
  it('splits camel case', () => {
    expect(settingLabel('EnableAutoEspionage')).toBe('Enable auto espionage')
    expect(settingLabel('Tier1Pop')).toBe('Tier1 pop')
    expect(settingLabel('WildCapacityMax')).toBe('Wild capacity max')
  })
})
