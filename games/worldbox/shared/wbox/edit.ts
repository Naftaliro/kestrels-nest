// Editing API for the Map Editor and the Save-Slot Editor.
//
// Tile ops work on a TileGrid (decoded once, painted many times) and return TileChange records for
// undo/redo; commitTiles() writes the grid back into the save and fixes the flat tile lists.
// Entity edits work on the save object in place and keep every reference consistent, so
// verifySave() stays clean. A reference the game stores as "none" is removed from the record:
// the game's save classes give those fields DefaultValue(-1), and it omits defaults itself.

import { CHUNK_SIZE, ENTITY_COUNTERS, FLAT_TILE_KEYS, type EntitySection, type FlatTileKey } from './constants'
import { isWaterTile } from './render'
import { applyTiles, TileGrid } from './tiles'
import { UnitProfession, WarWinner, type KingdomData, type SaveData, type WarData, type WorldLawEntry } from './types'

// ── Tile editing ─────────────────────────────────────────────────────────────────────────────

export interface TileChange {
  /** Flat cell indices (y * width + x) that changed */
  indices: Uint32Array
  /** Palette indices before and after, parallel to `indices` */
  before: Uint16Array
  after: Uint16Array
}

class ChangeBuilder {
  private idx: number[] = []
  private b: number[] = []
  private a: number[] = []
  constructor(private grid: TileGrid) {}
  put(i: number, value: number): void {
    const old = this.grid.cells[i]
    if (old === value) return
    this.idx.push(i)
    this.b.push(old)
    this.a.push(value)
    this.grid.cells[i] = value
  }
  done(): TileChange {
    return { indices: Uint32Array.from(this.idx), before: Uint16Array.from(this.b), after: Uint16Array.from(this.a) }
  }
}

export function emptyChange(): TileChange {
  return { indices: new Uint32Array(0), before: new Uint16Array(0), after: new Uint16Array(0) }
}

export function setTile(grid: TileGrid, x: number, y: number, tile: string): TileChange {
  const cb = new ChangeBuilder(grid)
  if (grid.inBounds(x, y)) cb.put(y * grid.width + x, grid.indexOf(tile))
  return cb.done()
}

export type BrushShape = 'circle' | 'square'

/** Paint every tile within `radius` of (cx, cy). Radius 0 paints one tile. */
export function paintBrush(grid: TileGrid, cx: number, cy: number, radius: number, tile: string, shape: BrushShape = 'circle'): TileChange {
  const cb = new ChangeBuilder(grid)
  const v = grid.indexOf(tile)
  const r = Math.max(0, Math.floor(radius))
  const r2 = (radius + 0.5) * (radius + 0.5)
  for (let y = Math.max(0, cy - r); y <= Math.min(grid.height - 1, cy + r); y++) {
    for (let x = Math.max(0, cx - r); x <= Math.min(grid.width - 1, cx + r); x++) {
      if (shape === 'circle' && (x - cx) * (x - cx) + (y - cy) * (y - cy) > r2) continue
      cb.put(y * grid.width + x, v)
    }
  }
  return cb.done()
}

/** Fill the rectangle between two corners (inclusive, clamped to the map) */
export function fillRect(grid: TileGrid, x0: number, y0: number, x1: number, y1: number, tile: string): TileChange {
  const cb = new ChangeBuilder(grid)
  const v = grid.indexOf(tile)
  const xa = Math.max(0, Math.min(x0, x1))
  const xb = Math.min(grid.width - 1, Math.max(x0, x1))
  const ya = Math.max(0, Math.min(y0, y1))
  const yb = Math.min(grid.height - 1, Math.max(y0, y1))
  for (let y = ya; y <= yb; y++) for (let x = xa; x <= xb; x++) cb.put(y * grid.width + x, v)
  return cb.done()
}

export interface FloodOptions {
  /** Also spread diagonally (8-connected). Default 4-connected. */
  diagonal?: boolean
  /** Stop after this many tiles (safety for huge maps). Default: no limit. */
  maxTiles?: number
}

/** Replace the connected area of same tiles around (x, y) */
export function floodFill(grid: TileGrid, x: number, y: number, tile: string, opts: FloodOptions = {}): TileChange {
  const cb = new ChangeBuilder(grid)
  if (!grid.inBounds(x, y)) return cb.done()
  const { width, height, cells } = grid
  const target = cells[y * width + x]
  const v = grid.indexOf(tile)
  if (target === v) return cb.done()
  const max = opts.maxTiles ?? Infinity
  const seen = new Uint8Array(width * height)
  const stack = [y * width + x]
  seen[y * width + x] = 1
  let count = 0
  const dirs = opts.diagonal
    ? [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [1, -1], [-1, 1], [-1, -1]]
    : [[1, 0], [-1, 0], [0, 1], [0, -1]]
  while (stack.length && count < max) {
    const i = stack.pop()!
    cb.put(i, v)
    count++
    const cy = Math.floor(i / width)
    const cx = i - cy * width
    for (const [dx, dy] of dirs) {
      const nx = cx + dx
      const ny = cy + dy
      if (nx < 0 || ny < 0 || nx >= width || ny >= height) continue
      const ni = ny * width + nx
      if (!seen[ni] && cells[ni] === target) {
        seen[ni] = 1
        stack.push(ni)
      }
    }
  }
  return cb.done()
}

/** Replace every tile of one type with another, map-wide */
export function replaceTile(grid: TileGrid, from: string, to: string): TileChange {
  const cb = new ChangeBuilder(grid)
  const src = grid.palette.indexOf(from)
  if (src < 0) return cb.done()
  const v = grid.indexOf(to)
  for (let i = 0; i < grid.cells.length; i++) if (grid.cells[i] === src) cb.put(i, v)
  return cb.done()
}

export function undoTileChange(grid: TileGrid, change: TileChange): void {
  for (let k = change.indices.length - 1; k >= 0; k--) grid.cells[change.indices[k]] = change.before[k]
}

export function redoTileChange(grid: TileGrid, change: TileChange): void {
  for (let k = 0; k < change.indices.length; k++) grid.cells[change.indices[k]] = change.after[k]
}

/** Merge several changes (e.g. one brush stroke) into one undo step */
export function mergeChanges(changes: TileChange[]): TileChange {
  const first = new Map<number, number>()
  const last = new Map<number, number>()
  for (const c of changes) {
    for (let k = 0; k < c.indices.length; k++) {
      const i = c.indices[k]
      if (!first.has(i)) first.set(i, c.before[k])
      last.set(i, c.after[k])
    }
  }
  const idx: number[] = []
  const b: number[] = []
  const a: number[] = []
  for (const [i, before] of first) {
    const after = last.get(i)!
    if (after === before) continue
    idx.push(i)
    b.push(before)
    a.push(after)
  }
  return { indices: Uint32Array.from(idx), before: Uint16Array.from(b), after: Uint16Array.from(a) }
}

const isLava = (name: string) => name.startsWith('lava')

/**
 * Write a grid back into the save and keep the flat tile lists valid:
 * - drops indices outside the map
 * - drops fire / frozen / conway cells on tiles that were repainted (fresh terrain)
 * - drops fire on water and frost on lava
 * - removes duplicates
 */
export function commitTiles(data: SaveData, grid: TileGrid, changes: TileChange[] = []): void {
  applyTiles(data, grid)
  const repainted = new Set<number>()
  for (const c of changes) for (const i of c.indices) repainted.add(i)
  const max = grid.width * grid.height
  for (const key of FLAT_TILE_KEYS) {
    const list = data[key] as number[] | undefined
    if (!Array.isArray(list)) continue
    const seen = new Set<number>()
    data[key] = list.filter(i => {
      if (!Number.isInteger(i) || i < 0 || i >= max || seen.has(i) || repainted.has(i)) return false
      const name = grid.getIndex(i)
      if (key === 'fire' && isWaterTile(name)) return false
      if (key === 'frozen_tiles' && isLava(name)) return false
      seen.add(i)
      return true
    })
  }
}

/** Remove entries from a flat tile list (e.g. put out fires or thaw an area) */
export function clearFlatTiles(data: SaveData, key: FlatTileKey, indices: Iterable<number>): number {
  const list = data[key] as number[] | undefined
  if (!Array.isArray(list)) return 0
  const drop = new Set(indices)
  const before = list.length
  data[key] = list.filter(i => !drop.has(i))
  return before - (data[key] as number[]).length
}

/** Units and buildings standing on the given tiles (so the editor can warn before painting water) */
export function entitiesOnTiles(data: SaveData, indices: Iterable<number>): { actors: number[]; buildings: number[] } {
  const w = data.width * CHUNK_SIZE
  const set = new Set(indices)
  const actors = (data.actors_data ?? []).filter(a => set.has((a.y ?? 0) * w + (a.x ?? 0))).map(a => a.id as number)
  const buildings = (data.buildings ?? []).filter(b => set.has((b.mainY ?? 0) * w + (b.mainX ?? 0))).map(b => b.id as number)
  return { actors, buildings }
}

// ── Helpers ──────────────────────────────────────────────────────────────────────────────────

type Rec = Record<string, unknown>

function stats(data: SaveData): Rec {
  if (!data.mapStats) data.mapStats = {}
  return data.mapStats as Rec
}

function now(data: SaveData): number {
  return Number(data.mapStats?.world_time ?? 0)
}

function bump(data: SaveData, key: string, by = 1): void {
  const s = stats(data)
  s[key] = (Number(s[key] ?? 0) || 0) + by
}

function section<T>(data: SaveData, sec: EntitySection): T[] {
  const d = data as unknown as Rec
  if (!Array.isArray(d[sec])) d[sec] = []
  return d[sec] as T[]
}

/** Next free id for a section; advances the mapStats counter like the game does */
export function nextId(data: SaveData, sec: EntitySection): number {
  const counterKey = ENTITY_COUNTERS[sec]
  const s = stats(data)
  let maxId = 0
  for (const item of section<Rec>(data, sec)) if (typeof item.id === 'number' && item.id > maxId) maxId = item.id
  const id = Math.max(Number(s[counterKey] ?? 1) || 1, maxId + 1)
  s[counterKey] = id + 1
  return id
}

/** Remove a reference field when it points at one of `ids` (the game reads a missing id as -1 = none) */
function unsetIf(rec: Rec, key: string, ids: Set<number>): boolean {
  const v = rec[key]
  if (typeof v === 'number' && ids.has(v)) {
    delete rec[key]
    return true
  }
  return false
}

function byId<T extends { id?: number }>(list: T[] | undefined, id: number): T | undefined {
  return list?.find(r => r.id === id)
}

function requireKingdom(data: SaveData, id: number): KingdomData {
  const k = byId(data.kingdoms, id)
  if (!k) throw new Error(`No kingdom with id ${id}`)
  return k
}

// ── Names, colors, laws, ages ────────────────────────────────────────────────────────────────

export function renameWorld(data: SaveData, name: string): void {
  const n = name.trim()
  if (!n) throw new Error('World name cannot be empty')
  stats(data).name = n
}

const KINGDOM_NAME_REFS: [EntitySection, string, string][] = [
  ['wars', 'started_by_kingdom_id', 'started_by_kingdom_name'],
  ['alliances', 'founder_kingdom_id', 'founder_kingdom_name'],
  ['clans', 'founder_kingdom_id', 'founder_kingdom_name'],
  ['cultures', 'creator_kingdom_id', 'creator_kingdom_name'],
  ['languages', 'creator_kingdom_id', 'creator_kingdom_name'],
  ['religions', 'creator_kingdom_id', 'creator_kingdom_name'],
  ['books', 'author_kingdom_id', 'author_kingdom_name'],
  ['families', 'founder_kingdom_id', 'founder_kingdom_name'],
]

const CITY_NAME_REFS: [EntitySection, string, string][] = [
  ['clans', 'founder_city_id', 'founder_city_name'],
  ['cultures', 'creator_city_id', 'creator_city_name'],
  ['languages', 'creator_city_id', 'creator_city_name'],
  ['religions', 'creator_city_id', 'creator_city_name'],
  ['books', 'author_city_id', 'author_city_name'],
  ['families', 'founder_city_id', 'founder_city_name'],
]

function renameRefs(data: SaveData, refs: [EntitySection, string, string][], id: number, name: string): number {
  let n = 0
  for (const [sec, idKey, nameKey] of refs) {
    for (const rec of section<Rec>(data, sec)) {
      if (rec[idKey] === id && nameKey in rec) {
        rec[nameKey] = name
        n++
      }
    }
  }
  return n
}

export interface RenameOptions {
  /** Also update the copies of the name other records keep (war starter, founders, ...). Default true. */
  updateCopies?: boolean
}

export function renameKingdom(data: SaveData, id: number, name: string, opts: RenameOptions = {}): void {
  const n = name.trim()
  if (!n) throw new Error('Kingdom name cannot be empty')
  requireKingdom(data, id).name = n
  if (opts.updateCopies ?? true) renameRefs(data, KINGDOM_NAME_REFS, id, n)
}

export function renameCity(data: SaveData, id: number, name: string, opts: RenameOptions = {}): void {
  const n = name.trim()
  if (!n) throw new Error('City name cannot be empty')
  const c = byId(data.cities, id)
  if (!c) throw new Error(`No city with id ${id}`)
  c.name = n
  if (opts.updateCopies ?? true) renameRefs(data, CITY_NAME_REFS, id, n)
}

export function setKingdomMotto(data: SaveData, id: number, motto: string): void {
  requireKingdom(data, id).motto = motto
}

/** Set a kingdom's color slot (the game's kingdom color library index). original_color_id is kept. */
export function setKingdomColor(data: SaveData, id: number, colorId: number): void {
  if (!Number.isInteger(colorId) || colorId < 0) throw new Error('Color id must be a non-negative integer')
  requireKingdom(data, id).color_id = colorId
}

/** World laws seen in saveVersion 17 saves, in the game's order */
export const WORLD_LAWS = [
  'world_law_spread_trees', 'world_law_spread_fungi', 'world_law_spread_plants', 'world_law_spread_fast_trees',
  'world_law_spread_fast_fungi', 'world_law_spread_fast_plants', 'world_law_spread_density_high', 'world_law_exploding_mushrooms',
  'world_law_entanglewood', 'world_law_bark_bites_back', 'world_law_plants_tickles', 'world_law_root_pranks', 'world_law_nectar_nap',
  'world_law_gene_spaghetti', 'world_law_mutant_box', 'world_law_glitched_noosphere', 'world_law_drop_of_thoughts',
  'world_law_diplomacy', 'world_law_rites', 'world_law_peaceful_monsters', 'world_law_hunger', 'world_law_vegetation_random_seeds',
  'world_law_roots_without_borders', 'world_law_grow_minerals', 'world_law_grow_grass', 'world_law_biome_overgrowth',
  'world_law_terramorphing', 'world_law_kingdom_expansion', 'world_law_old_age', 'world_law_animals_spawn',
  'world_law_animals_babies', 'world_law_rebellions', 'world_law_border_stealing', 'world_law_erosion', 'world_law_forever_lava',
  'world_law_forever_cold', 'world_law_disasters_nature', 'world_law_clouds', 'world_law_evolution_events',
  'world_law_disasters_other', 'world_law_rat_plague', 'world_law_angry_civilians', 'world_law_civ_babies',
  'world_law_civ_migrants', 'world_law_forever_tumor_creep', 'world_law_civ_army', 'world_law_civ_limit_population_100',
  'world_law_gaias_covenant', 'world_law_cursed_world',
] as const

/** World ages, also stored in worldLaws.list (an "on" age can be picked by the age cycle) */
export const WORLD_AGES = [
  'age_hope', 'age_sun', 'age_dark', 'age_tears', 'age_moon', 'age_chaos', 'age_wonders', 'age_ice', 'age_ash', 'age_despair', 'age_unknown',
] as const

function lawList(data: SaveData): WorldLawEntry[] {
  if (!data.worldLaws || typeof data.worldLaws !== 'object') data.worldLaws = { list: [] }
  if (!Array.isArray(data.worldLaws.list)) data.worldLaws.list = []
  return data.worldLaws.list
}

/** All laws/ages in the save with their state. A missing boolVal means ON (the game's default is true). */
export function getWorldLaws(data: SaveData): { name: string; enabled: boolean }[] {
  return lawList(data).map(e => ({ name: e.name, enabled: e.boolVal !== false }))
}

/**
 * Turn a world law (or an age) on or off. A law the save doesn't list yet is added.
 * Laws missing from the list fall back to the game's own default for that law.
 */
export function setWorldLaw(data: SaveData, name: string, enabled: boolean): void {
  const list = lawList(data)
  let entry = list.find(e => e.name === name)
  if (!entry) {
    entry = { name }
    list.push(entry)
  }
  if (enabled) delete entry.boolVal
  else entry.boolVal = false
}

/** Switch the current world age. Restarts the age timer; the age cycle continues from this slot. */
export function setWorldAge(data: SaveData, ageId: string): void {
  if (!/^age_[a-z_]+$/.test(ageId)) throw new Error(`Not a world age id: ${ageId}`)
  const s = stats(data)
  s.world_age_id = ageId
  const slots = s.world_ages_slots
  const slot = Number(s.world_age_slot_index ?? 0)
  if (Array.isArray(slots) && slot >= 0 && slot < slots.length) slots[slot] = ageId
  s.world_age_started_at = now(data)
  s.same_world_age_started_at = now(data)
  s.current_age_progress = 0
}

// ── Wars ─────────────────────────────────────────────────────────────────────────────────────

export function isWarActive(w: WarData): boolean {
  return !w.died_time && !w.winner
}

function endWarRecord(data: SaveData, war: WarData, winner: number): void {
  const t = now(data)
  war.died_time = t
  war.winner = winner
  const a = war.main_attacker
  const d = war.main_defender
  if (typeof a === 'number' && typeof d === 'number') {
    for (const rel of data.relations ?? []) {
      if ((rel.kingdom1_id === a && rel.kingdom2_id === d) || (rel.kingdom1_id === d && rel.kingdom2_id === a)) rel.timestamp_last_war_ended = t
    }
  }
}

/** End one war as a peace */
export function endWar(data: SaveData, warId: number): void {
  const war = byId(data.wars, warId)
  if (!war) throw new Error(`No war with id ${warId}`)
  if (!isWarActive(war)) return
  endWarRecord(data, war, WarWinner.Peace)
  bump(data, 'peacesMade')
}

/** End every active war as a peace. Returns how many ended. */
export function endAllWars(data: SaveData): number {
  let n = 0
  for (const war of data.wars ?? []) {
    if (!isWarActive(war)) continue
    endWarRecord(data, war, WarWinner.Peace)
    n++
  }
  if (n) bump(data, 'peacesMade', n)
  return n
}

function ensureRelation(data: SaveData, k1: number, k2: number): void {
  const rels = section<Rec>(data, 'relations')
  if (rels.some(r => (r.kingdom1_id === k1 && r.kingdom2_id === k2) || (r.kingdom1_id === k2 && r.kingdom2_id === k1))) return
  rels.push({ rel_id: `${k1}_${k2}`, kingdom1_id: k1, kingdom2_id: k2, id: nextId(data, 'relations'), created_time: now(data) })
}

/** Declare a war between two kingdoms. Returns the new war's id. */
export function startWar(data: SaveData, attackerId: number, defenderId: number, name?: string): number {
  if (attackerId === defenderId) throw new Error('A kingdom cannot declare war on itself')
  const att = requireKingdom(data, attackerId)
  const def = requireKingdom(data, defenderId)
  const atWar = (data.wars ?? []).some(
    w =>
      isWarActive(w) &&
      (((w.list_attackers ?? []).includes(attackerId) && (w.list_defenders ?? []).includes(defenderId)) ||
        ((w.list_attackers ?? []).includes(defenderId) && (w.list_defenders ?? []).includes(attackerId))),
  )
  if (atWar) throw new Error(`${att.name ?? attackerId} and ${def.name ?? defenderId} are already at war`)
  ensureRelation(data, attackerId, defenderId)
  const id = nextId(data, 'wars')
  const war: WarData = {
    list_attackers: [attackerId],
    list_defenders: [defenderId],
    past_attackers: [],
    past_defenders: [],
    died_attackers: [],
    died_defenders: [],
    main_attacker: attackerId,
    main_defender: defenderId,
    started_by_kingdom_name: att.name ?? '',
    started_by_kingdom_id: attackerId,
    renown: 10,
    id,
    name: (name ?? '').trim() || `War of ${att.name ?? 'the West'} and ${def.name ?? 'the East'}`,
    created_time: now(data),
  }
  if (typeof att.kingID === 'number' && att.kingID > 0) {
    war.started_by_actor_id = att.kingID
    const king = byId(data.actors_data, att.kingID)
    if (king?.name) war.started_by_actor_name = king.name
  }
  section<WarData>(data, 'wars').push(war)
  att.timestamp_last_war = now(data)
  bump(data, 'warsStarted')
  return id
}

// ── Removing units and kingdoms ──────────────────────────────────────────────────────────────

/** Delete items nobody holds any more (from the candidates only) */
function dropOrphanItems(data: SaveData, candidates: Set<number>): number {
  if (!candidates.size) return 0
  const held = new Set<number>()
  for (const a of data.actors_data ?? []) for (const i of a.saved_items ?? []) held.add(i)
  for (const c of data.cities ?? []) for (const list of Object.values(c.equipment ?? {})) if (Array.isArray(list)) for (const i of list) held.add(i)
  const items = data.items ?? []
  const before = items.length
  data.items = items.filter(it => !(candidates.has(it.id as number) && !held.has(it.id as number)))
  return before - data.items.length
}

/** Delete units and clear every live reference to them. Returns how many were removed. */
export function removeUnits(data: SaveData, ids: Iterable<number>): number {
  const gone = new Set(ids)
  const actors = data.actors_data ?? []
  const removed = actors.filter(a => gone.has(a.id as number))
  if (!removed.length) return 0
  const itemCandidates = new Set<number>()
  for (const a of removed) for (const i of a.saved_items ?? []) itemCandidates.add(i)
  data.actors_data = actors.filter(a => !gone.has(a.id as number))

  for (const a of data.actors_data) {
    const r = a as Rec
    unsetIf(r, 'lover', gone)
    unsetIf(r, 'best_friend_id', gone)
    unsetIf(r, 'transportID', gone)
  }
  for (const c of data.cities ?? []) unsetIf(c as Rec, 'leaderID', gone)
  for (const k of data.kingdoms ?? []) unsetIf(k as Rec, 'kingID', gone)
  for (const ar of data.armies ?? []) unsetIf(ar as Rec, 'id_captain', gone)
  for (const cl of data.clans ?? []) unsetIf(cl as Rec, 'chief_id', gone)
  for (const fm of data.families ?? []) unsetIf(fm as Rec, 'alpha_id', gone)
  // Plots need their founder alive
  const plots = data.plots ?? []
  const deadPlots = new Set(plots.filter(p => gone.has(p.founder_id as number) || gone.has(p.id_initiator_actor as number)).map(p => p.id as number))
  if (deadPlots.size) removePlots(data, deadPlots)
  for (const p of data.plots ?? []) {
    unsetIf(p as Rec, 'id_target_actor', gone)
    if (Array.isArray(p.supporters)) p.supporters = p.supporters.filter(s => !gone.has(s))
  }
  dropOrphanItems(data, itemCandidates)
  stats(data).population = data.actors_data.length
  return removed.length
}

function removePlots(data: SaveData, ids: Set<number>): void {
  data.plots = (data.plots ?? []).filter(p => !ids.has(p.id as number))
  for (const a of data.actors_data ?? []) unsetIf(a as Rec, 'plot', ids)
}

export interface RemoveKingdomOptions {
  /**
   * What happens to the kingdom's people:
   * - 'release' (default): they stay on the map without a kingdom or city
   * - 'delete': they are removed too
   */
  units?: 'release' | 'delete'
}

export interface RemoveKingdomResult {
  cities: number
  units: number
  armies: number
  warsEnded: number
}

/**
 * Remove a kingdom with its cities and armies. Buildings stay as abandoned buildings (no city),
 * wars it led end (the other side wins), it leaves alliances (an alliance left with one member
 * dissolves), and plots against it are dropped.
 */
export function removeKingdom(data: SaveData, id: number, opts: RemoveKingdomOptions = {}): RemoveKingdomResult {
  requireKingdom(data, id)

  const cityIds = new Set((data.cities ?? []).filter(c => c.kingdomID === id).map(c => c.id as number))
  const armyIds = new Set((data.armies ?? []).filter(a => a.id_kingdom === id || cityIds.has(a.id_city as number)).map(a => a.id as number))
  const itemCandidates = new Set<number>()
  for (const c of data.cities ?? []) if (cityIds.has(c.id as number)) for (const list of Object.values(c.equipment ?? {})) if (Array.isArray(list)) for (const i of list) itemCandidates.add(i)

  // People
  const members = (data.actors_data ?? []).filter(a => a.civ_kingdom_id === id || cityIds.has(a.cityID as number))
  let units = 0
  if (opts.units === 'delete') {
    units = removeUnits(data, members.map(a => a.id as number))
  } else {
    for (const a of members) {
      const r = a as Rec
      delete r.civ_kingdom_id
      delete r.cityID
      unsetIf(r, 'army', armyIds)
      if (a.profession === UnitProfession.King || a.profession === UnitProfession.Leader || a.profession === UnitProfession.Warrior) a.profession = UnitProfession.Unit
    }
  }
  for (const a of data.actors_data ?? []) unsetIf(a as Rec, 'army', armyIds)

  // Cities, buildings, armies
  data.cities = (data.cities ?? []).filter(c => !cityIds.has(c.id as number))
  for (const b of data.buildings ?? []) unsetIf(b as Rec, 'cityID', cityIds)
  data.armies = (data.armies ?? []).filter(a => !armyIds.has(a.id as number))

  // Wars
  let warsEnded = 0
  for (const w of data.wars ?? []) {
    const onAtt = (w.list_attackers ?? []).includes(id)
    const onDef = (w.list_defenders ?? []).includes(id)
    if (!isWarActive(w)) continue
    if (onAtt) {
      w.list_attackers = (w.list_attackers ?? []).filter(k => k !== id)
      w.died_attackers = [...(w.died_attackers ?? []), id]
    }
    if (onDef) {
      w.list_defenders = (w.list_defenders ?? []).filter(k => k !== id)
      w.died_defenders = [...(w.died_defenders ?? []), id]
    }
    const lostAttack = w.main_attacker === id || (w.list_attackers ?? []).length === 0
    const lostDefence = w.main_defender === id || (w.list_defenders ?? []).length === 0
    if (lostAttack || lostDefence) {
      endWarRecord(data, w, lostAttack && lostDefence ? WarWinner.Nobody : lostAttack ? WarWinner.Defenders : WarWinner.Attackers)
      warsEnded++
    }
  }

  // Alliances
  const keep: typeof data.alliances = []
  for (const al of data.alliances ?? []) {
    if (!(al.kingdoms ?? []).includes(id)) {
      keep.push(al)
      continue
    }
    al.kingdoms = (al.kingdoms ?? []).filter(k => k !== id)
    if (al.kingdoms.length >= 2) keep.push(al)
    else {
      for (const k of data.kingdoms ?? []) if (k.allianceID === al.id) delete (k as Rec).allianceID
      bump(data, 'alliancesDissolved')
    }
  }
  data.alliances = keep

  // Relations and plots
  data.relations = (data.relations ?? []).filter(r => r.kingdom1_id !== id && r.kingdom2_id !== id)
  const plotIds = new Set(
    (data.plots ?? [])
      .filter(p => p.id_target_kingdom === id || p.id_initiator_kingdom === id || cityIds.has(p.id_target_city as number) || cityIds.has(p.id_initiator_city as number))
      .map(p => p.id as number),
  )
  if (plotIds.size) removePlots(data, plotIds)

  data.kingdoms = (data.kingdoms ?? []).filter(k => k.id !== id)
  bump(data, 'kingdomsDestroyed')
  if (cityIds.size) bump(data, 'citiesDestroyed', cityIds.size)
  dropOrphanItems(data, itemCandidates)
  stats(data).population = (data.actors_data ?? []).length
  return { cities: cityIds.size, units, armies: armyIds.size, warsEnded }
}

