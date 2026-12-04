// Save Slots page logic with no Electron in it: slot cards, autosaves, snapshot ids, retention,
// staged world edits, the editor's view of a world, and EraChronicle files. slots.ts (IPC) and
// slotsWorker.ts (heavy parsing off the main thread) use it; the tests cover it.

import { existsSync, readdirSync, readFileSync, rmSync, statSync } from 'fs'
import { join, relative, resolve, sep } from 'path'
import { deflateSync } from 'zlib'
import {
  SLOT_FILES,
  MAX_SLOTS,
  WORLD_AGES,
  WORLD_LAWS,
  endAllWars,
  endWar,
  getWorldLaws,
  isWarActive,
  listSaveSlots,
  listSnapshots,
  parseWbox,
  readMeta,
  removeKingdom,
  removeUnits,
  renameCity,
  renameKingdom,
  renameWorld,
  setKingdomColor,
  setKingdomMotto,
  setWorldAge,
  setWorldLaw,
  slotDir,
  slotFolderName,
  snapshotSlot,
  startWar,
  summarizeSave,
  writeFileAtomic,
  type MapMeta,
  type SaveData,
  type SlotInfo,
  type SnapshotInfo,
} from '../../shared/wbox'

// ── Settings for this page (userData/slots.json) ─────────────────────────────────────────────

export interface SlotsSettings {
  /** Snapshots kept per slot; older ones are deleted after a new one is taken */
  snapshotKeep: number
  /** WorldBox's data folder (the one holding saves/ and autosaves/), when not the usual place */
  worldboxDataDir?: string
}

export const DEFAULT_SLOTS_SETTINGS: SlotsSettings = { snapshotKeep: 20 }
export const SNAPSHOT_KEEP_RANGE = { min: 3, max: 200 } as const

export function cleanSlotsSettings(patch: unknown): Partial<SlotsSettings> {
  if (!patch || typeof patch !== 'object') return {}
  const p = patch as Record<string, unknown>
  const out: Partial<SlotsSettings> = {}
  if (typeof p.snapshotKeep === 'number' && Number.isFinite(p.snapshotKeep)) {
    out.snapshotKeep = Math.min(SNAPSHOT_KEEP_RANGE.max, Math.max(SNAPSHOT_KEEP_RANGE.min, Math.round(p.snapshotKeep)))
  }
  if ('worldboxDataDir' in p && (typeof p.worldboxDataDir === 'string' || p.worldboxDataDir == null)) {
    out.worldboxDataDir = (p.worldboxDataDir as string) || undefined
  }
  return out
}

// ── Slot cards ───────────────────────────────────────────────────────────────────────────────

export interface SlotCard extends SlotInfo {
  year?: number
  age?: string
  kingdoms?: number
  cities?: number
  /** Every unit in the world, animals and monsters included (map.meta "units") */
  units?: number
  modsActive?: string[]
  /** Mod profile this world is bound to */
  profile?: string
  /** map.wbox changed after WorldBox was seen starting (so it's probably the world open in the game) */
  savedWhileRunning?: boolean
}

export const slotWorldKey = (slot: number) => `slot:${slotFolderName(slot)}`

function metaExtras(meta: MapMeta | null): Pick<SlotCard, 'year' | 'age' | 'kingdoms' | 'cities' | 'units' | 'modsActive'> {
  if (!meta) return {}
  const s = (meta.mapStats ?? {}) as Record<string, unknown>
  const out: Pick<SlotCard, 'year' | 'age' | 'kingdoms' | 'cities' | 'units' | 'modsActive'> = {}
  if (typeof meta.units === 'number') out.units = meta.units
  if (typeof s.history_current_year === 'number') out.year = s.history_current_year
  if (typeof s.world_age_id === 'string') out.age = s.world_age_id
  out.kingdoms = Number(meta.kingdoms ?? 0) || 0
  out.cities = Number(meta.cities ?? 0) || 0
  if (Array.isArray(meta.modsActive)) out.modsActive = meta.modsActive.filter((m): m is string => typeof m === 'string')
  return out
}

/** Every slot 1..30 with what map.meta says about it. Never opens map.wbox. */
export function slotCards(savesDir: string, bindings: Record<string, string>, runningSinceMs: number | null, maxSlots = MAX_SLOTS): SlotCard[] {
  const listing = listSaveSlots(savesDir, maxSlots)
  return listing.slots.map(info => {
    const card: SlotCard = { ...info }
    if (info.occupied && !info.metaProblem) {
      try {
        Object.assign(card, metaExtras(readMeta(join(slotDir(savesDir, info.slot), SLOT_FILES.meta))))
      } catch {
        // listSaveSlots already noted it
      }
    }
    const profile = bindings[slotWorldKey(info.slot)]
    if (profile) card.profile = profile
    if (runningSinceMs !== null && info.modifiedMs !== undefined && info.modifiedMs >= runningSinceMs) card.savedWhileRunning = true
    return card
  })
}

/**
 * The slot that's most likely open in WorldBox right now: the one saved most recently since the
 * game was seen starting. Null when that can't be told (game not running, or nothing saved yet).
 * The game doesn't say which world it has loaded, so this is a best guess for refusing restores.
 */
export function likelyOpenSlot(cards: SlotCard[]): number | null {
  let best: SlotCard | null = null
  for (const c of cards) if (c.savedWhileRunning && (!best || (c.modifiedMs ?? 0) > (best.modifiedMs ?? 0))) best = c
  return best ? best.slot : null
}

// ── Autosaves (<data>/autosaves/<unix time>/map.wbax, plain JSON) ─────────────────────────────

export interface AutosaveInfo {
  id: string
  name: string
  /** Unix seconds */
  timestamp: number
  size: string
  population?: number
  year?: number
  age?: string
  units?: number
  bytes: number
  hasPreview: boolean
}

const AUTOSAVE_ID = /^[A-Za-z0-9_-]{1,64}$/
export const AUTOSAVE_FILE = 'map.wbax'

export function autosaveDir(autosavesDir: string, id: string): string {
  if (!AUTOSAVE_ID.test(id)) throw new Error('Not an autosave')
  return join(autosavesDir, id)
}

/** Autosaves, newest first */
export function listAutosaves(autosavesDir: string): AutosaveInfo[] {
  if (!autosavesDir || !existsSync(autosavesDir)) return []
  const out: AutosaveInfo[] = []
  for (const e of readdirSync(autosavesDir, { withFileTypes: true })) {
    if (!e.isDirectory() || !AUTOSAVE_ID.test(e.name)) continue
    const dir = join(autosavesDir, e.name)
    const file = join(dir, AUTOSAVE_FILE)
    if (!existsSync(file)) continue
    const st = statSync(file)
    const info: AutosaveInfo = {
      id: e.name,
      name: e.name,
      timestamp: /^\d+$/.test(e.name) ? Number(e.name) : st.mtimeMs / 1000,
      size: '',
      bytes: st.size,
      hasPreview: existsSync(join(dir, SLOT_FILES.preview)),
    }
    try {
      const m = readMeta(join(dir, SLOT_FILES.meta))
      info.name = String(m.mapStats?.name ?? e.name)
      info.size = `${m.width ?? '?'}x${m.height ?? '?'}`
      info.population = Number(m.population ?? 0) || 0
      if (typeof m.timestamp === 'number') info.timestamp = m.timestamp
      const x = metaExtras(m)
      info.year = x.year
      info.age = x.age
      info.units = x.units
    } catch {
      // no readable map.meta; the folder name still dates it
    }
    out.push(info)
  }
  return out.sort((a, b) => b.timestamp - a.timestamp)
}

/**
 * Put an autosave into a slot. The game writes autosaves as plain JSON (map.wbax); slots hold
 * zlib-compressed map.wbox, so the JSON is checked and compressed. Its own map.meta, previews and
 * history database come along (same world, so the history still fits). The slot is snapshotted
 * first.
 */
export function restoreAutosave(autosavesDir: string, id: string, savesDir: string, slot: number, snapshotsRoot: string): SnapshotInfo | null {
  const src = autosaveDir(autosavesDir, id)
  const raw = readFileSync(join(src, AUTOSAVE_FILE))
  const data = parseWbox(raw)
  if (!data || typeof data.width !== 'number' || typeof data.height !== 'number') throw new Error("The autosave doesn't look like a WorldBox world")
  const wbox = deflateSync(Buffer.from(JSON.stringify(data), 'utf8'), { level: 6 })
  const snapshot = snapshotSlot(savesDir, slot, snapshotsRoot, `before restoring autosave ${id}`)
  const dst = slotDir(savesDir, slot)
  const bring = [SLOT_FILES.meta, SLOT_FILES.preview, SLOT_FILES.previewSmall, SLOT_FILES.stats].filter(n => existsSync(join(src, n)))
  const keep = new Set<string>([SLOT_FILES.map, ...bring])
  if (existsSync(dst)) for (const e of readdirSync(dst, { withFileTypes: true })) if (e.isFile() && !keep.has(e.name)) rmSync(join(dst, e.name))
  writeFileAtomic(join(dst, SLOT_FILES.map), wbox)
  for (const n of bring) writeFileAtomic(join(dst, n), readFileSync(join(src, n)))
  return snapshot
}

// ── Snapshots: ids, retention, disk use ──────────────────────────────────────────────────────

/** "save3/2026-11-29T20-11-02-123Z": what the window gets instead of a path */
export function snapshotId(snapshotsRoot: string, snap: SnapshotInfo): string {
  return relative(snapshotsRoot, snap.dir).split(sep).join('/')
}

const SNAPSHOT_ID = /^save\d{1,2}\/[A-Za-z0-9-]{1,80}$/

/** The snapshot folder for an id from the window, or null if it isn't one of ours */
export function resolveSnapshotId(snapshotsRoot: string, id: unknown): string | null {
  if (typeof id !== 'string' || !SNAPSHOT_ID.test(id)) return null
  const dir = resolve(snapshotsRoot, ...id.split('/'))
  const rel = relative(resolve(snapshotsRoot), dir)
  if (!rel || rel.startsWith('..') || rel.includes(':')) return null
  return existsSync(join(dir, 'manifest.json')) ? dir : null
}

export function findSnapshot(snapshotsRoot: string, id: unknown): SnapshotInfo | null {
  const dir = resolveSnapshotId(snapshotsRoot, id)
  if (!dir) return null
  const slot = Number(String(id).slice(4, String(id).indexOf('/')))
  return listSnapshots(snapshotsRoot, slot).find(s => resolve(s.dir) === resolve(dir)) ?? null
}

export interface SnapshotEntry {
  id: string
  slot: number
  created: string
  name: string
  reason: string
  bytes: number
  files: number
}

export function snapshotEntries(snapshotsRoot: string, slot?: number): SnapshotEntry[] {
  return listSnapshots(snapshotsRoot, slot).map(s => ({
    id: snapshotId(snapshotsRoot, s),
    slot: s.slot,
    created: s.created,
    name: s.name,
    reason: s.reason,
    bytes: s.files.reduce((n, f) => n + f.bytes, 0),
    files: s.files.length,
  }))
}

/** Delete a slot's oldest snapshots beyond `keep`. Returns how many went. */
export function pruneSnapshots(snapshotsRoot: string, slot: number, keep: number): number {
  const snaps = listSnapshots(snapshotsRoot, slot) // newest first
  let removed = 0
  for (const s of snaps.slice(Math.max(0, keep))) {
    rmSync(s.dir, { recursive: true, force: true })
    removed++
  }
  return removed
}

export function deleteSnapshot(snapshotsRoot: string, id: unknown): boolean {
  const dir = resolveSnapshotId(snapshotsRoot, id)
  if (!dir) return false
  rmSync(dir, { recursive: true, force: true })
  return true
}

export interface SnapshotUsage {
  bytes: number
  count: number
  perSlot: Record<number, { bytes: number; count: number }>
}

export function snapshotUsage(snapshotsRoot: string): SnapshotUsage {
  const usage: SnapshotUsage = { bytes: 0, count: 0, perSlot: {} }
  for (const e of snapshotEntries(snapshotsRoot)) {
    usage.bytes += e.bytes
    usage.count++
    const p = (usage.perSlot[e.slot] ??= { bytes: 0, count: 0 })
    p.bytes += e.bytes
    p.count++
  }
  return usage
}

// ── Staged world edits ───────────────────────────────────────────────────────────────────────

export type WorldEdit =
  | { op: 'renameWorld'; name: string }
  | { op: 'setAge'; age: string }
  | { op: 'setLaw'; law: string; enabled: boolean }
  | { op: 'renameKingdom'; id: number; name: string }
  | { op: 'setMotto'; id: number; motto: string }
  | { op: 'setColor'; id: number; colorId: number }
  | { op: 'removeKingdom'; id: number; units: 'release' | 'delete' }
  | { op: 'renameCity'; id: number; name: string }
  | { op: 'endWar'; id: number }
  | { op: 'endAllWars' }
  | { op: 'startWar'; attacker: number; defender: number; name?: string }
  /** Remove wild units of one species, keeping the `keep` oldest (0 = remove them all) */
  | { op: 'thinCreatures'; species: string; keep: number }

const MAX_EDITS = 2000
const MAX_TEXT = 200

const isId = (v: unknown): v is number => typeof v === 'number' && Number.isInteger(v) && v > 0
const text = (v: unknown): string | null => (typeof v === 'string' && v.trim().length > 0 && v.length <= MAX_TEXT ? v : null)

/** The edits from the window, checked one by one. Throws on anything malformed. */
export function cleanEdits(raw: unknown): WorldEdit[] {
  if (!Array.isArray(raw)) throw new Error('No changes to save')
  if (raw.length > MAX_EDITS) throw new Error('Too many changes at once')
  return raw.map((e, i): WorldEdit => {
    const r = (e ?? {}) as Record<string, unknown>
    const bad = () => new Error(`Change ${i + 1} isn't valid`)
    switch (r.op) {
      case 'renameWorld': { const name = text(r.name); if (!name) throw bad(); return { op: 'renameWorld', name } }
      case 'setAge': if (typeof r.age !== 'string' || !/^age_[a-z_]+$/.test(r.age)) throw bad(); return { op: 'setAge', age: r.age }
      case 'setLaw': if (typeof r.law !== 'string' || !/^world_law_[a-z0-9_]+$/.test(r.law) || typeof r.enabled !== 'boolean') throw bad(); return { op: 'setLaw', law: r.law, enabled: r.enabled }
      case 'renameKingdom': { const name = text(r.name); if (!isId(r.id) || !name) throw bad(); return { op: 'renameKingdom', id: r.id, name } }
      case 'setMotto': if (!isId(r.id) || typeof r.motto !== 'string' || r.motto.length > MAX_TEXT) throw bad(); return { op: 'setMotto', id: r.id, motto: r.motto }
      case 'setColor': if (!isId(r.id) || typeof r.colorId !== 'number' || !Number.isInteger(r.colorId) || r.colorId < 0 || r.colorId > 999) throw bad(); return { op: 'setColor', id: r.id, colorId: r.colorId }
      case 'removeKingdom': if (!isId(r.id) || (r.units !== 'release' && r.units !== 'delete')) throw bad(); return { op: 'removeKingdom', id: r.id, units: r.units }
      case 'renameCity': { const name = text(r.name); if (!isId(r.id) || !name) throw bad(); return { op: 'renameCity', id: r.id, name } }
      case 'endWar': if (!isId(r.id)) throw bad(); return { op: 'endWar', id: r.id }
      case 'endAllWars': return { op: 'endAllWars' }
      case 'thinCreatures':
        if (typeof r.species !== 'string' || !SPECIES_ID.test(r.species) || typeof r.keep !== 'number' || !Number.isInteger(r.keep) || r.keep < 0 || r.keep > 1_000_000) throw bad()
        return { op: 'thinCreatures', species: r.species, keep: r.keep }
      case 'startWar': {
        if (!isId(r.attacker) || !isId(r.defender) || r.attacker === r.defender) throw bad()
        const name = r.name === undefined || r.name === '' ? undefined : text(r.name)
        if (name === null) throw bad()
        return { op: 'startWar', attacker: r.attacker, defender: r.defender, ...(name ? { name } : {}) }
      }
      default: throw bad()
    }
  })
}

/** Apply edits in order. A kingdom removed earlier makes later edits to it no-ops instead of errors. */
export function applyEdits(data: SaveData, edits: WorldEdit[]): string[] {
  const done: string[] = []
  const hasKingdom = (id: number) => (data.kingdoms ?? []).some(k => k.id === id)
  const hasCity = (id: number) => (data.cities ?? []).some(c => c.id === id)
  for (const e of edits) {
    switch (e.op) {
      case 'renameWorld': renameWorld(data, e.name); done.push(`Renamed the world to ${e.name.trim()}`); break
      case 'setAge': setWorldAge(data, e.age); done.push(`Set the age to ${e.age}`); break
      case 'setLaw': setWorldLaw(data, e.law, e.enabled); done.push(`${e.enabled ? 'Turned on' : 'Turned off'} ${e.law}`); break
      case 'renameKingdom': if (hasKingdom(e.id)) { renameKingdom(data, e.id, e.name); done.push(`Renamed a kingdom to ${e.name.trim()}`) } break
      case 'setMotto': if (hasKingdom(e.id)) { setKingdomMotto(data, e.id, e.motto); done.push('Changed a motto') } break
      case 'setColor': if (hasKingdom(e.id)) { setKingdomColor(data, e.id, e.colorId); done.push('Changed a kingdom color') } break
      case 'removeKingdom': if (hasKingdom(e.id)) { removeKingdom(data, e.id, { units: e.units }); done.push('Removed a kingdom') } break
      case 'renameCity': if (hasCity(e.id)) { renameCity(data, e.id, e.name); done.push(`Renamed a city to ${e.name.trim()}`) } break
      case 'endWar': if ((data.wars ?? []).some(w => w.id === e.id)) { endWar(data, e.id); done.push('Ended a war') } break
      case 'endAllWars': { const n = endAllWars(data); done.push(`Ended ${n} war${n === 1 ? '' : 's'}`); break }
      case 'startWar': if (hasKingdom(e.attacker) && hasKingdom(e.defender)) { startWar(data, e.attacker, e.defender, e.name); done.push('Started a war') } break
      case 'thinCreatures': {
        const { before, removed } = thinWildCreatures(data, e.species, e.keep)
        if (removed) done.push(`Thinned wild ${e.species} from ${before.toLocaleString('en-US')} to ${(before - removed).toLocaleString('en-US')}`)
        break
      }
    }
  }
  return done
}

// ── Creatures: wild vs. in kingdoms, and thinning out runaway wild species ─────────────────

const SPECIES_ID = /^[a-z0-9_]{1,64}$/

export { CROWDED_UNITS } from '../../shared/wbox/constants'

type ActorRec = Record<string, unknown>

/**
 * A wild unit, as far as the save can tell: in no civilization's kingdom, no city, no army, and not
 * a boat. Leaders and kings always belong to a kingdom or city, so they never count as wild.
 */
export function isWildActor(a: ActorRec): boolean {
  const asset = typeof a.asset_id === 'string' ? a.asset_id : ''
  if (!asset || asset.startsWith('boat')) return false
  const civ = typeof a.civ_kingdom_id === 'number' ? a.civ_kingdom_id : -1
  const city = typeof a.cityID === 'number' ? a.cityID : -1
  const army = typeof a.army === 'number' ? a.army : -1
  return civ < 0 && city < 0 && army < 0
}

export interface CreatureRow {
  species: string
  total: number
  wild: number
  inKingdoms: number
}

/** Units per species, most wild first */
export function creatureCensus(data: SaveData): CreatureRow[] {
  const rows = new Map<string, CreatureRow>()
  for (const a of (data.actors_data ?? []) as ActorRec[]) {
    const species = typeof a.asset_id === 'string' ? a.asset_id : 'unknown'
    let r = rows.get(species)
    if (!r) { r = { species, total: 0, wild: 0, inKingdoms: 0 }; rows.set(species, r) }
    r.total++
    if (isWildActor(a)) r.wild++
    else r.inKingdoms++
  }
  return [...rows.values()].sort((x, y) => y.wild - x.wild || y.total - x.total || x.species.localeCompare(y.species))
}

/** Remove wild units of one species, keeping the `keep` oldest. Returns how many there were and how many went. */
export function thinWildCreatures(data: SaveData, species: string, keep: number): { before: number; removed: number } {
  const wild = ((data.actors_data ?? []) as ActorRec[])
    .filter(a => a.asset_id === species && isWildActor(a) && typeof a.id === 'number')
    .sort((x, y) => (Number(x.created_time ?? 0) - Number(y.created_time ?? 0)) || ((x.id as number) - (y.id as number)))
  const drop = wild.slice(Math.max(0, keep)).map(a => a.id as number)
  return { before: wild.length, removed: drop.length ? removeUnits(data, drop) : 0 }
}

// ── What the world editor shows ──────────────────────────────────────────────────────────────

export interface KingdomRow {
  id: number
  name: string
  motto: string
  species: string
  colorId: number
  cities: number
  population: number
  king: string
  alliance: string
}

export interface CityRow {
  id: number
  name: string
  kingdomId: number | null
  kingdom: string
  population: number
}

export interface WarRow {
  id: number
  name: string
  active: boolean
  attackers: string[]
  defenders: string[]
  deaths: number
  startedBy: string
  winner: number
}

export interface LawRow {
  id: string
  label: string
  /** null: not in the save, the game uses its own default */
  enabled: boolean | null
}

export interface WorldModel {
  slot: number
  /** map.wbox modified time when it was read, to tell if the game saved over it meanwhile */
  modifiedMs: number
  name: string
  year: number
  age: string
  ages: { id: string; label: string }[]
  widthChunks: number
  heightChunks: number
  landPercent: number
  counts: Record<string, number>
  kingdoms: KingdomRow[]
  cities: CityRow[]
  wars: WarRow[]
  laws: LawRow[]
  topSpecies: [string, number][]
  creatures: CreatureRow[]
  units: number
  /** EraChronicle's id for this world ('' until the mod has seen it) */
  worldId: string
}

export function prettyId(id: string): string {
  const t = id.replace(/^world_law_/, '').replace(/^age_/, '').replace(/_/g, ' ').trim()
  return t ? t[0].toUpperCase() + t.slice(1) : id
}

export function worldModel(data: SaveData, slot: number, modifiedMs: number): WorldModel {
  const summary = summarizeSave(data)
  const kingdomName = new Map<number, string>()
  for (const k of data.kingdoms ?? []) if (typeof k.id === 'number') kingdomName.set(k.id, String(k.name ?? `Kingdom ${k.id}`))
  const actorName = new Map<number, string>()
  const cityPop = new Map<number, number>()
  for (const a of data.actors_data ?? []) {
    if (typeof a.id === 'number' && a.name) actorName.set(a.id, String(a.name))
    if (typeof a.cityID === 'number' && a.cityID > 0) cityPop.set(a.cityID, (cityPop.get(a.cityID) ?? 0) + 1)
  }
  const allianceName = new Map<number, string>()
  for (const al of data.alliances ?? []) if (typeof al.id === 'number') allianceName.set(al.id, String(al.name ?? ''))
  const byKingdom = new Map((data.kingdoms ?? []).map(k => [k.id as number, k]))

  const kingdoms: KingdomRow[] = summary.kingdoms.map(k => {
    const rec = byKingdom.get(k.id)
    return {
      id: k.id,
      name: k.name,
      motto: k.motto,
      species: k.species,
      colorId: k.color_id,
      cities: k.cities,
      population: k.population,
      king: rec && typeof rec.kingID === 'number' ? actorName.get(rec.kingID) ?? '' : '',
      alliance: rec && typeof rec.allianceID === 'number' ? allianceName.get(rec.allianceID) ?? '' : '',
    }
  })
  const cities: CityRow[] = (data.cities ?? []).map(c => {
    const kid = typeof c.kingdomID === 'number' && c.kingdomID > 0 ? c.kingdomID : null
    return { id: c.id as number, name: String(c.name ?? `City ${c.id}`), kingdomId: kid, kingdom: kid ? kingdomName.get(kid) ?? '' : '', population: cityPop.get(c.id as number) ?? 0 }
  }).sort((a, b) => b.population - a.population || a.name.localeCompare(b.name))
  const names = (ids: number[] | undefined) => (ids ?? []).map(id => kingdomName.get(id) ?? `#${id}`)
  const wars: WarRow[] = (data.wars ?? []).map(w => ({
    id: w.id as number,
    name: String(w.name ?? `War ${w.id}`),
    active: isWarActive(w),
    attackers: names(w.list_attackers),
    defenders: names(w.list_defenders),
    deaths: Number(w.dead_attackers ?? 0) + Number(w.dead_defenders ?? 0),
    startedBy: String(w.started_by_kingdom_name ?? ''),
    winner: Number(w.winner ?? 0),
  })).sort((a, b) => Number(b.active) - Number(a.active) || b.id - a.id)

  const inSave = new Map(getWorldLaws(data).map(l => [l.name, l.enabled]))
  const lawIds = [...WORLD_LAWS, ...[...inSave.keys()].filter(n => n.startsWith('world_law_') && !(WORLD_LAWS as readonly string[]).includes(n))]
  const laws: LawRow[] = lawIds.map(id => ({ id, label: prettyId(id), enabled: inSave.has(id) ? inSave.get(id)! : null }))
  const ages: { id: string; label: string }[] = [...WORLD_AGES].map(id => ({ id, label: prettyId(id) }))
  if (summary.world_age && !ages.some(a => a.id === summary.world_age)) ages.push({ id: summary.world_age, label: prettyId(summary.world_age) })

  return {
    slot,
    modifiedMs,
    name: summary.name,
    year: summary.year,
    age: summary.world_age,
    ages,
    widthChunks: summary.width_chunks,
    heightChunks: summary.height_chunks,
    landPercent: summary.land_percent,
    counts: summary.counts,
    kingdoms,
    cities,
    wars,
    laws,
    topSpecies: summary.top_species,
    creatures: creatureCensus(data),
    units: (data.actors_data ?? []).length,
    worldId: worldIdOf(data.mapStats),
  }
}

// ── EraChronicle (mods_config/<UID>/chronicles/<World_Name>_chronicle.json; 1.1: Mods/EraChronicle/chronicles)────────────────

export interface ChronicleKingdom { id: number; name: string; era: string; population: number; cities: number; king: string }
export interface ChronicleEntry { year: number; worldTime: number; age: string; population: number; kingdoms: ChronicleKingdom[]; wars: { id: number; name: string; deaths: number }[]; events: string[] }
/** A Hall of Legends line EraChronicle writes: hero_rose, hero_died, kingdom_founded, kingdom_fell, great_war, dragon_bond, dragon_fell, ... */
export interface ChronicleLegend { year: number; worldTime: number; kind: string; name: string; species: string; kingdom: string; kills: number; renown: number; level: number; age: number; deaths: number; text: string }
export interface Chronicle {
  file: string
  worldName: string
  /** the world's own id (EraChronicle keeps it in the save); '' for the old one-file-per-name chronicles */
  worldId: string
  /** the world this one branched from (an older save of it was played on), '' if none */
  parentId: string
  branchedAtYear: number
  entries: ChronicleEntry[]
  legends: ChronicleLegend[]
}

/** Where EraChronicle keeps a world's id: mapStats.custom_data, key erachronicle_world_id */
export const WORLD_ID_KEY = 'erachronicle_world_id'
const WORLD_ID = /^[0-9a-f]{32}$/

/** The world's chronicle id from its mapStats (save or map.meta), '' when it has none yet */
export function worldIdOf(mapStats: unknown): string {
  const cd = mapStats && typeof mapStats === 'object' ? (mapStats as Record<string, unknown>).custom_data : null
  if (!cd || typeof cd !== 'object') return ''
  // the game writes a container per value type; accept the flat shape too
  const c = cd as Record<string, unknown>
  const pools: unknown[] = [c, c.custom_data_string, (c.custom_data_string as Record<string, unknown> | undefined)?.dict]
  for (const pool of pools) {
    if (!pool || typeof pool !== 'object') continue
    const v = (pool as Record<string, unknown>)[WORLD_ID_KEY]
    if (typeof v === 'string' && WORLD_ID.test(v)) return v
  }
  return ''
}

/** EraChronicle's SanitizeFileName: Windows-invalid file name characters and spaces become _ */
export function chronicleFileName(worldName: string): string {
  const base = (worldName || 'Untitled_World').replace(/[<>:"/\\|?*\u0000-\u001f]/g, '_').replace(/ /g, '_')
  return `${base}_chronicle.json`
}

const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : 0)
const str = (v: unknown) => (typeof v === 'string' ? v : '')

export function parseChronicle(file: string, raw: string): Chronicle | null {
  let doc: unknown
  try {
    doc = JSON.parse(raw.charCodeAt(0) === 0xfeff ? raw.slice(1) : raw)
  } catch {
    return null
  }
  if (!doc || typeof doc !== 'object') return null
  const d = doc as Record<string, unknown>
  const entries = (Array.isArray(d.Entries) ? d.Entries : [])
    .filter((e): e is Record<string, unknown> => !!e && typeof e === 'object')
    .map(e => ({
      year: num(e.Year),
      age: str(e.WorldAge),
      population: num(e.TotalPopulation),
      kingdoms: (Array.isArray(e.Kingdoms) ? e.Kingdoms : []).filter((k): k is Record<string, unknown> => !!k && typeof k === 'object')
        .map(k => ({ id: num(k.Id), name: str(k.Name), era: str(k.Era), population: num(k.Population), cities: num(k.Cities), king: str(k.King) })),
      wars: (Array.isArray(e.ActiveWars) ? e.ActiveWars : []).filter((w): w is Record<string, unknown> => !!w && typeof w === 'object')
        .map(w => ({ id: num(w.Id), name: str(w.Name), deaths: num(w.TotalDeaths) })),
      events: (Array.isArray(e.Events) ? e.Events : []).filter((x): x is string => typeof x === 'string').slice(0, 50),
      worldTime: num(e.WorldTime),
    }))
    // EraChronicle records year -1 before a world finishes loading; those carry nothing
    .filter(e => e.year >= 0)
    .sort((a, b) => a.year - b.year)
  const legends = (Array.isArray(d.Legends) ? d.Legends : [])
    .filter((l): l is Record<string, unknown> => !!l && typeof l === 'object' && typeof l.Kind === 'string')
    .slice(-5000)
    .map(l => ({
      year: num(l.Year),
      worldTime: num(l.WorldTime),
      kind: str(l.Kind).slice(0, 40),
      name: str(l.Name).slice(0, 120),
      species: str(l.Species).slice(0, 60),
      kingdom: str(l.Kingdom).slice(0, 120),
      kills: num(l.Kills),
      renown: num(l.Renown),
      level: num(l.Level),
      age: num(l.Age),
      deaths: num(l.Deaths),
      text: str(l.Text).slice(0, 300),
    }))
    .filter(l => l.year >= 0)
    .sort((a, b) => a.year - b.year)
  const id = str(d.WorldId)
  const parent = str(d.ParentId)
  return {
    file,
    worldName: str(d.WorldName),
    worldId: WORLD_ID.test(id) ? id : '',
    parentId: WORLD_ID.test(parent) ? parent : '',
    branchedAtYear: typeof d.BranchedAtYear === 'number' ? d.BranchedAtYear : -1,
    entries,
    legends,
  }
}

export function readChronicles(dirs: string[]): Chronicle[] {
  const out: Chronicle[] = []
  const seen = new Set<string>()
  for (const dir of dirs) {
    if (!dir || !existsSync(dir)) continue
    for (const name of readdirSync(dir)) {
      if (!name.endsWith('_chronicle.json')) continue
      const p = resolve(dir, name)
      // the same chronicle in a later folder (1.1's Mods/EraChronicle, say) is a stale copy
      if (seen.has(name.toLowerCase())) continue
      seen.add(name.toLowerCase())
      try {
        if (statSync(p).size > 64 * 1024 * 1024) continue
        const c = parseChronicle(name, readFileSync(p, 'utf8'))
        if (c) out.push(c)
      } catch {
        // unreadable; skip
      }
    }
  }
  return out
}

/**
 * The chronicle for a world: by its id when the save has one (worlds that share a name keep their own
 * history), otherwise the old one-file-per-name chronicle, or the only id-keyed one with that name.
 */
export function chronicleFor(chronicles: Chronicle[], worldName: string, worldId = ''): Chronicle | null {
  if (worldId) {
    const own = chronicles.find(c => c.worldId === worldId)
    if (own) return own
  }
  const file = chronicleFileName(worldName).toLowerCase()
  const legacy = chronicles.find(c => !c.worldId && c.file.toLowerCase() === file) ?? chronicles.find(c => !c.worldId && c.worldName === worldName)
  if (legacy) return legacy
  if (worldId) return null
  const named = chronicles.filter(c => c.worldId && c.worldName === worldName)
  return named.length === 1 ? named[0] : null
}

/** The world's id and the ids it branched from (oldest last), for telling which saves are its past */
export function chronicleLineage(chronicles: Chronicle[], worldId: string): Set<string> {
  const out = new Set<string>()
  const byId = new Map(chronicles.filter(c => c.worldId).map(c => [c.worldId, c]))
  let id = worldId
  while (id && !out.has(id) && out.size < 64) {
    out.add(id)
    id = byId.get(id)?.parentId ?? ''
  }
  return out
}

/** Slot numbers from the window: whole numbers 1..30 */
export function cleanSlot(v: unknown): number {
  if (typeof v !== 'number' || !Number.isInteger(v) || v < 1 || v > MAX_SLOTS) throw new Error('Pick a slot from 1 to 30')
  return v
}
