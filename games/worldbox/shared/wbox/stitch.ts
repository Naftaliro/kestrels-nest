// Stitch 2+ WorldBox saveVersion 17 worlds into one larger world (port of tools/wbox/stitch.py).
//
// - 2D placement (row, column, grid) with an ocean gap and an outer ocean border, in chunks
// - shifts tiles, city zones (8x8 tiles), buildings, actors, fire, ice
// - collision-free id remapping across all 17 entity namespaces, plus mapStats id counters
//
// One deliberate difference from the Python version: the "peace" preset ends wars with
// winner = Peace (3), not Attackers (1). The game's WarWinner enum is Nobody 0, Attackers 1,
// Defenders 2, Peace 3, Merged 4.

import { CHUNK_SIZE, ENTITY_COUNTERS, ENTITY_SECTIONS, FLAT_TILE_KEYS, SUMMED_STATS, ZONES_PER_CHUNK, type EntitySection } from './constants'
import { PyRandom, pyDivmod, pyInt } from './pycompat'
import { decodeTiles, encodeTiles, TileGrid } from './tiles'
import { WarWinner, type SaveData } from './types'

export type StitchLayout = 'row' | 'column' | 'grid'
export type DiplomacyPreset = 'keep' | 'continent_war' | 'peace'

export interface StitchOptions {
  name?: string
  layout?: StitchLayout
  gap_chunks?: number
  border_chunks?: number
  fill_tile?: string
  mode?: 'full' | 'terrain_only'
  coast_blend?: boolean
  archipelago?: boolean
  diplomacy_preset?: DiplomacyPreset
  seed?: number
}

const DEFAULTS: Required<StitchOptions> = {
  name: 'Stitched World',
  layout: 'row',
  gap_chunks: 2,
  border_chunks: 0,
  fill_tile: 'deep_ocean',
  mode: 'full',
  coast_blend: true,
  archipelago: false,
  diplomacy_preset: 'keep',
  seed: 42,
}

type Rec = Record<string, unknown>

function shiftId(v: unknown, offset: number): unknown {
  return typeof v === 'number' && Number.isInteger(v) && v > 0 ? v + offset : v
}

function shiftIdList(values: unknown[], offset: number): unknown[] {
  return values.map(v => shiftId(v, offset))
}

function shiftField(obj: Rec, key: string, offset: number): void {
  const v = obj[key]
  if (key in obj && typeof v === 'number' && Number.isInteger(v) && v > 0) obj[key] = v + offset
}

function shiftPastRecords(records: unknown[], actorOffset: number): void {
  for (const rec of records) if (rec && typeof rec === 'object' && !Array.isArray(rec)) shiftField(rec as Rec, 'id', actorOffset)
}

function maxIdInSave(save: SaveData, section: EntitySection, counterKey: string): number {
  let maxVal = pyInt((save.mapStats as Rec | undefined)?.[counterKey] ?? 0) || 0
  for (const item of (save[section] as Rec[] | undefined) ?? []) {
    if (item && typeof item === 'object') {
      const val = 'id' in item ? item.id : 0
      if (typeof val === 'number' && Number.isInteger(val) && val > maxVal) maxVal = val
    }
  }
  return maxVal
}

function list(obj: Rec, key: string): Rec[] {
  const v = obj[key]
  return Array.isArray(v) ? (v as Rec[]) : []
}

function remapWorldEntities(world: SaveData, offsets: Record<EntitySection, number>, dxChunks: number, dyChunks: number): Record<EntitySection, Rec[]> {
  const w = structuredClone(world) as unknown as Rec
  const dxTiles = dxChunks * CHUNK_SIZE
  const dyTiles = dyChunks * CHUNK_SIZE
  const dxZones = dxChunks * ZONES_PER_CHUNK
  const dyZones = dyChunks * ZONES_PER_CHUNK
  const o = offsets

  for (const a of list(w, 'actors_data')) {
    a.x = pyInt('x' in a ? a.x : 0) + dxTiles
    a.y = pyInt('y' in a ? a.y : 0) + dyTiles
    shiftField(a, 'id', o.actors_data)
    shiftField(a, 'cityID', o.cities)
    shiftField(a, 'civ_kingdom_id', o.kingdoms)
    shiftField(a, 'homeBuildingID', o.buildings)
    shiftField(a, 'army', o.armies)
    shiftField(a, 'clan', o.clans)
    shiftField(a, 'culture', o.cultures)
    shiftField(a, 'name_culture_id', o.cultures)
    shiftField(a, 'language', o.languages)
    shiftField(a, 'religion', o.religions)
    shiftField(a, 'subspecies', o.subspecies)
    shiftField(a, 'family', o.families)
    shiftField(a, 'ancestor_family', o.families)
    shiftField(a, 'parent_id_1', o.actors_data)
    shiftField(a, 'parent_id_2', o.actors_data)
    shiftField(a, 'lover', o.actors_data)
    shiftField(a, 'best_friend_id', o.actors_data)
    if (Array.isArray(a.saved_items)) a.saved_items = shiftIdList(a.saved_items, o.items)
  }

  for (const b of list(w, 'buildings')) {
    b.mainX = pyInt('mainX' in b ? b.mainX : 0) + dxTiles
    b.mainY = pyInt('mainY' in b ? b.mainY : 0) + dyTiles
    shiftField(b, 'id', o.buildings)
    shiftField(b, 'cityID', o.cities)
    const books = b.books as Rec | undefined
    if (books && typeof books === 'object' && !Array.isArray(books) && Array.isArray(books.list_books)) {
      books.list_books = shiftIdList(books.list_books, o.books)
    }
  }

  for (const c of list(w, 'cities')) {
    shiftField(c, 'id', o.cities)
    shiftField(c, 'kingdomID', o.kingdoms)
    shiftField(c, 'last_kingdom_id', o.kingdoms)
    shiftField(c, 'leaderID', o.actors_data)
    shiftField(c, 'last_leader_id', o.actors_data)
    shiftField(c, 'founder_id', o.actors_data)
    shiftField(c, 'id_culture', o.cultures)
    shiftField(c, 'name_culture_id', o.cultures)
    shiftField(c, 'id_language', o.languages)
    shiftField(c, 'id_religion', o.religions)
    if (Array.isArray(c.past_rulers)) shiftPastRecords(c.past_rulers, o.actors_data)
    const eq = c.equipment as Rec | undefined
    if (eq && typeof eq === 'object' && !Array.isArray(eq)) {
      for (const slot of Object.keys(eq)) if (Array.isArray(eq[slot])) eq[slot] = shiftIdList(eq[slot] as unknown[], o.items)
    }
    for (const z of list(c, 'zones')) {
      z.x = pyInt('x' in z ? z.x : 0) + dxZones
      z.y = pyInt('y' in z ? z.y : 0) + dyZones
    }
  }

  for (const k of list(w, 'kingdoms')) {
    shiftField(k, 'id', o.kingdoms)
    shiftField(k, 'capitalID', o.cities)
    shiftField(k, 'last_capital_id', o.cities)
    shiftField(k, 'kingID', o.actors_data)
    shiftField(k, 'royal_clan_id', o.clans)
    shiftField(k, 'allianceID', o.alliances)
    shiftField(k, 'id_culture', o.cultures)
    shiftField(k, 'id_language', o.languages)
    shiftField(k, 'id_religion', o.religions)
    if (Array.isArray(k.past_rulers)) shiftPastRecords(k.past_rulers, o.actors_data)
  }

  for (const cl of list(w, 'clans')) {
    shiftField(cl, 'id', o.clans)
    shiftField(cl, 'chief_id', o.actors_data)
    shiftField(cl, 'founder_actor_id', o.actors_data)
    shiftField(cl, 'founder_city_id', o.cities)
    shiftField(cl, 'founder_kingdom_id', o.kingdoms)
    shiftField(cl, 'creator_subspecies_id', o.subspecies)
    shiftField(cl, 'name_culture_id', o.cultures)
    if (Array.isArray(cl.past_chiefs)) shiftPastRecords(cl.past_chiefs, o.actors_data)
  }

  for (const al of list(w, 'alliances')) {
    shiftField(al, 'id', o.alliances)
    shiftField(al, 'founder_kingdom_id', o.kingdoms)
    shiftField(al, 'founder_actor_id', o.actors_data)
    shiftField(al, 'name_culture_id', o.cultures)
    if (Array.isArray(al.kingdoms)) al.kingdoms = shiftIdList(al.kingdoms, o.kingdoms)
  }

  for (const war of list(w, 'wars')) {
    shiftField(war, 'id', o.wars)
    shiftField(war, 'main_attacker', o.kingdoms)
    shiftField(war, 'main_defender', o.kingdoms)
    shiftField(war, 'started_by_actor_id', o.actors_data)
    shiftField(war, 'started_by_kingdom_id', o.kingdoms)
    for (const lk of ['list_attackers', 'list_defenders', 'past_attackers', 'past_defenders', 'died_attackers', 'died_defenders']) {
      if (Array.isArray(war[lk])) war[lk] = shiftIdList(war[lk] as unknown[], o.kingdoms)
    }
  }

  for (const p of list(w, 'plots')) {
    shiftField(p, 'id', o.plots)
    shiftField(p, 'founder_id', o.actors_data)
    shiftField(p, 'author_id', o.actors_data)
    shiftField(p, 'id_initiator_actor', o.actors_data)
    shiftField(p, 'id_target_actor', o.actors_data)
    shiftField(p, 'id_target_city', o.cities)
    shiftField(p, 'id_target_kingdom', o.kingdoms)
    shiftField(p, 'id_target_alliance', o.alliances)
    shiftField(p, 'id_target_war', o.wars)
    if (Array.isArray(p.supporters)) p.supporters = shiftIdList(p.supporters, o.actors_data)
  }

  for (const rel of list(w, 'relations')) {
    shiftField(rel, 'id', o.relations)
    shiftField(rel, 'kingdom1_id', o.kingdoms)
    shiftField(rel, 'kingdom2_id', o.kingdoms)
    if ('kingdom1_id' in rel && 'kingdom2_id' in rel) rel.rel_id = `${pyStr(rel.kingdom1_id)}_${pyStr(rel.kingdom2_id)}`
  }

  for (const cu of list(w, 'cultures')) {
    shiftField(cu, 'id', o.cultures)
    shiftField(cu, 'creator_id', o.actors_data)
    shiftField(cu, 'creator_city_id', o.cities)
    shiftField(cu, 'creator_clan_id', o.clans)
    shiftField(cu, 'creator_kingdom_id', o.kingdoms)
    shiftField(cu, 'creator_subspecies_id', o.subspecies)
  }

  for (const bk of list(w, 'books')) {
    shiftField(bk, 'id', o.books)
    shiftField(bk, 'author_id', o.actors_data)
    shiftField(bk, 'author_clan_id', o.clans)
    shiftField(bk, 'author_kingdom_id', o.kingdoms)
    shiftField(bk, 'author_city_id', o.cities)
    shiftField(bk, 'language_id', o.languages)
    shiftField(bk, 'culture_id', o.cultures)
    shiftField(bk, 'religion_id', o.religions)
  }

  for (const sub of list(w, 'subspecies')) {
    shiftField(sub, 'id', o.subspecies)
    shiftField(sub, 'skeleton_form_id', o.subspecies)
  }

  for (const lg of list(w, 'languages')) {
    shiftField(lg, 'id', o.languages)
    shiftField(lg, 'creator_id', o.actors_data)
    shiftField(lg, 'creator_city_id', o.cities)
    shiftField(lg, 'creator_clan_id', o.clans)
    shiftField(lg, 'creator_kingdom_id', o.kingdoms)
    shiftField(lg, 'creator_subspecies_id', o.subspecies)
  }

  for (const rg of list(w, 'religions')) {
    shiftField(rg, 'id', o.religions)
    shiftField(rg, 'creator_id', o.actors_data)
    shiftField(rg, 'creator_city_id', o.cities)
    shiftField(rg, 'creator_clan_id', o.clans)
    shiftField(rg, 'creator_kingdom_id', o.kingdoms)
    shiftField(rg, 'creator_subspecies_id', o.subspecies)
    shiftField(rg, 'name_culture_id', o.cultures)
  }

  for (const fm of list(w, 'families')) {
    shiftField(fm, 'id', o.families)
    shiftField(fm, 'alpha_id', o.actors_data)
    shiftField(fm, 'main_founder_id_1', o.actors_data)
    shiftField(fm, 'main_founder_id_2', o.actors_data)
    shiftField(fm, 'founder_city_id', o.cities)
    shiftField(fm, 'founder_kingdom_id', o.kingdoms)
    shiftField(fm, 'subspecies_id', o.subspecies)
    shiftField(fm, 'name_culture_id', o.cultures)
    shiftField(fm, 'original_family_1', o.families)
    shiftField(fm, 'original_family_2', o.families)
  }

  for (const ar of list(w, 'armies')) {
    shiftField(ar, 'id', o.armies)
    shiftField(ar, 'id_city', o.cities)
    shiftField(ar, 'id_captain', o.actors_data)
    shiftField(ar, 'id_kingdom', o.kingdoms)
    if (Array.isArray(ar.past_captains)) shiftPastRecords(ar.past_captains, o.actors_data)
  }

  for (const it of list(w, 'items')) {
    shiftField(it, 'id', o.items)
    shiftField(it, 'creator_id', o.actors_data)
    shiftField(it, 'creator_kingdom_id', o.kingdoms)
  }

  const out = {} as Record<EntitySection, Rec[]>
  for (const sec of ENTITY_SECTIONS) out[sec] = list(w, sec)
  return out
}

// Python f-string formatting of an int/None
function pyStr(v: unknown): string {
  if (v === null || v === undefined) return 'None'
  if (typeof v === 'boolean') return v ? 'True' : 'False'
  return String(v)
}

export interface Placement {
  totalW: number
  totalH: number
  placements: [number, number][]
}

export function computePlacements(worlds: SaveData[], opts: StitchOptions): Placement {
  const n = worlds.length
  const gap = Math.max(0, opts.gap_chunks ?? DEFAULTS.gap_chunks)
  const border = Math.max(0, opts.border_chunks ?? DEFAULTS.border_chunks)
  const layout = opts.layout ?? DEFAULTS.layout
  let cols: number
  let rows: number
  if (layout === 'row') {
    cols = n
    rows = 1
  } else if (layout === 'column') {
    cols = 1
    rows = n
  } else {
    cols = Math.ceil(Math.sqrt(n))
    rows = Math.ceil(n / cols)
  }
  const colWidths = new Array<number>(cols).fill(0)
  const rowHeights = new Array<number>(rows).fill(0)
  worlds.forEach((w, idx) => {
    const r = Math.floor(idx / cols)
    const c = idx % cols
    colWidths[c] = Math.max(colWidths[c], pyInt(w.width))
    rowHeights[r] = Math.max(rowHeights[r], pyInt(w.height))
  })
  const sum = (a: number[]) => a.reduce((s, v) => s + v, 0)
  const totalW = border * 2 + sum(colWidths) + gap * Math.max(0, cols - 1)
  const totalH = border * 2 + sum(rowHeights) + gap * Math.max(0, rows - 1)
  const placements: [number, number][] = worlds.map((w, idx) => {
    const r = Math.floor(idx / cols)
    const c = idx % cols
    let dx = border + sum(colWidths.slice(0, c)) + gap * c
    const dyFromTop = sum(rowHeights.slice(0, r)) + gap * r
    const cellW = colWidths[c]
    const cellH = rowHeights[r]
    dx += Math.floor((cellW - pyInt(w.width)) / 2)
    const dy = totalH - border - dyFromTop - cellH + Math.floor((cellH - pyInt(w.height)) / 2)
    return [dx, dy]
  })
  return { totalW, totalH, placements }
}

function softenChannelEdges(grid: TileGrid, dxTiles: number, dyTiles: number, wTiles: number, hTiles: number): void {
  const deep = grid.indexOf('deep_ocean')
  const close = grid.indexOf('close_ocean')
  const shallow = grid.indexOf('shallow_waters')
  const { width: totalW, height: totalH, cells } = grid
  const rings: [number, number][] = [
    [1, shallow],
    [2, close],
    [3, close],
  ]
  const paintRing = (x: number, y: number) => {
    const here = cells[y * totalW + x]
    if (here === deep || here === close || here === shallow) return
    for (const [dist, tile] of rings) {
      const pts: [number, number][] = [
        [x - dist, y],
        [x + dist, y],
        [x, y - dist],
        [x, y + dist],
      ]
      for (const [nx, ny] of pts) {
        if (nx >= 0 && nx < totalW && ny >= 0 && ny < totalH && cells[ny * totalW + nx] === deep) cells[ny * totalW + nx] = tile
      }
    }
  }
  for (let x = dxTiles; x < dxTiles + wTiles; x++) {
    paintRing(x, dyTiles)
    paintRing(x, dyTiles + hTiles - 1)
  }
  for (let y = dyTiles; y < dyTiles + hTiles; y++) {
    paintRing(dxTiles, y)
    paintRing(dxTiles + wTiles - 1, y)
  }
}

function scatterChannelArchipelago(grid: TileGrid, placements: [number, number][], worlds: SaveData[], seed: number): void {
  const rng = new PyRandom(seed)
  const { width: totalW, height: totalH, cells } = grid
  const occupied: [number, number, number, number][] = worlds.map((world, i) => {
    const [dx, dy] = placements[i]
    return [dx * CHUNK_SIZE - 6, dy * CHUNK_SIZE - 6, (dx + pyInt(world.width)) * CHUNK_SIZE + 6, (dy + pyInt(world.height)) * CHUNK_SIZE + 6]
  })
  const inContinent = (x: number, y: number) => occupied.some(([x0, y0, x1, y1]) => x0 <= x && x < x1 && y0 <= y && y < y1)

  const deep = grid.indexOf('deep_ocean')
  const close = grid.indexOf('close_ocean')
  const shallow = grid.indexOf('shallow_waters')
  const sand = grid.indexOf('sand')
  const hills = grid.indexOf('hills')

  const candidates: [number, number][] = []
  const step = 18
  for (let y = 16; y < totalH - 16; y += step) {
    for (let x = 16; x < totalW - 16; x += step) {
      if (!inContinent(x, y) && cells[y * totalW + x] === deep) candidates.push([x, y])
    }
  }
  if (candidates.length === 0) return

  rng.shuffle(candidates)
  const numIslands = Math.max(3, Math.min(14, Math.floor(candidates.length / 5)))
  const chosen: [number, number, number][] = []
  for (const [cx, cy] of candidates) {
    if (chosen.length >= numIslands) break
    if (chosen.some(([ox, oy]) => (cx - ox) ** 2 + (cy - oy) ** 2 < 26 ** 2)) continue
    const radius = rng.randint(7, 15)
    chosen.push([cx, cy, radius])
  }

  const biomes = ['soil_high:grass_high', 'soil_low:jungle_low', 'soil_low:savanna_low']
  for (const [cx, cy, radius] of chosen) {
    const a1 = rng.uniform(0, 6.28)
    const a2 = rng.uniform(0, 6.28)
    const f1 = rng.randint(2, 4)
    const f2 = rng.randint(3, 6)
    const biome = grid.indexOf(rng.choice(biomes))
    const yEnd = Math.min(totalH - 1, cy + radius + 6)
    const xEnd = Math.min(totalW - 1, cx + radius + 6)
    for (let y = Math.max(1, cy - radius - 5); y < yEnd; y++) {
      for (let x = Math.max(1, cx - radius - 5); x < xEnd; x++) {
        if (inContinent(x, y)) continue
        const dx = x - cx
        const dy = y - cy
        const dist = Math.hypot(dx, dy)
        const ang = Math.atan2(dy, dx)
        const effR = radius * (1.0 + 0.18 * Math.sin(f1 * ang + a1) + 0.1 * Math.cos(f2 * ang + a2))
        const i = y * totalW + x
        if (dist <= effR * 0.42) cells[i] = radius >= 12 && dist <= effR * 0.22 ? hills : biome
        else if (dist <= effR * 0.72) cells[i] = biome
        else if (dist <= effR) cells[i] = sand
        else if (dist <= effR + 2.2 && (cells[i] === deep || cells[i] === close)) cells[i] = shallow
        else if (dist <= effR + 4.4 && cells[i] === deep) cells[i] = close
      }
    }
  }
}

function applyDiplomacyPreset(merged: Record<EntitySection, Rec[]>, groups: number[][], stats: Rec, preset: DiplomacyPreset): void {
  if (preset === 'peace') {
    const now = Number(stats.world_time ?? 100.0)
    for (const war of merged.wars) {
      if (!war.died_time) {
        war.died_time = now
        war.winner = WarWinner.Peace
      }
    }
    return
  }
  if (preset !== 'continent_war' || groups.length < 2) return

  const popByK = new Map<number, number>()
  for (const a of merged.actors_data) {
    const kid = 'civ_kingdom_id' in a ? a.civ_kingdom_id : -1
    if (typeof kid === 'number' && Number.isInteger(kid) && kid > 0) popByK.set(kid, (popByK.get(kid) ?? 0) + 1)
  }
  const kById = new Map<unknown, Rec>()
  for (const k of merged.kingdoms) if (k && typeof k === 'object' && 'id' in k) kById.set(k.id, k)
  const leaders: Rec[] = []
  for (const grp of groups.slice(0, 2)) {
    const valid = grp.filter(kid => kById.has(kid)).map(kid => kById.get(kid)!)
    if (valid.length) {
      valid.sort((a, b) => (popByK.get(b.id as number) ?? 0) - (popByK.get(a.id as number) ?? 0))
      leaders.push(valid[0])
    }
  }
  if (leaders.length < 2) return
  const [k1, k2] = leaders
  const nextWarId = Math.max(0, ...merged.wars.map(w => pyInt(w.id ?? 0))) + 1
  const now = Number(stats.world_time ?? 100.0)
  merged.wars.push({
    id: nextWarId,
    name: `War of ${'name' in k1 ? k1.name : 'West'} and ${'name' in k2 ? k2.name : 'East'}`,
    created_time: now,
    main_attacker: k1.id,
    main_defender: k2.id,
    list_attackers: [k1.id],
    list_defenders: [k2.id],
    past_attackers: [],
    past_defenders: [],
    died_attackers: [],
    died_defenders: [],
    started_by_kingdom_id: k1.id,
    started_by_kingdom_name: 'name' in k1 ? k1.name : '',
    started_by_actor_id: 'kingID' in k1 ? k1.kingID : -1,
    dead_attackers: 0,
    dead_defenders: 0,
    total_deaths: 0,
    renown: 10,
    winner: 0,
  })
  stats.id_war = Math.max(pyInt(stats.id_war ?? 1), nextWarId + 1)
  stats.warsStarted = pyInt(stats.warsStarted ?? 0) + 1
}

/**
 * A stitched world is a new world: drop the EraChronicle id it would otherwise inherit from its first
 * source, so its chronicle doesn't continue (or branch from) that world's history
 */
function forgetWorldId(stats: Rec): void {
  const cd = stats.custom_data
  if (!cd || typeof cd !== 'object') return
  const c = cd as Rec
  delete c.erachronicle_world_id
  const strs = c.custom_data_string
  if (strs && typeof strs === 'object') {
    delete (strs as Rec).erachronicle_world_id
    const dict = (strs as Rec).dict
    if (dict && typeof dict === 'object') delete (dict as Rec).erachronicle_world_id
  }
}

/** Combine 2 or more saves into one playable save */
export function stitchWorlds(worlds: SaveData[], options: StitchOptions = {}): SaveData {
  if (worlds.length < 2) throw new Error('stitchWorlds requires at least 2 worlds')
  const opts: Required<StitchOptions> = { ...DEFAULTS, ...options }
  const { totalW: totalWChunks, totalH: totalHChunks, placements } = computePlacements(worlds, opts)
  const totalWTiles = totalWChunks * CHUNK_SIZE
  const totalHTiles = totalHChunks * CHUNK_SIZE

  const merged = TileGrid.filled(totalWTiles, totalHTiles, opts.fill_tile)
  const flat: Record<(typeof FLAT_TILE_KEYS)[number], number[]> = { fire: [], frozen_tiles: [], conwayEater: [], conwayCreator: [] }
  const entities = {} as Record<EntitySection, Rec[]>
  const offsets = {} as Record<EntitySection, number>
  for (const sec of ENTITY_SECTIONS) {
    entities[sec] = []
    offsets[sec] = 0
  }
  const groups: number[][] = []

  worlds.forEach((world, wi) => {
    const [dxChunks, dyChunks] = placements[wi]
    const dxTiles = dxChunks * CHUNK_SIZE
    const dyTiles = dyChunks * CHUNK_SIZE
    const wTiles = pyInt(world.width) * CHUNK_SIZE
    const hTiles = pyInt(world.height) * CHUNK_SIZE

    const src = decodeTiles(world)
    const remap = src.palette.map(name => merged.indexOf(name))
    for (let y = 0; y < hTiles; y++) {
      const dst = (dyTiles + y) * totalWTiles + dxTiles
      const s = y * wTiles
      for (let x = 0; x < wTiles; x++) merged.cells[dst + x] = remap[src.cells[s + x]]
    }

    if (opts.coast_blend && (opts.gap_chunks > 0 || opts.border_chunks > 0)) softenChannelEdges(merged, dxTiles, dyTiles, wTiles, hTiles)

    for (const key of FLAT_TILE_KEYS) {
      for (const idx of (world[key] as number[] | undefined) ?? []) {
        const [sy, sx] = pyDivmod(pyInt(idx), wTiles)
        if (sx >= 0 && sx < wTiles && sy >= 0 && sy < hTiles) flat[key].push((dyTiles + sy) * totalWTiles + (dxTiles + sx))
      }
    }

    if (opts.mode === 'full') {
      const remapped = remapWorldEntities(world, offsets, dxChunks, dyChunks)
      groups.push(remapped.kingdoms.filter(k => 'id' in k).map(k => pyInt(k.id)))
      for (const sec of ENTITY_SECTIONS) entities[sec].push(...remapped[sec])
      for (const sec of ENTITY_SECTIONS) offsets[sec] += maxIdInSave(world, sec, ENTITY_COUNTERS[sec]) + 100
    }
  })

  if (opts.archipelago && opts.gap_chunks > 0) scatterChannelArchipelago(merged, placements, worlds, opts.seed)

  const enc = encodeTiles(merged)

  const base = worlds[0]
  const stats = structuredClone(base.mapStats ?? {}) as Rec
  forgetWorldId(stats)
  stats.name = opts.name
  stats.world_time = Math.max(...worlds.map(w => Number(w.mapStats?.world_time ?? 0.0)))
  stats.history_current_year = Math.max(...worlds.map(w => pyInt(w.mapStats?.history_current_year ?? 0)))

  if (opts.mode === 'full') {
    for (const key of SUMMED_STATS) {
      const total = worlds.reduce((s, w) => s + (pyInt((w.mapStats as Rec | undefined)?.[key] ?? 0) || 0), 0)
      if (total > 0 || key in stats) stats[key] = total
    }
    stats.population = entities.actors_data.length
    for (const sec of ENTITY_SECTIONS) {
      let maxUsed = 0
      for (const item of entities[sec]) if (item && typeof item === 'object') maxUsed = Math.max(maxUsed, pyInt(item.id ?? 0))
      stats[ENTITY_COUNTERS[sec]] = Math.max(maxUsed + 1, offsets[sec] + 1)
    }
    if (opts.diplomacy_preset !== 'keep') applyDiplomacyPreset(entities, groups, stats, opts.diplomacy_preset)
  } else {
    for (const key of SUMMED_STATS) if (key in stats) stats[key] = 0
    for (const counterKey of Object.values(ENTITY_COUNTERS)) stats[counterKey] = 1
  }

  for (const extra of ['id_projectile', 'id_status']) {
    stats[extra] = worlds.reduce((s, w) => s + (pyInt((w.mapStats as Rec | undefined)?.[extra] ?? 0) || 0), 0) + 100
  }

  const uniqSorted = (a: number[]) => [...new Set(a)].sort((x, y) => x - y)
  const out: SaveData = {
    saveVersion: base.saveVersion ?? 17,
    width: totalWChunks,
    height: totalHChunks,
    hotkey_tabs_data: {},
    camera_pos_x: totalWTiles / 2.0,
    camera_pos_y: totalHTiles / 2.0,
    camera_zoom: Math.max(totalWTiles, totalHTiles) * 0.45,
    mapStats: stats,
    worldLaws: structuredClone(base.worldLaws ?? { list: [] }),
    tileMap: enc.tileMap,
    tileArray: enc.tileArray,
    tileAmounts: enc.tileAmounts,
    fire: uniqSorted(flat.fire),
    conwayEater: uniqSorted(flat.conwayEater),
    conwayCreator: uniqSorted(flat.conwayCreator),
    frozen_tiles: uniqSorted(flat.frozen_tiles),
    tiles: [],
  }
  for (const sec of ENTITY_SECTIONS) (out as Rec)[sec] = entities[sec]
  return out
}

/** Structural integrity check (same checks as verify_save). Empty list = valid. */
export function verifySave(data: SaveData): string[] {
  const errors: string[] = []
  const wChunks = pyInt(data.width ?? 0)
  const hChunks = pyInt(data.height ?? 0)
  const wTiles = wChunks * CHUNK_SIZE
  const hTiles = hChunks * CHUNK_SIZE
  const wZones = wChunks * ZONES_PER_CHUNK
  const hZones = hChunks * ZONES_PER_CHUNK

  const palette = data.tileMap ?? []
  const tArr = data.tileArray ?? []
  const tAmt = data.tileAmounts ?? []
  if (tArr.length !== hTiles || tAmt.length !== hTiles) {
    errors.push(`Row count mismatch: ${tArr.length}/${tAmt.length} vs ${hTiles}`)
  } else {
    for (let y = 0; y < hTiles; y++) {
      const vals = tArr[y]
      const amts = tAmt[y]
      if (vals.length !== amts.length) {
        errors.push(`Row ${y}: tileArray/tileAmounts length mismatch`)
        break
      }
      const s = amts.reduce((a, b) => a + b, 0)
      if (s !== wTiles) {
        errors.push(`Row ${y}: RLE sum ${s} != ${wTiles}`)
        break
      }
      if (vals.some(v => v < 0 || v >= palette.length)) {
        errors.push(`Row ${y}: out-of-range palette index`)
        break
      }
    }
  }

  const maxFlat = wTiles * hTiles
  for (const k of FLAT_TILE_KEYS) {
    for (const idx of (data[k] as number[] | undefined) ?? []) {
      if (!(idx >= 0 && idx < maxFlat)) {
        errors.push(`${k}: flat tile index ${idx} out of [0, ${maxFlat})`)
        break
      }
    }
  }

  const stats = (data.mapStats ?? {}) as Rec
  for (const sec of ENTITY_SECTIONS) {
    const counterKey = ENTITY_COUNTERS[sec]
    const seen = new Set<number>()
    let maxSeen = 0
    for (const item of (data[sec] as Rec[] | undefined) ?? []) {
      const eid = item.id
      if (typeof eid !== 'number' || !Number.isInteger(eid) || eid <= 0) {
        errors.push(`${sec}: invalid id ${eid === undefined ? 'None' : pyStr(eid)}`)
        break
      }
      if (seen.has(eid)) {
        errors.push(`${sec}: duplicate id ${eid}`)
        break
      }
      seen.add(eid)
      if (eid > maxSeen) maxSeen = eid
    }
    if (seen.size) {
      const counter = pyInt(stats[counterKey] ?? 0) || 0
      if (counter <= maxSeen) errors.push(`mapStats.${counterKey} (${counter}) <= max ${sec}.id (${maxSeen})`)
    }
  }

  for (const a of data.actors_data ?? []) {
    const x = pyInt(a.x ?? 0)
    const y = pyInt(a.y ?? 0)
    if (!(x >= 0 && x < wTiles && y >= 0 && y < hTiles)) {
      errors.push(`Actor ${pyStr(a.id)} out of bounds: (${x}, ${y})`)
      break
    }
  }
  for (const b of data.buildings ?? []) {
    const x = pyInt(b.mainX ?? 0)
    const y = pyInt(b.mainY ?? 0)
    if (!(x >= 0 && x < wTiles && y >= 0 && y < hTiles)) {
      errors.push(`Building ${pyStr(b.id)} out of bounds: (${x}, ${y})`)
      break
    }
  }
  for (const c of data.cities ?? []) {
    for (const z of c.zones ?? []) {
      const zx = pyInt(z.x ?? 0)
      const zy = pyInt(z.y ?? 0)
      if (!(zx >= 0 && zx < wZones && zy >= 0 && zy < hZones)) {
        errors.push(`City ${pyStr(c.id)} zone out of bounds: (${zx}, ${zy})`)
        break
      }
    }
  }
  for (const rel of data.relations ?? []) {
    const expected = `${pyStr(rel.kingdom1_id)}_${pyStr(rel.kingdom2_id)}`
    if (rel.rel_id !== expected) {
      errors.push(`Relation ${pyStr(rel.id)} rel_id ${pyStr(rel.rel_id)} != ${expected}`)
      break
    }
  }
  return errors
}
