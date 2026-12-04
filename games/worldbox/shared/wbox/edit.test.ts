import { describe, expect, it } from 'vitest'
import { readFileSync } from 'fs'
import { join } from 'path'
import {
  commitTiles,
  endAllWars,
  endWar,
  entitiesOnTiles,
  fillRect,
  floodFill,
  getWorldLaws,
  isWarActive,
  mergeChanges,
  nextId,
  paintBrush,
  redoTileChange,
  removeKingdom,
  removeUnits,
  renameCity,
  renameKingdom,
  renameWorld,
  replaceTile,
  setKingdomColor,
  setTile,
  setWorldAge,
  setWorldLaw,
  startWar,
  undoTileChange,
} from './edit'
import { parseWbox, serializeWbox, summarizeSave } from './io'
import { stitchWorlds, verifySave } from './stitch'
import { generateTemplateWorld } from './templates'
import { decodeTiles, TileGrid } from './tiles'
import { WarWinner, type SaveData } from './types'

const inputs = JSON.parse(readFileSync(join(__dirname, '__golden__', 'inputs.json'), 'utf8')) as { worlds: Record<string, SaveData> }
const world = (k = 'beta'): SaveData => structuredClone(inputs.worlds[k])

/** Every reference to a kingdom/city/unit/army id must point at something that exists */
function danglingRefs(d: SaveData): string[] {
  const ids = (list: { id?: number }[] | undefined) => new Set((list ?? []).map(r => r.id as number))
  const K = ids(d.kingdoms)
  const C = ids(d.cities)
  const A = ids(d.actors_data)
  const R = ids(d.armies)
  const P = ids(d.plots)
  const out: string[] = []
  const check = (what: string, v: unknown, set: Set<number>) => {
    if (typeof v === 'number' && v > 0 && !set.has(v)) out.push(`${what} -> ${v}`)
  }
  for (const a of d.actors_data ?? []) {
    check(`actor ${a.id}.civ_kingdom_id`, a.civ_kingdom_id, K)
    check(`actor ${a.id}.cityID`, a.cityID, C)
    check(`actor ${a.id}.army`, a.army, R)
    check(`actor ${a.id}.lover`, a.lover, A)
    check(`actor ${a.id}.plot`, a.plot, P)
  }
  for (const c of d.cities ?? []) {
    check(`city ${c.id}.kingdomID`, c.kingdomID, K)
    check(`city ${c.id}.leaderID`, c.leaderID, A)
  }
  for (const k of d.kingdoms ?? []) {
    check(`kingdom ${k.id}.kingID`, k.kingID, A)
    check(`kingdom ${k.id}.capitalID`, k.capitalID, C)
  }
  for (const b of d.buildings ?? []) check(`building ${b.id}.cityID`, b.cityID, C)
  for (const r of d.armies ?? []) {
    check(`army ${r.id}.id_kingdom`, r.id_kingdom, K)
    check(`army ${r.id}.id_captain`, r.id_captain, A)
  }
  for (const al of d.alliances ?? []) for (const k of al.kingdoms ?? []) check(`alliance ${al.id}`, k, K)
  for (const rel of d.relations ?? []) {
    check(`relation ${rel.id}`, rel.kingdom1_id, K)
    check(`relation ${rel.id}`, rel.kingdom2_id, K)
  }
  for (const w of d.wars ?? []) if (isWarActive(w)) for (const k of [...(w.list_attackers ?? []), ...(w.list_defenders ?? [])]) check(`war ${w.id}`, k, K)
  for (const p of d.plots ?? []) check(`plot ${p.id}.id_target_kingdom`, p.id_target_kingdom, K)
  return out
}

describe('tile ops', () => {
  it('brush, rect, flood and replace record exact undo/redo', () => {
    const d = world('alpha')
    const grid = decodeTiles(d)
    const original = grid.cells.slice()
    const changes = [
      paintBrush(grid, 30, 30, 4, 'lava2'),
      fillRect(grid, 50, 2, 40, 10, 'soil_low:grass_low'),
      setTile(grid, 0, 0, 'summit'),
      floodFill(grid, 0, 0, 'mountains'),
      replaceTile(grid, 'sand', 'soil_high:desert_high'),
    ]
    expect(changes[0].indices.length).toBeGreaterThan(40)
    expect(changes[1].indices.length).toBeGreaterThan(0)
    expect(grid.get(0, 0)).toBe('mountains')
    const after = grid.cells.slice()
    for (const c of [...changes].reverse()) undoTileChange(grid, c)
    expect(grid.cells).toEqual(original)
    for (const c of changes) redoTileChange(grid, c)
    expect(grid.cells).toEqual(after)
    // merged change undoes everything in one go
    const merged = mergeChanges(changes)
    undoTileChange(grid, merged)
    expect(grid.cells).toEqual(original)
  })

  it('flood fill stays inside the connected area', () => {
    const g = TileGrid.fromRows([
      ['a', 'a', 'b', 'a'],
      ['b', 'a', 'b', 'a'],
      ['a', 'b', 'b', 'a'],
    ])
    floodFill(g, 0, 0, 'x')
    expect(g.toRows()).toEqual([
      ['x', 'x', 'b', 'a'],
      ['b', 'x', 'b', 'a'],
      ['a', 'b', 'b', 'a'],
    ])
    floodFill(g, 2, 0, 'y', { diagonal: true })
    expect(g.toRows()[2][0]).toBe('a')
    expect(g.toRows()[0][2]).toBe('y')
  })

  it('commitTiles re-encodes and cleans flat tile lists', () => {
    const d = world('alpha')
    const grid = decodeTiles(d)
    const fireIdx = d.fire![0]
    const frozenIdx = d.frozen_tiles![0]
    const w = grid.width
    const c1 = setTile(grid, fireIdx % w, Math.floor(fireIdx / w), 'deep_ocean')
    d.fire!.push(99999999, fireIdx) // out of range + duplicate
    d.frozen_tiles!.push(frozenIdx)
    commitTiles(d, grid, [c1])
    expect(d.fire).not.toContain(fireIdx)
    expect(d.fire).not.toContain(99999999)
    expect(new Set(d.frozen_tiles).size).toBe(d.frozen_tiles!.length)
    expect(verifySave(d)).toEqual([])
    expect(decodeTiles(d).toRows()).toEqual(grid.toRows())
    // painting lava thaws frost; painting water puts out fire
    const g2 = decodeTiles(d)
    const f = d.frozen_tiles![0]
    g2.cells[f] = g2.indexOf('lava0')
    commitTiles(d, g2)
    expect(d.frozen_tiles).not.toContain(f)
  })

  it('entitiesOnTiles finds units and buildings on painted tiles', () => {
    const d = world('alpha')
    const a = d.actors_data![1]
    const w = d.width * 64
    expect(entitiesOnTiles(d, [a.y! * w + a.x!]).actors).toContain(a.id)
  })
})

describe('entity edits keep the save valid', () => {
  it('renames update the copies other records keep', () => {
    const d = world()
    renameWorld(d, '  New World ')
    expect(d.mapStats!.name).toBe('New World')
    renameKingdom(d, 1, 'Avalon')
    expect(d.kingdoms!.find(k => k.id === 1)!.name).toBe('Avalon')
    expect(d.wars!.find(w => w.started_by_kingdom_id === 1)!.started_by_kingdom_name).toBe('Avalon')
    renameCity(d, 1, 'Camelot')
    expect(d.cities!.find(c => c.id === 1)!.name).toBe('Camelot')
    expect(() => renameKingdom(d, 1, '  ')).toThrow()
    expect(() => renameKingdom(d, 999, 'x')).toThrow()
    setKingdomColor(d, 2, 11)
    expect(d.kingdoms!.find(k => k.id === 2)!.color_id).toBe(11)
    expect(verifySave(d)).toEqual([])
  })

  it('world laws: missing boolVal means on', () => {
    const d = world()
    expect(getWorldLaws(d)).toEqual([
      { name: 'world_law_hunger', enabled: true },
      { name: 'world_law_rat_plague', enabled: false },
    ])
    setWorldLaw(d, 'world_law_hunger', false)
    setWorldLaw(d, 'world_law_rat_plague', true)
    setWorldLaw(d, 'world_law_clouds', false)
    expect(d.worldLaws!.list).toEqual([
      { name: 'world_law_hunger', boolVal: false },
      { name: 'world_law_rat_plague' },
      { name: 'world_law_clouds', boolVal: false },
    ])
  })

  it('world age', () => {
    const d = world()
    d.mapStats!.world_ages_slots = ['age_hope', 'age_sun']
    d.mapStats!.world_age_slot_index = 1
    setWorldAge(d, 'age_chaos')
    expect(d.mapStats!.world_age_id).toBe('age_chaos')
    expect(d.mapStats!.world_ages_slots).toEqual(['age_hope', 'age_chaos'])
    expect(d.mapStats!.current_age_progress).toBe(0)
    expect(() => setWorldAge(d, 'nope')).toThrow()
  })

  it('wars: start, end one, end all', () => {
    const d = world()
    const active = d.wars!.filter(isWarActive).length
    const id = startWar(d, 3, 1)
    expect(verifySave(d)).toEqual([])
    const war = d.wars!.find(w => w.id === id)!
    expect(isWarActive(war)).toBe(true)
    expect(war.started_by_actor_id).toBe(d.kingdoms!.find(k => k.id === 3)!.kingID)
    expect(d.relations!.some(r => (r.kingdom1_id === 3 && r.kingdom2_id === 1) || (r.kingdom1_id === 1 && r.kingdom2_id === 3))).toBe(true)
    expect(() => startWar(d, 1, 3)).toThrow(/already at war/)
    expect(() => startWar(d, 2, 2)).toThrow()
    endWar(d, id)
    expect(war.winner).toBe(WarWinner.Peace)
    expect(endAllWars(d)).toBe(active)
    expect(d.wars!.filter(isWarActive)).toEqual([])
    expect(verifySave(d)).toEqual([])
  })

  it('nextId advances the counter past every used id', () => {
    const d = world()
    d.mapStats!.id_war = 1
    const id = nextId(d, 'wars')
    expect(id).toBeGreaterThan(Math.max(...d.wars!.map(w => w.id!)))
    expect(d.mapStats!.id_war).toBe(id + 1)
  })

  for (const units of ['release', 'delete'] as const) {
    it(`removeKingdom (${units} units) leaves no dangling references`, () => {
      const d = world()
      expect(danglingRefs(d)).toEqual([])
      const members = d.actors_data!.filter(a => a.civ_kingdom_id === 2).length
      const res = removeKingdom(d, 2, { units })
      expect(res.cities).toBe(2)
      expect(d.kingdoms!.some(k => k.id === 2)).toBe(false)
      expect(d.cities!.some(c => c.kingdomID === 2)).toBe(false)
      expect(danglingRefs(d)).toEqual([])
      expect(verifySave(d)).toEqual([])
      if (units === 'delete') expect(res.units).toBeGreaterThanOrEqual(members)
      else expect(d.actors_data!.filter(a => a.civ_kingdom_id === undefined && a.profession === 3)).toEqual([])
      // the alliance [1,2] fell below two members and dissolved
      expect(d.alliances).toEqual([])
      // round-trips through the file format
      expect(summarizeSave(parseWbox(serializeWbox(d)))).toEqual(summarizeSave(d))
    })
  }

  it('removeUnits clears leaders, kings, captains and lovers', () => {
    const d = world()
    const king = d.kingdoms![0].kingID!
    const n = removeUnits(d, [king])
    expect(n).toBe(1)
    expect(d.kingdoms![0].kingID).toBeUndefined()
    expect(danglingRefs(d)).toEqual([])
    expect(verifySave(d)).toEqual([])
  })

  it('edits work on stitched and template worlds too', () => {
    const merged = stitchWorlds([world('alpha'), world('beta')], { name: 'M' })
    removeKingdom(merged, merged.kingdoms![0].id!, { units: 'delete' })
    startWar(merged, merged.kingdoms![0].id!, merged.kingdoms![1].id!)
    expect(verifySave(merged)).toEqual([])
    expect(danglingRefs(merged)).toEqual([])
    const t = generateTemplateWorld('template:pangaea')
    const g = decodeTiles(t)
    const ch = paintBrush(g, 128, 128, 20, 'soil_low:candy_low')
    commitTiles(t, g, [ch])
    expect(verifySave(t)).toEqual([])
    expect(t.tileMap).toContain('soil_low:candy_low')
  })
})

describe('parseWbox size cap', () => {
  it('refuses a file that unpacks past the JSON limit instead of unpacking all of it', async () => {
    const { parseWbox, MAX_JSON_BYTES } = await import('./io')
    const { deflateSync } = await import('zlib')
    expect(MAX_JSON_BYTES).toBeGreaterThan(100 * 1024 * 1024)
    // ~600 MB of spaces compresses to well under a megabyte
    const bomb = deflateSync(Buffer.alloc(MAX_JSON_BYTES + 1024 * 1024, 0x20), { level: 9 })
    expect(bomb.length).toBeLessThan(2 * 1024 * 1024)
    expect(() => parseWbox(bomb)).toThrow(/Could not decode/)
  }, 60000)
})

describe('stitched worlds and EraChronicle ids', () => {
  it("doesn't inherit the first world's chronicle id", () => {
    const a = structuredClone(inputs.worlds.alpha ?? Object.values(inputs.worlds)[0])
    const b = structuredClone(inputs.worlds.beta ?? Object.values(inputs.worlds)[1])
    a.mapStats = { ...(a.mapStats ?? {}), custom_data: { custom_data_string: { erachronicle_world_id: 'a'.repeat(32), other: 'kept' } } }
    const out = stitchWorlds([a, b], { name: 'Joined' })
    const cd = out.mapStats?.custom_data as { custom_data_string?: Record<string, string> } | undefined
    expect(cd?.custom_data_string?.erachronicle_world_id).toBeUndefined()
    expect(cd?.custom_data_string?.other).toBe('kept')
    // the source save is untouched
    expect((a.mapStats!.custom_data as { custom_data_string: Record<string, string> }).custom_data_string.erachronicle_world_id).toBe('a'.repeat(32))
  })
})
