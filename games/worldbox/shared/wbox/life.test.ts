import { describe, expect, it } from 'vitest'
import { existsSync, readFileSync } from 'fs'
import { join } from 'path'
import { applyLifeEdits, addUnits, checkLifeEdits, createCity, createKingdom, placeLair, removeUnitsInArea, speciesInWorld, standable, type LifeEdit } from './life'
import { readWboxFile } from './io'
import { verifySave } from './stitch'
import { decodeTiles } from './tiles'
import type { SaveData } from './types'

const inputs = JSON.parse(readFileSync(join(__dirname, '__golden__', 'inputs.json'), 'utf8')) as { worlds: Record<string, SaveData> }
const world = (k = 'beta'): SaveData => structuredClone(inputs.worlds[k])

function landOf(d: SaveData) {
  const g = decodeTiles(d)
  return (x: number, y: number) => g.inBounds(x, y) && standable(g.get(x, y))
}

/** A land tile somewhere in the world, preferring one far from existing cities */
function someLand(d: SaveData): { x: number; y: number } {
  const g = decodeTiles(d)
  const owned = new Set<string>()
  for (const c of d.cities ?? []) for (const z of c.zones ?? []) owned.add(`${z.x ?? 0},${z.y ?? 0}`)
  for (let y = 4; y < g.height - 4; y += 3) for (let x = 4; x < g.width - 4; x += 3) {
    if (!standable(g.get(x, y))) continue
    if (owned.has(`${Math.floor(x / 8)},${Math.floor(y / 8)}`)) continue
    return { x, y }
  }
  throw new Error('no free land in fixture')
}

function dangling(d: SaveData): string[] {
  const ids = (l: { id?: number }[] | undefined) => new Set((l ?? []).map(r => r.id as number))
  const K = ids(d.kingdoms), C = ids(d.cities), A = ids(d.actors_data), F = ids(d.families)
  const out: string[] = []
  const chk = (w: string, v: unknown, s: Set<number>) => { if (typeof v === 'number' && v > 0 && !s.has(v)) out.push(`${w} -> ${v}`) }
  for (const a of d.actors_data ?? []) { chk(`a${a.id}.kingdom`, a.civ_kingdom_id, K); chk(`a${a.id}.city`, a.cityID, C); chk(`a${a.id}.family`, a.family, F) }
  for (const c of d.cities ?? []) { chk(`c${c.id}.kingdom`, c.kingdomID, K); chk(`c${c.id}.leader`, c.leaderID, A); chk(`c${c.id}.founder`, c.founder_id, A) }
  for (const k of d.kingdoms ?? []) { chk(`k${k.id}.king`, k.kingID, A); chk(`k${k.id}.capital`, k.capitalID, C) }
  for (const f of d.families ?? []) chk(`f${f.id}.alpha`, (f as Record<string, unknown>).alpha_id, A)
  return out
}

describe('speciesInWorld', () => {
  it('counts living species and leaves boats out', () => {
    const d = world()
    d.actors_data!.push({ id: 9999, asset_id: 'boat_fishing', x: 1, y: 1 })
    d.mapStats!.id_unit = 10000
    const sp = speciesInWorld(d)
    expect(sp.find(s => s.id === 'boat_fishing')).toBeUndefined()
    expect(sp.find(s => s.id === 'human')!.units).toBeGreaterThan(0)
    expect(sp.reduce((n, s) => n + s.units, 0)).toBe(d.actors_data!.length - 1)
  })
})

describe('addUnits', () => {
  it('scatters clones of the species on land, with fresh ids and nothing personal copied', () => {
    const d = world()
    const before = verifySave(d)
    const p = someLand(d)
    const isLand = landOf(d)
    const tmpl = d.actors_data!.find(a => a.asset_id === 'human')!
    ;(tmpl as Record<string, unknown>).lover = tmpl.id
    const ids = addUnits(d, { species: 'human', x: p.x, y: p.y, radius: 5, count: 8, isLand, seed: 3 })
    expect(ids).toHaveLength(8)
    expect(new Set(ids).size).toBe(8)
    const added = d.actors_data!.filter(a => ids.includes(a.id as number))
    for (const a of added) {
      expect(a.asset_id).toBe('human')
      expect(isLand(a.x as number, a.y as number)).toBe(true)
      expect(a.lover).toBeUndefined()
      expect(a.cityID).toBeUndefined()
      expect(Math.hypot((a.x as number) - p.x, (a.y as number) - p.y)).toBeLessThanOrEqual(6)
    }
    expect(verifySave(d)).toEqual(before)
    expect(dangling(d)).toEqual([])
  })

  it('makes a plain record for a species the world has never had', () => {
    const d = world()
    const p = someLand(d)
    const [id] = addUnits(d, { species: 'demon', x: p.x, y: p.y, radius: 1, count: 1, isLand: landOf(d) })
    const u = d.actors_data!.find(a => a.id === id)!
    expect(u.asset_id).toBe('demon')
    expect(u.health).toBe(100)
    expect(u.subspecies).toBeUndefined()
    expect(verifySave(d)).toEqual([])
  })

  it('returns nothing when there is no land, and rejects odd species names', () => {
    const d = world()
    expect(addUnits(d, { species: 'human', x: 3, y: 3, radius: 2, count: 4, isLand: () => false })).toEqual([])
    expect(() => addUnits(d, { species: '../evil', x: 3, y: 3, radius: 2, count: 4 })).toThrow()
  })
})

describe('createKingdom', () => {
  it('makes a kingdom, a capital and its people, all pointing at each other', () => {
    const d = world()
    const before = verifySave(d)
    const p = someLand(d)
    const r = createKingdom(d, { species: 'elf', name: 'Silverwood', x: p.x, y: p.y, settlers: 10, isLand: landOf(d), seed: 9 })
    const k = d.kingdoms!.find(k => k.id === r.kingdomId)!
    const c = d.cities!.find(c => c.id === r.cityId)!
    expect(k.name).toBe('Silverwood')
    expect(k.capitalID).toBe(r.cityId)
    expect(k.kingID).toBe(r.kingId)
    expect(k.original_actor_asset).toBe('elf')
    expect(c.kingdomID).toBe(r.kingdomId)
    expect((c.zones ?? []).length).toBeGreaterThan(0)
    expect(r.unitIds.length).toBe(10)
    const king = d.actors_data!.find(a => a.id === r.kingId)!
    expect(king.profession).toBe(3)
    expect(king.civ_kingdom_id).toBe(r.kingdomId)
    expect(c.leaderID).not.toBe(r.kingId)
    for (const id of r.unitIds) expect(d.actors_data!.find(a => a.id === id)!.cityID).toBe(r.cityId)
    expect(verifySave(d)).toEqual(before)
    expect(dangling(d)).toEqual([])
    // ids came off the counters
    expect(Number(d.mapStats!.id_kingdom)).toBeGreaterThan(r.kingdomId)
    expect(Number(d.mapStats!.id_city)).toBeGreaterThan(r.cityId)
  })

  it("doesn't claim another city's zones, and backs out cleanly on water", () => {
    const d = world()
    const owned = d.cities![0]
    const z = owned.zones![0]
    const zoneCount = (owned.zones ?? []).length
    const k0 = d.kingdoms!.length
    const counter = d.mapStats!.id_kingdom
    expect(() => createKingdom(d, { species: 'orc', x: (z.x ?? 0) * 8 + 4, y: (z.y ?? 0) * 8 + 4, radiusZones: 0, isLand: landOf(d) })).toThrow(/no free land/)
    expect(d.kingdoms!.length).toBe(k0)
    expect(d.mapStats!.id_kingdom).toBe(counter)
    expect((owned.zones ?? []).length).toBe(zoneCount)
    expect(() => createKingdom(d, { species: 'orc', x: 10, y: 10, isLand: () => false })).toThrow()
    expect(d.kingdoms!.length).toBe(k0)
  })
})

describe('createCity', () => {
  it('adds a city to an existing kingdom and makes it the capital only if it had none', () => {
    const d = world()
    const k = d.kingdoms![0]
    const cap = k.capitalID
    const p = someLand(d)
    const r = createCity(d, { kingdomId: k.id as number, name: 'Newport', x: p.x, y: p.y, isLand: landOf(d) })
    const c = d.cities!.find(c => c.id === r.cityId)!
    expect(c.name).toBe('Newport')
    expect(c.kingdomID).toBe(k.id)
    expect(k.capitalID).toBe(cap)
    expect(verifySave(d)).toEqual([])
    expect(dangling(d)).toEqual([])
  })
})

describe('placeLair and removeUnitsInArea', () => {
  it('puts a pack in one family, and erasing the area takes them out again', () => {
    const d = world()
    const p = someLand(d)
    const n0 = d.actors_data!.length
    const r = placeLair(d, { species: 'rat', x: p.x, y: p.y, count: 9, isLand: landOf(d), seed: 2 })
    expect(r.unitIds).toHaveLength(9)
    const fam = d.families!.find(f => f.id === r.familyId) as Record<string, unknown>
    expect(fam.alpha_id).toBe(r.unitIds[0])
    for (const id of r.unitIds) expect(d.actors_data!.find(a => a.id === id)!.family).toBe(r.familyId)
    expect(verifySave(d)).toEqual([])
    const removed = removeUnitsInArea(d, p.x, p.y, 8)
    expect(removed).toBeGreaterThanOrEqual(9)
    expect(d.actors_data!.length).toBe(n0 + 9 - removed)
    expect(dangling(d)).toEqual([])
  })
})

describe('applyLifeEdits + checkLifeEdits', () => {
  it('applies a batch, skipping the impossible ones with a reason', () => {
    const d = world()
    const p = someLand(d)
    const edits: LifeEdit[] = [
      { kind: 'kingdom', x: p.x, y: p.y, species: 'dwarf', name: 'Deepholm', radiusZones: 1, settlers: 6, seed: 1 },
      { kind: 'units', x: p.x, y: p.y, species: 'sheep', radius: 6, count: 5, seed: 2 },
      { kind: 'city', x: 0, y: 0, kingdomId: 999999, name: 'Nowhere', radiusZones: 1, settlers: 3, seed: 3 },
      { kind: 'erase', x: 1, y: 1, radius: 0 },
    ]
    const res = applyLifeEdits(d, checkLifeEdits(edits, 128, 64), landOf(d))
    expect(res.kingdoms).toBe(1)
    expect(res.added).toBe(11)
    expect(res.skipped).toHaveLength(1)
    expect(res.skipped[0]).toMatch(/No kingdom/)
    expect(verifySave(d)).toEqual([])
    expect(dangling(d)).toEqual([])
  })

  it('rejects malformed edits from the page', () => {
    expect(() => checkLifeEdits([{ kind: 'units', x: -1, y: 0, species: 'rat', radius: 1, count: 1 }], 64, 64)).toThrow()
    expect(() => checkLifeEdits([{ kind: 'units', x: 0, y: 0, species: 'Rat!', radius: 1, count: 1 }], 64, 64)).toThrow()
    expect(() => checkLifeEdits([{ kind: 'nuke', x: 0, y: 0 }], 64, 64)).toThrow()
    expect(() => checkLifeEdits('x', 64, 64)).toThrow()
    expect(checkLifeEdits(undefined, 64, 64)).toEqual([])
  })
})

const REAL = join(process.env.WBOX_REAL_SAVES ?? '', 'save12', 'map.wbox')
describe.skipIf(!existsSync(REAL))('on a real save copy', () => {
  it('places a kingdom of an existing species and stays verify-clean', () => {
    const d = readWboxFile(REAL)
    const before = verifySave(d)
    const danglingBefore = new Set(dangling(d))
    const isLand = landOf(d)
    const g = decodeTiles(d)
    let spot: { x: number; y: number } | null = null
    const owned = new Set<string>()
    for (const c of d.cities ?? []) for (const z of c.zones ?? []) owned.add(`${z.x ?? 0},${z.y ?? 0}`)
    for (let y = 8; y < g.height - 8 && !spot; y += 4) for (let x = 8; x < g.width - 8 && !spot; x += 4) {
      if (isLand(x, y) && !owned.has(`${Math.floor(x / 8)},${Math.floor(y / 8)}`)) spot = { x, y }
    }
    expect(spot).not.toBeNull()
    const r = createKingdom(d, { species: 'human', x: spot!.x, y: spot!.y, settlers: 8, isLand })
    const king = d.actors_data!.find(a => a.id === r.kingId)!
    // cloned from a real human: keeps the species' subspecies and health
    expect(king.subspecies).toBeGreaterThan(0)
    expect(king.health).toBeGreaterThan(0)
    expect(verifySave(d)).toEqual(before)
    // dead founders etc. are normal in a real save; nothing new may dangle
    expect(dangling(d).filter(x => !danglingBefore.has(x))).toEqual([])
  })
})
