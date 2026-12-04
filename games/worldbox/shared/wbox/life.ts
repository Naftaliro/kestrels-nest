// "Paint with life": placing kingdoms, cities, units and creature lairs into a save, and clearing
// units out of an area. Every op keeps the save's references whole (ids from the mapStats id_*
// counters, cities point at their kingdom, units at their city/kingdom, kings and leaders are
// real units) and leaves verifySave clean.
//
// New units are cloned from an existing unit of the same species in the world whenever there is
// one, so they carry every field the game wrote for that species (health, traits, subspecies...),
// minus anything personal (relations, family, items, history). A species the world has never seen
// gets a plain record instead; how the game takes that is one of the in-game checks (FORMAT.md).
//
// No Node imports: the Map Editor page uses speciesInWorld/standable for its pickers.

import { CHUNK_SIZE, ZONE_SIZE } from './constants'
import type { ActorData, CityData, KingdomData, SaveData } from './types'
import { nextId, removeUnits } from './edit'

type Rec = Record<string, unknown>

/** Can a unit stand on this tile? (not water, lava, pits or mountain tops) */
export function standable(tile: string): boolean {
  const base = tile.split(':')[0]
  return !(
    base.endsWith('ocean') ||
    base === 'shallow_waters' ||
    base.startsWith('pit_') ||
    base.startsWith('lava') ||
    base === 'summit' ||
    base === 'mountains'
  )
}

export type LandTest = (x: number, y: number) => boolean

// ── What lives in the world ─────────────────────────────────────────────────────────────────

export interface SpeciesInfo {
  /** actor asset id, e.g. "human", "demon" */
  id: string
  units: number
  /** units in a kingdom */
  civ: number
  /** kingdoms founded by this species */
  kingdoms: number
  /** has at least one subspecies in the save (clones keep it) */
  hasSubspecies: boolean
}

const NOT_LIFE = /^boat_|^ufo|^tornado|^god_finger|^crabzilla_arm|^zombie_dragon_part/

/** Every living species in the world, most common first. Boats and other non-living actors are left out. */
export function speciesInWorld(data: SaveData): SpeciesInfo[] {
  const by = new Map<string, SpeciesInfo>()
  const get = (id: string) => {
    let s = by.get(id)
    if (!s) by.set(id, (s = { id, units: 0, civ: 0, kingdoms: 0, hasSubspecies: false }))
    return s
  }
  for (const a of data.actors_data ?? []) {
    const id = String(a.asset_id ?? '')
    if (!id || NOT_LIFE.test(id)) continue
    const s = get(id)
    s.units++
    if (num(a.civ_kingdom_id, -1) > 0) s.civ++
  }
  for (const k of data.kingdoms ?? []) {
    const id = String(k.original_actor_asset ?? '')
    if (id && !NOT_LIFE.test(id)) get(id).kingdoms++
  }
  for (const sp of data.subspecies ?? []) {
    const id = String((sp as Rec).species_id ?? '')
    if (id && by.has(id)) by.get(id)!.hasSubspecies = true
  }
  return [...by.values()].sort((a, b) => b.units - a.units || a.id.localeCompare(b.id))
}

/**
 * Species the game ships with that can be placed even if this world has none yet.
 * Placing one of these into a world that has never had it is an in-game check (no template unit
 * to copy, no subspecies yet).
 */
export const KNOWN_SPECIES = [
  'human', 'elf', 'orc', 'dwarf',
  'sheep', 'cow', 'chicken', 'rabbit', 'wolf', 'bear', 'cat', 'dog', 'fox', 'rat', 'penguin', 'monkey',
  'buffalo', 'rhino', 'ostrich', 'crocodile', 'hyena', 'crab', 'snake', 'frog', 'scorpion', 'bee', 'beetle',
  'demon', 'fire_elemental', 'cold_one', 'evil_mage', 'white_mage', 'necromancer', 'skeleton', 'zombie',
  'alien', 'bandit', 'dragon', 'warden',
] as const

// ── Small helpers ───────────────────────────────────────────────────────────────────────────

function num(v: unknown, d: number): number {
  const n = typeof v === 'number' ? v : Number(v)
  return Number.isFinite(n) ? n : d
}

function now(data: SaveData): number {
  return num(data.mapStats?.world_time, 0)
}

function list<T>(data: SaveData, key: 'kingdoms' | 'cities' | 'actors_data' | 'families'): T[] {
  const d = data as unknown as Rec
  if (!Array.isArray(d[key])) d[key] = []
  return d[key] as T[]
}

/** Deterministic little RNG (mulberry32), so the same placement gives the same world */
export function rng(seed: number): () => number {
  let a = seed >>> 0 || 0x9e3779b9
  return () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

const SYL_A = ['ka', 'ra', 'mo', 'el', 'th', 'va', 'dor', 'an', 'is', 'gal', 'ur', 'ny', 'sel', 'bru', 'qu', 'za', 'lo', 'mir', 'ost', 'fen']
const SYL_B = ['ra', 'nia', 'mar', 'dor', 'los', 'eth', 'gar', 'wen', 'heim', 'ria', 'tar', 'mund', 'zar', 'ven', 'kar', 'lin', 'oth', 'ia', 'rek', 'sa']

/** A pronounceable made-up name */
export function makeName(rand: () => number, parts = 2): string {
  let s = SYL_A[Math.floor(rand() * SYL_A.length)]
  for (let i = 1; i < parts; i++) s += SYL_B[Math.floor(rand() * SYL_B.length)]
  return s.charAt(0).toUpperCase() + s.slice(1)
}

function worldTiles(data: SaveData): { w: number; h: number } {
  return { w: num(data.width, 0) * CHUNK_SIZE, h: num(data.height, 0) * CHUNK_SIZE }
}

/** Tiles within `radius` of (x, y) that pass `ok`, nearest first (ties broken by the rng) */
function tilesAround(data: SaveData, x: number, y: number, radius: number, ok: LandTest | undefined, rand: () => number): [number, number][] {
  const { w, h } = worldTiles(data)
  const r = Math.max(0, Math.floor(radius))
  const out: [number, number, number][] = []
  for (let dy = -r; dy <= r; dy++) {
    for (let dx = -r; dx <= r; dx++) {
      const d2 = dx * dx + dy * dy
      if (d2 > r * r + r) continue
      const tx = x + dx
      const ty = y + dy
      if (tx < 0 || ty < 0 || tx >= w || ty >= h) continue
      if (ok && !ok(tx, ty)) continue
      out.push([tx, ty, d2 + rand() * 0.9])
    }
  }
  out.sort((a, b) => a[2] - b[2])
  return out.map(([a, b]) => [a, b])
}

// Fields that belong to one particular unit and must not be copied onto a new one
const PERSONAL = [
  'id', 'name', 'x', 'y', 'created_time', 'died_time', 'past_names', 'favorite',
  'cityID', 'civ_kingdom_id', 'homeBuildingID', 'transportID', 'army', 'clan', 'lover', 'best_friend_id',
  'parent_id_1', 'parent_id_2', 'family', 'ancestor_family', 'plot', 'saved_items', 'inventory',
  'kills', 'births', 'renown', 'loot', 'money', 'experience', 'level', 'generation', 'age_overgrowth',
  'culture', 'language', 'religion', 'name_culture_id', 'profession', 'custom_data_int', 'custom_data_long',
  'custom_data_string', 'custom_data_bool', 'custom_data_flags',
]

function templateFor(data: SaveData, species: string, preferCiv: boolean): ActorData | null {
  let civ: ActorData | null = null
  let wild: ActorData | null = null
  for (const a of data.actors_data ?? []) {
    if (a.asset_id !== species) continue
    if (num(a.civ_kingdom_id, -1) > 0) civ ??= a
    else wild ??= a
    if (civ && wild) break
  }
  return preferCiv ? civ ?? wild : wild ?? civ
}

/** The most common subspecies of a species in the world, or -1 */
function mainSubspecies(data: SaveData, species: string): number {
  const counts = new Map<number, number>()
  for (const a of data.actors_data ?? []) {
    if (a.asset_id !== species) continue
    const s = num(a.subspecies, -1)
    if (s > 0) counts.set(s, (counts.get(s) ?? 0) + 1)
  }
  let best = -1
  let bestN = 0
  for (const [s, n] of counts) if (n > bestN) { best = s; bestN = n }
  if (best > 0) return best
  for (const sp of data.subspecies ?? []) if ((sp as Rec).species_id === species && num(sp.id, -1) > 0) return num(sp.id, -1)
  return -1
}

function newUnit(data: SaveData, species: string, x: number, y: number, rand: () => number, template: ActorData | null, subspecies: number): ActorData {
  const base: Rec = template ? structuredClone(template) as Rec : { health: 100, nutrition: 100, happiness: 50, stamina: 100 }
  for (const k of PERSONAL) delete base[k]
  base.asset_id = species
  if (subspecies > 0) base.subspecies = subspecies
  else delete base.subspecies
  base.id = nextId(data, 'actors_data')
  base.name = makeName(rand)
  base.x = x
  base.y = y
  base.created_time = now(data)
  base.profession = 2
  if (base.sex !== 2) base.sex = rand() < 0.5 ? 0 : 1
  if (!(num(base.health, 0) > 0)) base.health = 100
  return base as ActorData
}

// ── Units ───────────────────────────────────────────────────────────────────────────────────

export interface AddUnitsOptions {
  species: string
  x: number
  y: number
  /** scatter radius in tiles */
  radius: number
  count: number
  /** only tiles that pass this (the editor passes "not water/lava") */
  isLand?: LandTest
  /** put them in this city (and its kingdom) */
  cityId?: number
  seed?: number
}

/** Scatter `count` new units around (x, y). Returns the new unit ids (fewer when there's no room). */
export function addUnits(data: SaveData, opts: AddUnitsOptions): number[] {
  const species = String(opts.species ?? '').trim()
  if (!/^[a-z0-9_]{1,48}$/.test(species)) throw new Error(`Unknown species "${species}"`)
  const count = Math.max(0, Math.min(500, Math.floor(opts.count)))
  if (!count) return []
  const rand = rng(opts.seed ?? opts.x * 73856093 ^ opts.y * 19349663)
  let city: CityData | undefined
  if (opts.cityId !== undefined) {
    city = (data.cities ?? []).find(c => c.id === opts.cityId)
    if (!city) throw new Error(`No city with id ${opts.cityId}`)
  }
  const kingdomId = city ? num(city.kingdomID, -1) : -1
  const kingdom = kingdomId > 0 ? (data.kingdoms ?? []).find(k => k.id === kingdomId) : undefined
  const spots = tilesAround(data, Math.floor(opts.x), Math.floor(opts.y), Math.max(0, opts.radius), opts.isLand, rand)
  if (!spots.length) return []
  const template = templateFor(data, species, !!city)
  const subspecies = template ? num(template.subspecies, -1) : mainSubspecies(data, species)
  const actors = list<ActorData>(data, 'actors_data')
  const ids: number[] = []
  for (let i = 0; i < count; i++) {
    // more units than free tiles: they share tiles, like a crowd does in the game
    const [tx, ty] = spots[i < spots.length ? i : Math.floor(rand() * spots.length)]
    const u = newUnit(data, species, tx, ty, rand, template, subspecies) as Rec
    if (city) {
      u.cityID = city.id
      if (kingdomId > 0) u.civ_kingdom_id = kingdomId
      const k = kingdom as Rec | undefined
      for (const [unitKey, src] of [['culture', 'id_culture'], ['language', 'id_language'], ['religion', 'id_religion']] as const) {
        const v = num(k?.[src] ?? (city as Rec)[src], -1)
        if (v > 0) u[unitKey] = v
      }
    }
    actors.push(u as ActorData)
    ids.push(u.id as number)
  }
  return ids
}

/** Remove every unit standing within `radius` tiles of (x, y). Returns how many were removed. */
export function removeUnitsInArea(data: SaveData, x: number, y: number, radius: number): number {
  const r = Math.max(0, radius)
  const r2 = r * r + r
  const ids: number[] = []
  for (const a of data.actors_data ?? []) {
    const dx = num(a.x, 0) - x
    const dy = num(a.y, 0) - y
    if (dx * dx + dy * dy <= r2) ids.push(a.id as number)
  }
  return ids.length ? removeUnits(data, ids) : 0
}

/** A creature lair: a tight pack of one species that belongs to one family, so it moves and breeds as a group */
export function placeLair(data: SaveData, opts: { species: string; x: number; y: number; count: number; isLand?: LandTest; seed?: number; name?: string }): { familyId: number; unitIds: number[] } {
  const count = Math.max(2, Math.min(60, Math.floor(opts.count)))
  const unitIds = addUnits(data, { species: opts.species, x: opts.x, y: opts.y, radius: Math.max(2, Math.ceil(Math.sqrt(count))), count, isLand: opts.isLand, seed: opts.seed })
  if (!unitIds.length) return { familyId: -1, unitIds }
  const rand = rng((opts.seed ?? 7) * 31 + 1)
  const familyId = nextId(data, 'families')
  const units = (data.actors_data ?? []).filter(a => unitIds.includes(a.id as number))
  const subspecies = num(units[0]?.subspecies, -1)
  const fam: Rec = {
    id: familyId,
    name: String(opts.name ?? '').trim().slice(0, 40) || `${makeName(rand)} Lair`,
    created_time: now(data),
    species_id: opts.species,
    alpha_id: unitIds[0],
    main_founder_id_1: unitIds[0],
  }
  if (unitIds[1] !== undefined) fam.main_founder_id_2 = unitIds[1]
  if (subspecies > 0) fam.subspecies_id = subspecies
  list<Rec>(data, 'families').push(fam)
  for (const u of units) (u as Rec).family = familyId
  return { familyId, unitIds }
}

// ── Cities and kingdoms ─────────────────────────────────────────────────────────────────────

/** zone index (zy * zonesW + zx) -> owning city id */
function zoneOwners(data: SaveData): { owner: Map<number, number>; zonesW: number; zonesH: number } {
  const { w, h } = worldTiles(data)
  const zonesW = Math.ceil(w / ZONE_SIZE)
  const zonesH = Math.ceil(h / ZONE_SIZE)
  const owner = new Map<number, number>()
  for (const c of data.cities ?? []) for (const z of c.zones ?? []) owner.set(num(z.y, 0) * zonesW + num(z.x, 0), c.id as number)
  return { owner, zonesW, zonesH }
}

/** Mostly land (3 of 5 sample points), or the zone the city is founded in when that very tile is land */
function zoneIsLand(isLand: LandTest, zx: number, zy: number, heart: [number, number] | null): boolean {
  if (heart && isLand(heart[0], heart[1])) return true
  const x0 = zx * ZONE_SIZE
  const y0 = zy * ZONE_SIZE
  let n = 0
  for (const [dx, dy] of [[4, 4], [1, 1], [6, 1], [1, 6], [6, 6]]) if (isLand(x0 + dx, y0 + dy)) n++
  return n >= 3
}

export interface CreateCityOptions {
  kingdomId: number
  name?: string
  /** tile at the city's heart */
  x: number
  y: number
  /** how far the city's land reaches, in 8x8-tile zones (1 = the 3x3 zones around it) */
  radiusZones?: number
  isLand?: LandTest
  seed?: number
}

/**
 * A new city for an existing kingdom, claiming the free land zones around (x, y). Zones another
 * city owns, and zones whose middle is water, are left alone. Throws when there's no free land.
 */
export function createCity(data: SaveData, opts: CreateCityOptions): { cityId: number; zones: number } {
  const kingdom = (data.kingdoms ?? []).find(k => k.id === opts.kingdomId)
  if (!kingdom) throw new Error(`No kingdom with id ${opts.kingdomId}`)
  const rand = rng(opts.seed ?? (opts.x * 92821) ^ (opts.y * 68917))
  const { owner, zonesW, zonesH } = zoneOwners(data)
  const r = Math.max(0, Math.min(6, Math.floor(opts.radiusZones ?? 1)))
  const czx = Math.floor(opts.x / ZONE_SIZE)
  const czy = Math.floor(opts.y / ZONE_SIZE)
  const zones: { x: number; y: number }[] = []
  for (let dy = -r; dy <= r; dy++) {
    for (let dx = -r; dx <= r; dx++) {
      if (dx * dx + dy * dy > r * r + r) continue
      const zx = czx + dx
      const zy = czy + dy
      if (zx < 0 || zy < 0 || zx >= zonesW || zy >= zonesH) continue
      if (owner.has(zy * zonesW + zx)) continue
      if (opts.isLand && !zoneIsLand(opts.isLand, zx, zy, dx === 0 && dy === 0 ? [Math.floor(opts.x), Math.floor(opts.y)] : null)) continue
      zones.push({ x: zx, y: zy })
    }
  }
  if (!zones.length) throw new Error('There is no free land there for a city (it is water, or another city owns it).')
  const cityId = nextId(data, 'cities')
  const k = kingdom as Rec
  const city: Rec = {
    id: cityId,
    name: String(opts.name ?? '').trim().slice(0, 40) || makeName(rand),
    created_time: now(data),
    kingdomID: kingdom.id,
    last_kingdom_id: kingdom.id,
    original_actor_asset: k.original_actor_asset,
    zones: zones.map(z => { const o: Rec = {}; if (z.x) o.x = z.x; if (z.y) o.y = z.y; return o }),
  }
  for (const key of ['id_culture', 'id_language', 'id_religion']) if (num(k[key], -1) > 0) city[key] = k[key]
  list<CityData>(data, 'cities').push(city as CityData)
  if (num(k.capitalID, -1) <= 0) {
    k.capitalID = cityId
    k.last_capital_id = cityId
  }
  return { cityId, zones: zones.length }
}

export interface CreateKingdomOptions {
  species: string
  name?: string
  /** the game's color_id (index into its kingdom color library) */
  colorId?: number
  bannerBackground?: number
  bannerIcon?: number
  motto?: string
  x: number
  y: number
  radiusZones?: number
  /** founding population (a king, a city leader and the rest); at least 2 */
  settlers?: number
  isLand?: LandTest
  seed?: number
}

export interface CreateKingdomResult {
  kingdomId: number
  cityId: number
  unitIds: number[]
  kingId: number
}

/**
 * A new kingdom with its capital at (x, y): the kingdom, a capital city claiming the land around,
 * and its founding people (the first is crowned king, the second leads the capital). The kingdom
 * shares the culture, language and religion of an existing kingdom of the same species when there
 * is one; otherwise the game gives it its own when it loads.
 */
export function createKingdom(data: SaveData, opts: CreateKingdomOptions): CreateKingdomResult {
  const species = String(opts.species ?? '').trim()
  if (!/^[a-z0-9_]{1,48}$/.test(species)) throw new Error(`Unknown species "${species}"`)
  const rand = rng(opts.seed ?? (opts.x * 31337) ^ (opts.y * 7919))
  const kingdomId = nextId(data, 'kingdoms')
  const kin = (data.kingdoms ?? []).find(k => k.original_actor_asset === species) as Rec | undefined
  const usedColors = new Set((data.kingdoms ?? []).map(k => num(k.color_id, -1)))
  let colorId = opts.colorId !== undefined && Number.isInteger(opts.colorId) && opts.colorId >= 0 ? opts.colorId : -1
  if (colorId < 0) { colorId = 0; while (usedColors.has(colorId) && colorId < 200) colorId++ }
  const kingdom: Rec = {
    id: kingdomId,
    name: String(opts.name ?? '').trim().slice(0, 40) || makeName(rand, 2),
    created_time: now(data),
    original_actor_asset: species,
    color_id: colorId,
    original_color_id: colorId,
    banner_background_id: Math.max(0, Math.floor(opts.bannerBackground ?? rand() * 8)),
    banner_icon_id: Math.max(0, Math.floor(opts.bannerIcon ?? rand() * 8)),
  }
  if (opts.motto && String(opts.motto).trim()) kingdom.motto = String(opts.motto).trim().slice(0, 80)
  for (const key of ['id_culture', 'id_language', 'id_religion']) if (kin && num(kin[key], -1) > 0) kingdom[key] = kin[key]
  const kingdoms = list<KingdomData>(data, 'kingdoms')
  kingdoms.push(kingdom as KingdomData)

  let cityId: number
  try {
    cityId = createCity(data, { kingdomId, x: opts.x, y: opts.y, radiusZones: opts.radiusZones ?? 1, isLand: opts.isLand, seed: opts.seed }).cityId
  } catch (err) {
    // no land: take the kingdom back out, and the id counter with it
    kingdoms.pop()
    const s = data.mapStats as Rec
    if (num(s.id_kingdom, 0) === kingdomId + 1) s.id_kingdom = kingdomId
    throw err
  }
  const settlers = Math.max(2, Math.min(200, Math.floor(opts.settlers ?? 12)))
  const unitIds = addUnits(data, { species, x: opts.x, y: opts.y, radius: 4 + Math.ceil(Math.sqrt(settlers)), count: settlers, isLand: opts.isLand, cityId, seed: opts.seed })
  if (unitIds.length < 1) throw new Error('There is no room for its people there.')
  const units = new Map((data.actors_data ?? []).map(a => [a.id as number, a as Rec]))
  const king = units.get(unitIds[0])!
  king.profession = 3
  kingdom.kingID = king.id
  kingdom.capitalID = cityId
  kingdom.last_capital_id = cityId
  const city = (data.cities ?? []).find(c => c.id === cityId) as Rec
  const leader = unitIds.length > 1 ? units.get(unitIds[1])! : king
  if (leader !== king) leader.profession = 4
  city.leaderID = leader.id
  city.last_leader_id = leader.id
  city.founder_id = king.id
  city.founder_name = king.name
  return { kingdomId, cityId, unitIds, kingId: king.id as number }
}

// ── The editor's staged life edits ──────────────────────────────────────────────────────────

/** What the Map Editor page stages and the worker applies on save, in order */
export type LifeEdit =
  | { kind: 'kingdom'; x: number; y: number; species: string; name: string; colorId?: number; radiusZones: number; settlers: number; seed: number }
  | { kind: 'city'; x: number; y: number; kingdomId: number; name: string; radiusZones: number; settlers: number; seed: number }
  | { kind: 'units'; x: number; y: number; species: string; radius: number; count: number; seed: number }
  | { kind: 'lair'; x: number; y: number; species: string; count: number; name: string; seed: number }
  | { kind: 'erase'; x: number; y: number; radius: number }

export interface LifeResult {
  kingdoms: number
  cities: number
  added: number
  removed: number
  /** edits that couldn't be applied, with why */
  skipped: string[]
}

/** Apply the page's staged edits. Bad ones are skipped (with a reason), the rest still go in. */
export function applyLifeEdits(data: SaveData, edits: LifeEdit[], isLand: LandTest): LifeResult {
  const res: LifeResult = { kingdoms: 0, cities: 0, added: 0, removed: 0, skipped: [] }
  edits.forEach((e, i) => {
    const where = `#${i + 1} at ${e.x},${e.y}`
    try {
      switch (e.kind) {
        case 'kingdom': {
          const r = createKingdom(data, { species: e.species, name: e.name, colorId: e.colorId, x: e.x, y: e.y, radiusZones: e.radiusZones, settlers: e.settlers, isLand, seed: e.seed })
          res.kingdoms++
          res.cities++
          res.added += r.unitIds.length
          break
        }
        case 'city': {
          const c = createCity(data, { kingdomId: e.kingdomId, name: e.name, x: e.x, y: e.y, radiusZones: e.radiusZones, isLand, seed: e.seed })
          res.cities++
          const k = (data.kingdoms ?? []).find(k => k.id === e.kingdomId)
          const species = String(k?.original_actor_asset ?? '')
          if (e.settlers > 0 && species) {
            const ids = addUnits(data, { species, x: e.x, y: e.y, radius: 6, count: e.settlers, isLand, cityId: c.cityId, seed: e.seed })
            res.added += ids.length
            const city = (data.cities ?? []).find(cc => cc.id === c.cityId) as Rec
            if (ids.length) {
              const leader = (data.actors_data ?? []).find(a => a.id === ids[0]) as Rec
              leader.profession = 4
              city.leaderID = ids[0]
              city.last_leader_id = ids[0]
              city.founder_id = ids[0]
              city.founder_name = leader.name
            }
          }
          break
        }
        case 'units':
          res.added += addUnits(data, { species: e.species, x: e.x, y: e.y, radius: e.radius, count: e.count, isLand, seed: e.seed }).length
          break
        case 'lair':
          res.added += placeLair(data, { species: e.species, x: e.x, y: e.y, count: e.count, isLand, seed: e.seed, name: e.name }).unitIds.length
          break
        case 'erase':
          res.removed += removeUnitsInArea(data, e.x, e.y, e.radius)
          break
        default:
          res.skipped.push(`${where}: unknown edit`)
      }
    } catch (err) {
      res.skipped.push(`${where}: ${(err as Error).message}`)
    }
  })
  return res
}

const SPECIES = /^[a-z0-9_]{1,48}$/

/** Check edits that came over IPC: right shapes, sane numbers. Throws on anything else. */
export function checkLifeEdits(raw: unknown, width: number, height: number): LifeEdit[] {
  if (raw === undefined || raw === null) return []
  if (!Array.isArray(raw) || raw.length > 2000) throw new Error('Bad life edits')
  const int = (v: unknown, lo: number, hi: number) => {
    if (typeof v !== 'number' || !Number.isInteger(v) || v < lo || v > hi) throw new Error('Bad life edit')
    return v
  }
  const str = (v: unknown, max: number) => {
    if (typeof v !== 'string' || v.length > max) throw new Error('Bad life edit')
    return v
  }
  const sp = (v: unknown) => {
    if (typeof v !== 'string' || !SPECIES.test(v)) throw new Error('Bad species')
    return v
  }
  return raw.map((e: Rec) => {
    if (!e || typeof e !== 'object') throw new Error('Bad life edit')
    const x = int(e.x, 0, width - 1)
    const y = int(e.y, 0, height - 1)
    const seed = e.seed === undefined ? 1 : int(e.seed, 0, 2 ** 31 - 1)
    switch (e.kind) {
      case 'kingdom':
        return { kind: 'kingdom', x, y, seed, species: sp(e.species), name: str(e.name ?? '', 40), colorId: e.colorId === undefined ? undefined : int(e.colorId, 0, 500), radiusZones: int(e.radiusZones, 0, 6), settlers: int(e.settlers, 2, 200) }
      case 'city':
        return { kind: 'city', x, y, seed, kingdomId: int(e.kingdomId, 1, 2 ** 31 - 1), name: str(e.name ?? '', 40), radiusZones: int(e.radiusZones, 0, 6), settlers: int(e.settlers, 0, 200) }
      case 'units':
        return { kind: 'units', x, y, seed, species: sp(e.species), radius: int(e.radius, 0, 40), count: int(e.count, 1, 500) }
      case 'lair':
        return { kind: 'lair', x, y, seed, species: sp(e.species), count: int(e.count, 2, 60), name: str(e.name ?? '', 40) }
      case 'erase':
        return { kind: 'erase', x, y, radius: int(e.radius, 0, 40) }
      default:
        throw new Error('Bad life edit')
    }
  }) as LifeEdit[]
}
