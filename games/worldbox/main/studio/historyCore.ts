// History Replay and the Hall of Legends for one world. Everything is read, nothing written:
//  - frames: kingdom borders at different moments, from the slot itself, its snapshots and the
//    game's autosaves of the same world (each parsed one at a time, off the main thread)
//  - legends: great rulers, heroes, the deadliest wars and the oldest kingdoms from the save,
//    plus fallen kingdoms, the world log and population over time from map_stats.s3db (the
//    game's own history database) when this Node has SQLite (node:sqlite)
// No Electron here: it runs in the slots utility process.

import { copyFileSync, existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync } from 'fs'
import { join } from 'path'
import { tmpdir } from 'os'
import { CHUNK_SIZE, ZONE_SIZE, SLOT_FILES, listSnapshots, readMeta, readWboxFile, slotDir, type SaveData } from '../../shared/wbox'
import { chronicleFor, chronicleLineage, readChronicles, worldIdOf, type Chronicle, type ChronicleLegend } from './slotsCore'

export const MAX_FRAMES = 30
/** Autosaves are plain JSON; a giant one is ~100 MB. Bigger than this is skipped */
const MAX_SOURCE_BYTES = 300 * 1024 * 1024
const AUTOSAVE_ID = /^[A-Za-z0-9_-]{1,64}$/
/** Most bytes of saves read for one history */
const READ_BUDGET = 400 * 1024 * 1024

export interface HistoryKingdom { id: number; name: string; colorId: number }

export interface HistoryFrame {
  /** where it came from: 'This slot', 'Snapshot', 'Autosave' */
  source: string
  year: number
  worldTime: number
  units: number
  cities: number
  kingdoms: HistoryKingdom[]
  /** zonesW x zonesH, y = 0 at the bottom: index into `kingdoms`, -1 for nobody */
  zones: Int16Array
}

export interface Ruler { name: string; kingdom: string; colorId: number; from: number; to: number | null; years: number }
export interface Hero { name: string; species: string; kingdom: string; kills: number; renown: number; level: number; /** year they fell (from EraChronicle's legends), null while alive */ died: number | null }
export interface FallenKingdom { name: string; colorId: number; founded: number; fell: number; years: number; kills: number; deaths: number; births: number; renown: number }
export interface GreatWar { name: string; attacker: string; defender: string; from: number; to: number | null; deaths: number; outcome: string }
export interface OldKingdom { name: string; colorId: number; founded: number; years: number; species: string }
export interface LogEvent { year: number; kind: string; text: string; color?: string }
export interface PopulationSeries { years: number[]; world: (number | null)[]; kingdoms: { id: number; name: string; colorId: number; values: (number | null)[] }[] }

export interface Legends {
  rulers: Ruler[]
  heroes: Hero[]
  fallen: FallenKingdom[]
  wars: GreatWar[]
  oldest: OldKingdom[]
  timeline: LogEvent[]
  population: PopulationSeries | null
  /** the history database was read */
  historyDb: boolean
  /** EraChronicle's Hall of Legends for this world was found and merged in */
  chronicle: boolean
}

export interface WorldHistory {
  worldName: string
  year: number
  widthTiles: number
  heightTiles: number
  zonesW: number
  zonesH: number
  /** the slot's preview.png (one pixel per tile) as a data: URL, '' when missing */
  base: string
  frames: HistoryFrame[]
  legends: Legends
  /** what couldn't be read, in plain words */
  notes: string[]
}

const num = (v: unknown, d = 0) => (typeof v === 'number' && Number.isFinite(v) ? v : d)
const str = (v: unknown) => (typeof v === 'string' ? v : '')

/** Seconds of world time per game year (the save knows both; about 60) */
export function secondsPerYear(data: SaveData): number {
  const t = num(data.mapStats?.world_time)
  const y = num(data.mapStats?.history_current_year)
  return t > 0 && y > 0 ? t / y : 60
}

// ── Frames ──────────────────────────────────────────────────────────────────────────────────

export function frameOf(data: SaveData, source: string): HistoryFrame {
  const wT = num(data.width) * CHUNK_SIZE
  const hT = num(data.height) * CHUNK_SIZE
  const zonesW = Math.ceil(wT / ZONE_SIZE)
  const zonesH = Math.ceil(hT / ZONE_SIZE)
  const zones = new Int16Array(zonesW * zonesH).fill(-1)
  const kingdoms: HistoryKingdom[] = []
  const index = new Map<number, number>()
  for (const k of data.kingdoms ?? []) {
    const id = num(k.id, -1)
    if (id <= 0 || index.has(id) || kingdoms.length >= 0x7fff) continue
    index.set(id, kingdoms.length)
    kingdoms.push({ id, name: str(k.name) || `Kingdom ${id}`, colorId: num(k.color_id, -1) })
  }
  for (const c of data.cities ?? []) {
    const ki = index.get(num(c.kingdomID, -1))
    if (ki === undefined) continue
    for (const z of c.zones ?? []) {
      const zx = num(z.x)
      const zy = num(z.y)
      if (zx >= 0 && zy >= 0 && zx < zonesW && zy < zonesH) zones[zy * zonesW + zx] = ki
    }
  }
  return {
    source,
    year: num(data.mapStats?.history_current_year),
    worldTime: num(data.mapStats?.world_time),
    units: (data.actors_data ?? []).length,
    cities: (data.cities ?? []).length,
    kingdoms,
    zones,
  }
}

interface Candidate { file: string; source: string; worldTime: number; size: number }

function metaOf(dir: string): { name: string; w: number; h: number; t: number; id: string } | null {
  try {
    const m = readMeta(join(dir, SLOT_FILES.meta))
    return { name: str(m.mapStats?.name), w: num(m.width), h: num(m.height), t: num((m.mapStats as Record<string, unknown> | undefined)?.world_time), id: worldIdOf(m.mapStats) }
  } catch {
    return null
  }
}

/**
 * Saves of the same world: same name and size, from its snapshots and the game's autosaves. When the
 * world carries EraChronicle's id, saves with a different id are another world that happens to share
 * the name; `lineage` (the id and the ids it branched from) says which ids count as this world's past.
 */
export function historySources(savesDir: string, autosavesDir: string, snapshotsRoot: string, slot: number, lineage: Set<string> | null = null): { current: Candidate | null; others: Candidate[]; name: string; id: string } {
  const dir = slotDir(savesDir, slot)
  const map = join(dir, SLOT_FILES.map)
  const meta = metaOf(dir)
  if (!existsSync(map) || !meta) return { current: null, others: [], name: '', id: '' }
  const ids = meta.id ? (lineage && lineage.size ? lineage : new Set([meta.id])) : null
  const same = (m: { name: string; w: number; h: number; id: string } | null) =>
    !!m && m.name === meta.name && m.w === meta.w && m.h === meta.h && (!ids || !m.id || ids.has(m.id))
  const current: Candidate = { file: map, source: 'This slot', worldTime: meta.t, size: statSync(map).size }
  const others: Candidate[] = []
  for (const s of listSnapshots(snapshotsRoot, slot)) {
    const f = join(s.dir, SLOT_FILES.map)
    const m = metaOf(s.dir)
    if (existsSync(f) && same(m)) others.push({ file: f, source: `Snapshot (${s.reason || 'saved'})`, worldTime: m!.t, size: statSync(f).size })
  }
  if (autosavesDir && existsSync(autosavesDir)) {
    for (const e of readdirSync(autosavesDir, { withFileTypes: true })) {
      if (!e.isDirectory() || !AUTOSAVE_ID.test(e.name)) continue
      const d = join(autosavesDir, e.name)
      const f = ['map.wbax', 'map.wbox'].map(n => join(d, n)).find(p => existsSync(p))
      const m = metaOf(d)
      if (f && same(m)) others.push({ file: f, source: 'Autosave', worldTime: m!.t, size: statSync(f).size })
    }
  }
  return { current, others, name: meta.name, id: meta.id }
}

/** At most `max` sources spread over the world's history, oldest first; the current one always last */
export function pickSources(current: Candidate, others: Candidate[], max = MAX_FRAMES): Candidate[] {
  const seen = new Set<number>([Math.round(current.worldTime)])
  const pool = others
    .filter(c => c.size <= MAX_SOURCE_BYTES && c.worldTime > 0 && c.worldTime <= current.worldTime)
    .sort((a, b) => a.worldTime - b.worldTime)
    .filter(c => { const k = Math.round(c.worldTime); if (seen.has(k)) return false; seen.add(k); return true })
  const room = Math.max(0, max - 1)
  let picked = pool
  if (pool.length > room) {
    picked = []
    for (let i = 0; i < room; i++) picked.push(pool[Math.round((i * (pool.length - 1)) / Math.max(1, room - 1))])
    picked = [...new Set(picked)]
  }
  return [...picked, current]
}

// ── Legends from the save ───────────────────────────────────────────────────────────────────

const WAR_OUTCOME: Record<number, string> = { 1: 'attackers won', 2: 'defenders won', 3: 'ended in peace', 4: 'the sides merged' }

export function legendsFromSave(data: SaveData, deadNames: Map<number, string> = new Map()): Omit<Legends, 'fallen' | 'timeline' | 'population' | 'historyDb' | 'chronicle'> {
  const spy = secondsPerYear(data)
  const year = (t: number) => Math.round(t / spy)
  const now = num(data.mapStats?.world_time)
  const kName = new Map<number, string>()
  const kColor = new Map<number, number>()
  for (const k of data.kingdoms ?? []) { kName.set(num(k.id), str(k.name)); kColor.set(num(k.id), num(k.color_id, -1)) }
  const kingdomName = (id: number) => kName.get(id) ?? deadNames.get(id) ?? 'a fallen kingdom'

  const rulers: Ruler[] = []
  for (const k of data.kingdoms ?? []) {
    for (const r of (k.past_rulers ?? []) as Record<string, unknown>[]) {
      const from = num(r.timestamp_ago, NaN)
      if (!Number.isFinite(from)) continue
      const end = typeof r.timestamp_end === 'number' ? r.timestamp_end : null
      const to = end ?? now
      rulers.push({ name: str(r.name) || 'Unknown', kingdom: str(k.name), colorId: num(r.color_id, num(k.color_id, -1)), from: year(from), to: end === null ? null : year(end), years: Math.max(0, Math.round((to - from) / spy)) })
    }
  }
  rulers.sort((a, b) => b.years - a.years)

  const heroes: Hero[] = (data.actors_data ?? [])
    .filter(a => num(a.kills) > 0 || num(a.renown) > 0)
    .map(a => ({ name: str(a.name) || 'Nameless', species: str(a.asset_id), kingdom: num(a.civ_kingdom_id, -1) > 0 ? kingdomName(num(a.civ_kingdom_id)) : '', kills: num(a.kills), renown: num(a.renown), level: num(a.level, 1), died: null }))
    .sort((a, b) => b.renown - a.renown || b.kills - a.kills)
    .slice(0, 12)

  const wars: GreatWar[] = (data.wars ?? [])
    .map(w => {
      const r = w as Record<string, unknown>
      const deaths = num(r.total_deaths) || num(r.dead_attackers) + num(r.dead_defenders)
      const died = typeof r.died_time === 'number' ? r.died_time : null
      return {
        name: str(r.name) || 'A war',
        attacker: kingdomName(num(r.main_attacker, -1)),
        defender: kingdomName(num(r.main_defender, -1)),
        from: year(num(r.created_time)),
        to: died === null ? null : year(died),
        deaths,
        outcome: died === null && !r.winner ? 'still going' : WAR_OUTCOME[num(r.winner)] ?? 'over',
      }
    })
    .sort((a, b) => b.deaths - a.deaths)
    .slice(0, 12)

  const oldest: OldKingdom[] = (data.kingdoms ?? [])
    .map(k => ({ name: str(k.name), colorId: num(k.color_id, -1), founded: year(num(k.created_time)), years: Math.max(0, Math.round((now - num(k.created_time)) / spy)), species: str(k.original_actor_asset) }))
    .sort((a, b) => b.years - a.years)
    .slice(0, 10)

  return { rulers: rulers.slice(0, 15), heroes, wars, oldest }
}

// ── The game's history database ─────────────────────────────────────────────────────────────

type Db = { prepare(sql: string): { all(...p: unknown[]): unknown[]; get(...p: unknown[]): unknown }; close(): void }

/** node:sqlite when this Node has it (Node 22.5+); null otherwise */
export function openReadOnlyDb(path: string): Db | null {
  try {
    const mod = (process as unknown as { getBuiltinModule?: (id: string) => unknown }).getBuiltinModule?.('node:sqlite') as { DatabaseSync: new (p: string, o: object) => Db } | undefined
    if (!mod?.DatabaseSync) return null
    return new mod.DatabaseSync(path, { readOnly: true })
  } catch {
    return null
  }
}

const pretty = (id: string) => id.replace(/^disaster_/, '').replace(/_/g, ' ').replace(/^\w/, c => c.toUpperCase())

/** One world log line in plain words */
export function logText(kind: string, s1: string, s2: string, s3: string): string {
  switch (kind) {
    case 'kingdom_new': return `${s1} was founded`
    case 'city_new': return `The city of ${s1} was founded`
    case 'city_destroyed': return `${s1} was destroyed`
    case 'diplomacy_war_started': return `${s1} declared war on ${s2}`
    case 'diplomacy_war_ended': return `${s1} ended`
    case 'king_new': return `${s2} became ruler of ${s1}`
    case 'king_dead': return `${s2}, ruler of ${s1}, died`
    case 'king_killed': return `${s2}, ruler of ${s1}, was killed${s3 ? ` by ${s3}` : ''}`
    case 'king_left': return `${s2} gave up the throne of ${s1}`
    case 'king_fled_capital':
    case 'king_fled_city': return `${s2} of ${s1} fled${s3 ? ` ${s3}` : ''}`
    case 'kingdom_destroyed': return `${s1} fell`
    case 'kingdom_fractured': return `${s1} broke apart`
    case 'kingdom_shattered': return `${s1} was shattered`
    case 'kingdom_royal_clan_new': return `The ${s2} clan took the throne of ${s1}`
    case 'kingdom_royal_clan_changed': return `The throne of ${s1} passed to the ${s3 || s2} clan`
    case 'kingdom_royal_clan_dead': return `The royal ${s2} clan of ${s1} died out`
    case 'alliance_new': return `The ${s1} alliance was formed`
    case 'alliance_dissolved': return `The ${s1} alliance broke up`
    case 'disaster_evil_mage': return `${s1 || 'An evil mage'} the evil mage appeared`
    case 'disaster_underground_necromancer': return `${s1 || 'A necromancer'} the necromancer rose${s2 ? ` beneath ${s2}` : ''}`
    default:
      if (kind.startsWith('disaster_')) return `Disaster: ${pretty(kind).toLowerCase()}${s2 ? ` near ${s2}` : s1 ? ` (${s1})` : ''}`
      return [pretty(kind), s1, s2, s3].filter(Boolean).join(' · ')
  }
}

const IMPORTANT = /^(kingdom_|king_new|king_killed|king_dead|diplomacy_war|alliance_|city_destroyed|disaster_)/

export function legendsFromDb(db: Db, spy: number): Pick<Legends, 'fallen' | 'timeline' | 'population'> & { deadNames: Map<number, string> } {
  const year = (t: number) => Math.round(t / spy)
  const deadNames = new Map<number, string>()
  let fallen: FallenKingdom[] = []
  try {
    const rows = db.prepare('SELECT id, name, color_id, created_time, died_time, total_kills, total_deaths, total_births, renown FROM KingdomData WHERE died_time IS NOT NULL').all() as Record<string, unknown>[]
    for (const r of rows) deadNames.set(num(r.id), str(r.name))
    fallen = rows.map(r => ({ name: str(r.name) || 'A forgotten kingdom', colorId: num(r.color_id, -1), founded: year(num(r.created_time)), fell: year(num(r.died_time)), years: Math.max(0, year(num(r.died_time) - num(r.created_time))), kills: num(r.total_kills), deaths: num(r.total_deaths), births: num(r.total_births), renown: num(r.renown) }))
      .sort((a, b) => b.renown - a.renown || b.years - a.years)
      .slice(0, 20)
  } catch { /* no such table in this version */ }

  let timeline: LogEvent[] = []
  try {
    const rows = db.prepare('SELECT asset_id, timestamp, special1, special2, special3, color_special_1 FROM WorldLogMessage ORDER BY timestamp').all() as Record<string, unknown>[]
    timeline = rows
      .filter(r => IMPORTANT.test(str(r.asset_id)))
      .map(r => ({ year: year(num(r.timestamp)), kind: str(r.asset_id), text: logText(str(r.asset_id), str(r.special1), str(r.special2), str(r.special3)), color: /^#[0-9a-f]{6}$/i.test(str(r.color_special_1)) ? str(r.color_special_1) : undefined }))
    // the newest 400 if there are more
    if (timeline.length > 400) timeline = timeline.slice(-400)
  } catch { /* no log */ }

  // population over time: every resolution the game keeps, finest first, merged
  let population: PopulationSeries | null = null
  try {
    const byKey = new Map<string, number>()
    const years = new Set<number>()
    const ids = new Set<number>()
    for (const n of [1, 5, 10, 50, 100, 500, 1000, 5000, 10000]) {
      let rows: Record<string, unknown>[] = []
      try { rows = db.prepare(`SELECT id, timestamp, population FROM KingdomYearly${n}`).all() as Record<string, unknown>[] } catch { continue }
      for (const r of rows) {
        const key = `${num(r.timestamp)}|${num(r.id)}`
        if (byKey.has(key)) continue
        byKey.set(key, num(r.population))
        years.add(num(r.timestamp))
        ids.add(num(r.id))
      }
    }
    const world = new Map<number, number>()
    for (const n of [1, 5, 10, 50, 100, 500, 1000, 5000, 10000]) {
      try {
        for (const r of db.prepare(`SELECT timestamp, population_civ, population_beasts FROM WorldYearly${n}`).all() as Record<string, unknown>[]) {
          const t = num(r.timestamp)
          if (!world.has(t)) { world.set(t, num(r.population_civ) + num(r.population_beasts)); years.add(t) }
        }
      } catch { /* missing table */ }
    }
    const ys = [...years].sort((a, b) => a - b)
    if (ys.length >= 2) {
      const kingdoms = [...ids].map(id => ({ id, values: ys.map(y => byKey.get(`${y}|${id}`) ?? null) }))
        .map(k => ({ ...k, peak: Math.max(0, ...k.values.map(v => v ?? 0)) }))
        .sort((a, b) => b.peak - a.peak)
        .slice(0, 10)
        .map(k => ({ id: k.id, name: '', colorId: -1, values: k.values }))
      population = { years: ys, world: ys.map(y => world.get(y) ?? null), kingdoms }
    }
  } catch { /* no yearly tables */ }
  return { fallen, timeline, population, deadNames }
}

// ── All of it ───────────────────────────────────────────────────────────────────────────────

export function worldHistory(savesDir: string, autosavesDir: string, snapshotsRoot: string, slot: number, maxFrames = MAX_FRAMES, chronicleDirs: string[] = []): WorldHistory {
  const notes: string[] = []
  const meta = metaOf(slotDir(savesDir, slot))
  let chronicles: Chronicle[] = []
  try { chronicles = chronicleDirs.length ? readChronicles(chronicleDirs) : [] } catch { /* no chronicles */ }
  const lineage = meta?.id ? chronicleLineage(chronicles, meta.id) : null
  const src = historySources(savesDir, autosavesDir, snapshotsRoot, slot, lineage)
  if (!src.current) throw new Error(`Slot ${slot} is empty.`)
  const picked = pickSources(src.current, src.others, maxFrames)
  const frames: HistoryFrame[] = []
  let latest: SaveData | null = null
  // a giant world's autosaves are ~100 MB of JSON each: stop reading old ones past a budget
  let bytes = 0
  let skipped = 0
  for (const c of picked) {
    if (c !== src.current && bytes + c.size > READ_BUDGET) { skipped++; continue }
    bytes += c.size
    try {
      const data = readWboxFile(c.file)
      frames.push(frameOf(data, c.source))
      if (c === src.current) latest = data
    } catch {
      notes.push(`One ${c.source.toLowerCase()} couldn't be read and was skipped.`)
    }
  }
  if (!latest) throw new Error(`Slot ${slot} couldn't be read.`)
  if (skipped) notes.push(`${skipped} older autosave${skipped === 1 ? ' was' : 's were'} left out to keep this quick.`)
  frames.sort((a, b) => a.worldTime - b.worldTime)
  if (frames.length < 2) notes.push('Only one moment of this world is on disk. Borders over time appear as the game autosaves it and as you save it from Studio (each save keeps a snapshot).')

  const spy = secondsPerYear(latest)
  let db: Db | null = null
  let tmp: string | null = null
  let fromDb: ReturnType<typeof legendsFromDb> | null = null
  const statsFile = join(slotDir(savesDir, slot), SLOT_FILES.stats)
  if (existsSync(statsFile)) {
    try {
      // a copy, so the game is never blocked by (or blocks) our read
      tmp = mkdtempSync(join(tmpdir(), 'wbhist-'))
      const copy = join(tmp, 'map_stats.s3db')
      copyFileSync(statsFile, copy)
      db = openReadOnlyDb(copy)
      if (db) fromDb = legendsFromDb(db, spy)
      else notes.push("This version of the app can't read the game's history database, so fallen kingdoms, the world log and population graphs are missing.")
    } catch {
      notes.push("The game's history database couldn't be read.")
    } finally {
      try { db?.close() } catch { /* closed */ }
      if (tmp) try { rmSync(tmp, { recursive: true, force: true }) } catch { /* temp */ }
    }
  } else notes.push('This slot has no history database (map_stats.s3db), so there are no fallen kingdoms, world log or population graphs yet. The game starts one the next time it saves this world.')

  const fromSave = legendsFromSave(latest, fromDb?.deadNames)
  const chronicle = meta ? chronicleFor(chronicles, meta.name, meta.id) : null
  const merged = mergeChronicleLegends(
    { ...fromSave, fallen: fromDb?.fallen ?? [], timeline: fromDb?.timeline ?? [] },
    chronicle?.legends ?? [],
    num(latest.mapStats?.history_current_year),
  )
  // names and colors for the population lines
  const kInfo = new Map<number, { name: string; colorId: number }>()
  for (const k of latest.kingdoms ?? []) kInfo.set(num(k.id), { name: str(k.name), colorId: num(k.color_id, -1) })
  const population = fromDb?.population ?? null
  if (population) {
    const fallenColor = new Map<string, number>((fromDb?.fallen ?? []).map(f => [f.name, f.colorId]))
    for (const k of population.kingdoms) {
      const live = kInfo.get(k.id)
      const dead = fromDb?.deadNames.get(k.id)
      k.name = live?.name ?? dead ?? `Kingdom ${k.id}`
      k.colorId = live?.colorId ?? (dead ? fallenColor.get(dead) ?? -1 : -1)
    }
  }

  const wT = num(latest.width) * CHUNK_SIZE
  const hT = num(latest.height) * CHUNK_SIZE
  const preview = join(slotDir(savesDir, slot), SLOT_FILES.preview)
  let base = ''
  try { if (existsSync(preview) && statSync(preview).size < 8 * 1024 * 1024) base = `data:image/png;base64,${readFileSync(preview).toString('base64')}` } catch { /* no preview */ }

  return {
    worldName: src.name,
    year: num(latest.mapStats?.history_current_year),
    widthTiles: wT,
    heightTiles: hT,
    zonesW: Math.ceil(wT / ZONE_SIZE),
    zonesH: Math.ceil(hT / ZONE_SIZE),
    base,
    frames,
    legends: { ...merged, population, historyDb: !!fromDb, chronicle: !!chronicle && chronicle.legends.length > 0 },
    notes,
  }
}

// ── EraChronicle's Hall of Legends ──────────────────────────────────────────────────────────

const LEGEND_COLOR: Record<string, string> = {
  hero_rose: '#f9e2af',
  hero_died: '#eba0ac',
  kingdom_founded: '#a6e3a1',
  kingdom_fell: '#9399b2',
  great_war: '#fab387',
  dragon_bond: '#cba6f7',
  dragon_fell: '#cba6f7',
  // LivingWorld
  climate_era: '#89dceb',
  climate_era_end: '#74c7ec',
  island_raised: '#94e2d5',
  land_reclaimed: '#a6e3a1',
  // ModernAge
  modern_age: '#89b4fa',
}

type Mergeable = Pick<Legends, 'rulers' | 'heroes' | 'wars' | 'oldest' | 'fallen' | 'timeline'>

/**
 * Fold the chronicle's legends into what the save and the history database already gave: heroes who
 * fell (the save only holds the living), fallen kingdoms and great wars the save no longer lists, and
 * every legend as a line in the chronicle of events. Lines after the world's current year are left out
 * (they belong to a later save of the same world).
 */
export function mergeChronicleLegends(base: Mergeable, legends: ChronicleLegend[], currentYear: number): Mergeable {
  const upTo = legends.filter(l => l.year <= currentYear)
  if (!upTo.length) return base

  const living = new Set(base.heroes.map(h => `${h.name}|${h.species}`))
  const fallenHeroes: Hero[] = []
  const seenFallen = new Set<string>()
  for (const l of upTo) {
    if (l.kind !== 'hero_died') continue
    const key = `${l.name}|${l.species}`
    if (living.has(key) || seenFallen.has(key)) continue
    seenFallen.add(key)
    fallenHeroes.push({ name: l.name || 'Nameless', species: l.species, kingdom: l.kingdom, kills: l.kills, renown: l.renown, level: l.level || 1, died: l.year })
  }
  const heroes = [...base.heroes, ...fallenHeroes].sort((a, b) => b.renown - a.renown || b.kills - a.kills).slice(0, 16)

  const fallenNames = new Set(base.fallen.map(f => f.name))
  const fallen = [...base.fallen]
  for (const l of upTo) {
    if (l.kind !== 'kingdom_fell' || !l.name || fallenNames.has(l.name)) continue
    fallenNames.add(l.name)
    fallen.push({ name: l.name, colorId: -1, founded: Math.max(0, l.year - l.age), fell: l.year, years: l.age, kills: 0, deaths: 0, births: 0, renown: 0 })
  }
  fallen.sort((a, b) => b.years - a.years)

  const warNames = new Set(base.wars.map(w => w.name))
  const wars = [...base.wars]
  for (const l of upTo) {
    if (l.kind !== 'great_war' || !l.name || warNames.has(l.name)) continue
    warNames.add(l.name)
    const [attacker, defender] = (/\((.*) against (.*)\)/.exec(l.text) ?? []).slice(1)
    wars.push({ name: l.name, attacker: attacker || l.kingdom || '?', defender: defender || '?', from: Math.max(0, l.year - l.age), to: l.year, deaths: l.deaths, outcome: 'over' })
  }
  wars.sort((a, b) => b.deaths - a.deaths)

  const timeline: LogEvent[] = [
    ...base.timeline,
    ...upTo.filter(l => l.text).map(l => ({ year: l.year, kind: `legend_${l.kind}`, text: l.text, color: LEGEND_COLOR[l.kind] ?? '#cba6f7' })),
  ].sort((a, b) => a.year - b.year)

  return { ...base, heroes, fallen: fallen.slice(0, 30), wars: wars.slice(0, 12), timeline: timeline.slice(-3000) }
}
