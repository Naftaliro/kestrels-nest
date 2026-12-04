import { describe, expect, it } from 'vitest'
import { existsSync, readFileSync } from 'fs'
import { join } from 'path'
import { parseWbox } from './io'
import { catalogFrom, checkWorld, repairWorld } from './repair'
import { verifySave } from './stitch'
import type { SaveData } from './types'

const inputs = JSON.parse(readFileSync(join(__dirname, '__golden__', 'inputs.json'), 'utf8')) as { worlds: Record<string, SaveData> }
type Rec = Record<string, any>

/** A small world with a human kingdom plus content from a mod that is off (ModernAge-style) */
function world(): SaveData {
  const d = structuredClone(inputs.worlds.beta) as Rec
  const humans = (d.actors_data as Rec[]).slice(0, 3)
  d.subspecies = [
    { id: 10, species_id: 'human', name: 'Homo' },
    { id: 11, species_id: 'modern_light_tank', name: 'Tank kind' },
    { id: 12, species_id: 'modern_light_tank', name: 'Tank kind 2' },
  ]
  for (const h of humans) h.subspecies = 10
  d.families = [{ id: 1, subspecies_id: 11 }, { id: 2, subspecies_id: 10 }]
  const nextActor = Math.max(...(d.actors_data as Rec[]).map(a => a.id)) + 1
  const tank = { id: nextActor, asset_id: 'modern_light_tank', subspecies: 11, family: 1, x: 1, y: 1, saved_items: [900] }
  const tank2 = { id: nextActor + 1, asset_id: 'modern_light_tank', subspecies: 12, x: 2, y: 2 }
  ;(d.actors_data as Rec[]).push(tank, tank2)
  humans[0].saved_items = [901, 902]
  humans[1].lover = tank.id
  d.items = [
    { id: 900, asset_id: 'sword' },
    { id: 901, asset_id: 'modern_musket' },
    { id: 902, asset_id: 'sword' },
    { id: 903, asset_id: 'modern_flak_gun' },
  ]
  const city = (d.cities as Rec[])[0]
  city.equipment = { weapons: [903, 902] }
  d.buildings = [...((d.buildings as Rec[]) ?? []), { id: 7001, asset_id: 'modern_radar_dome', mainX: 3, mainY: 3 }]
  humans[2].homeBuildingID = 7001
  Object.assign(d.mapStats, { id_unit: 100000, id_building: 100000, id_subspecies: 100, id_item: 10000, id_family: 100 })
  return d as SaveData
}

const GAME = new Set(['human', 'sword', 'house_human', ...((inputs.worlds.beta.buildings ?? []) as Rec[]).map(b => b.asset_id), ...((inputs.worlds.beta.actors_data ?? []) as Rec[]).map(a => a.asset_id)])
const MODERN = { name: 'ModernAge', ids: new Set(['modern_light_tank', 'modern_musket', 'modern_flak_gun', 'modern_radar_dome']) }

describe('checkWorld', () => {
  it('names the mod a world needs when that mod is off', () => {
    const c = checkWorld(world(), catalogFrom(GAME, [{ ...MODERN, enabled: false }]))
    expect(c.ok).toBe(false)
    expect(c.modsOff).toHaveLength(1)
    expect(c.modsOff[0]).toMatchObject({ mod: 'ModernAge', units: 2, subspecies: 2, items: 2, buildings: 1 })
    expect(c.totals).toEqual({ units: 2, subspecies: 2, items: 2, buildings: 1, families: 1 })
  })

  it('is happy when the mod is on', () => {
    const c = checkWorld(world(), catalogFrom(GAME, [{ ...MODERN, enabled: true }]))
    expect(c.ok).toBe(true)
    expect(c.missing).toEqual([])
  })

  it('reports ids no installed mod provides with mod: null', () => {
    const c = checkWorld(world(), catalogFrom(GAME, []))
    expect(c.modsOff).toEqual([])
    expect(c.missing.every(m => m.mod === null)).toBe(true)
    // a building no installed mod owns may be one the game builds at runtime, so it isn't reported
    expect(c.missing.map(m => m.id).sort()).toEqual(['modern_flak_gun', 'modern_light_tank', 'modern_musket'])
  })
})

describe('repairWorld', () => {
  it('removes the content and every reference to it', () => {
    const d = world() as Rec
    const before = new Set(verifySave(d as SaveData))
    const tankIds = (d.actors_data as Rec[]).filter(a => a.asset_id === 'modern_light_tank').map(a => a.id)
    const res = repairWorld(d as SaveData, catalogFrom(GAME, [{ ...MODERN, enabled: false }]))
    expect(res).toEqual({ units: 2, subspecies: 2, items: 2, buildings: 1, families: 1 })

    expect((d.actors_data as Rec[]).some(a => tankIds.includes(a.id))).toBe(false)
    expect((d.actors_data as Rec[]).some(a => a.lover !== undefined && tankIds.includes(a.lover))).toBe(false)
    expect((d.subspecies as Rec[]).map(s => s.id)).toEqual([10])
    expect((d.families as Rec[]).map(f => f.id)).toEqual([2])
    // the tank's sword went with it (nobody else holds it); the musket and flak gun are gone everywhere
    expect((d.items as Rec[]).map(i => i.id).sort()).toEqual([902])
    expect((d.actors_data as Rec[])[0].saved_items).toEqual([902])
    expect((d.cities as Rec[])[0].equipment.weapons).toEqual([902])
    expect((d.buildings as Rec[]).some(b => b.id === 7001)).toBe(false)
    expect((d.actors_data as Rec[]).some(a => a.homeBuildingID === 7001)).toBe(false)
    expect(d.mapStats.population).toBe((d.actors_data as Rec[]).length)
    expect(verifySave(d as SaveData).filter(p => !before.has(p))).toEqual([])
    // and a second check finds nothing left
    expect(checkWorld(d as SaveData, catalogFrom(GAME, [{ ...MODERN, enabled: false }])).ok).toBe(true)
  })

  it('leaves a world that loads untouched', () => {
    const d = world()
    const copy = structuredClone(d)
    const res = repairWorld(d, catalogFrom(GAME, [{ ...MODERN, enabled: true }]))
    expect(res).toEqual({ units: 0, subspecies: 0, items: 0, buildings: 0, families: 0 })
    expect(d).toEqual(copy)
  })
})

describe('catalogFrom', () => {
  const game = new Set(['human', 'house_human'])
  it('gives an id to the mod that declares it, not one that only mentions it', () => {
    const cat = catalogFrom(game, [
      { name: 'ModernAge', uid: 'MA', enabled: false, ids: new Map([['modern_light_tank', 1000]]) },
      { name: 'GrandWarfare', uid: 'GW', enabled: true, ids: new Map([['modern_light_tank', 1]]) },
    ])
    expect(cat.isKnown('actor', 'modern_light_tank')).toBe(false)
    expect(cat.providerOf!('actor', 'modern_light_tank')).toBe('ModernAge')
    expect(cat.uidOf!('ModernAge')).toBe('MA')
  })
  it('gives the benefit of the doubt when a mod that is on mentions it as often', () => {
    const cat = catalogFrom(game, [
      { name: 'Off', enabled: false, ids: new Map([['thing', 2]]) },
      { name: 'On', enabled: true, ids: new Map([['thing', 2]]) },
    ])
    expect(cat.isKnown('actor', 'thing')).toBe(true)
    expect(cat.providerOf!('actor', 'thing')).toBeNull()
  })
  it("only reports buildings an installed mod that's off owns (the game builds some building ids at runtime)", () => {
    const cat = catalogFrom(game, [{ name: 'Relics', enabled: false, ids: new Map([['relic_tower', 1000]]) }])
    expect(cat.isKnown('building', 'house_civ_rabbit_0')).toBe(true)
    expect(cat.isKnown('building', 'relic_tower')).toBe(false)
    expect(cat.isKnown('actor', 'never_heard_of_it')).toBe(false)
  })
})

// The user's 24x24 world that stopped loading once ModernAge was switched off (local copies only)
const SAVE6 = join(process.env.WBOX_REAL_SAVES ?? '', 'save6', 'map.wbox')
describe.skipIf(!process.env.WBOX_REAL_SAVES || !existsSync(SAVE6))('a real world that needs ModernAge', () => {
  it('finds the vehicles, their subspecies and the weapons, and repairs cleanly', () => {
    const d = parseWbox(readFileSync(SAVE6))
    const modern = new Set<string>()
    for (const a of (d as Rec).actors_data as Rec[]) if (String(a.asset_id).startsWith('modern_')) modern.add(a.asset_id)
    for (const i of (d as Rec).items as Rec[]) if (String(i.asset_id).startsWith('modern_')) modern.add(i.asset_id)
    const game = { has: (id: string) => !id.startsWith('modern_') } as unknown as Set<string>
    const cat = catalogFrom(game, [{ name: 'ModernAge', enabled: false, ids: modern }])
    const c = checkWorld(d, cat)
    expect(c.modsOff.map(m => m.mod)).toEqual(['ModernAge'])
    expect(c.totals.units).toBe(88)
    expect(c.totals.subspecies).toBe(56)
    const before = new Set(verifySave(d))
    repairWorld(d, cat)
    expect(verifySave(d).filter(p => !before.has(p))).toEqual([])
    expect(checkWorld(d, cat).ok).toBe(true)
  })
})
