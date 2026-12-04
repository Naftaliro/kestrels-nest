// WorldBox save slots: <saves dir>/save<N>/ with map.wbox, map.meta, preview.png,
// preview_small.png and (when the game wrote it) map_stats.s3db.
//
// Every function takes its directories as arguments; nothing here knows where the game or the app
// keeps data. Writes go through a temp file + rename, and anything that replaces or deletes slot
// files snapshots the slot first, so every change can be undone with restoreSnapshot().

import { createHash } from 'crypto'
import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'fs'
import { basename, join } from 'path'
import { readWboxFile, serializeWbox, writeFileAtomic } from './io'
import { renderSlotPreviews } from './render'
import type { TileGrid } from './tiles'
import type { MapMeta, SaveData } from './types'

export const SLOT_FILES = {
  map: 'map.wbox',
  meta: 'map.meta',
  preview: 'preview.png',
  previewSmall: 'preview_small.png',
  stats: 'map_stats.s3db',
} as const

/** Slots the game's load screen shows */
export const MAX_SLOTS = 30
/** Highest slot number this library will write to (same limit as the Python Studio) */
export const MAX_SLOT_NUMBER = 60

export function slotFolderName(slot: number): string {
  if (!Number.isInteger(slot) || slot < 1 || slot > MAX_SLOT_NUMBER) throw new Error(`Slot must be a whole number from 1 to ${MAX_SLOT_NUMBER}`)
  return `save${slot}`
}

export function slotDir(savesDir: string, slot: number): string {
  if (!savesDir) throw new Error('WorldBox saves folder is not set')
  return join(savesDir, slotFolderName(slot))
}

export interface SlotInfo {
  slot: number
  folder: string
  occupied: boolean
  name: string
  /** "WxH" in chunks, '' when unknown */
  size: string
  population?: number
  /** Unix seconds from map.meta */
  timestamp?: number
  modded?: boolean
  hasPreview: boolean
  hasStats: boolean
  /** map.wbox size in bytes */
  bytes: number
  /** map.wbox modified time, ms */
  modifiedMs?: number
  /** map.meta was missing or unreadable */
  metaProblem?: string
}

export interface SlotListing {
  saves_dir: string
  exists: boolean
  slots: SlotInfo[]
}

export function readMeta(path: string): MapMeta {
  const text = readFileSync(path, 'utf8')
  return JSON.parse(text.charCodeAt(0) === 0xfeff ? text.slice(1) : text) as MapMeta
}

/** List slots 1..maxSlots (port of list_save_slots, with a few more details) */
export function listSaveSlots(savesDir: string, maxSlots = MAX_SLOTS): SlotListing {
  const exists = !!savesDir && existsSync(savesDir)
  const slots: SlotInfo[] = []
  for (let i = 1; i <= maxSlots; i++) {
    const folder = `save${i}`
    const entry: SlotInfo = { slot: i, folder, occupied: false, name: '', size: '', hasPreview: false, hasStats: false, bytes: 0 }
    if (exists) {
      const dir = join(savesDir, folder)
      const wbox = join(dir, SLOT_FILES.map)
      if (existsSync(wbox)) {
        const st = statSync(wbox)
        entry.occupied = true
        entry.bytes = st.size
        entry.modifiedMs = st.mtimeMs
        entry.hasPreview = existsSync(join(dir, SLOT_FILES.preview))
        entry.hasStats = existsSync(join(dir, SLOT_FILES.stats))
        const metaPath = join(dir, SLOT_FILES.meta)
        if (existsSync(metaPath)) {
          try {
            const m = readMeta(metaPath)
            entry.name = String(m.mapStats?.name ?? folder)
            entry.size = `${m.width ?? '?'}x${m.height ?? '?'}`
            entry.population = Number(m.population ?? 0)
            if (typeof m.timestamp === 'number') entry.timestamp = m.timestamp
            entry.modded = !!m.modded
          } catch (err) {
            entry.name = folder
            entry.metaProblem = (err as Error).message
          }
        } else {
          entry.name = folder
          entry.metaProblem = 'map.meta is missing'
        }
      }
    }
    slots.push(entry)
  }
  return { saves_dir: savesDir, exists, slots }
}

export function readSlot(savesDir: string, slot: number): { data: SaveData; meta: MapMeta | null } {
  const dir = slotDir(savesDir, slot)
  const data = readWboxFile(join(dir, SLOT_FILES.map))
  let meta: MapMeta | null = null
  try {
    meta = readMeta(join(dir, SLOT_FILES.meta))
  } catch {
    meta = null
  }
  return { data, meta }
}

// Buildings the game counts as vegetation in map.meta (matched all 10 real game-written metas exactly)
const VEGETATION = /(_tree|tree_|_plant|flower|fruit_bush|wheat|poop|green_herb|^mushroom_)/

export interface MetaOptions {
  /** Mods the game reports as active (it writes ["NeoModLoader"] when NML is loaded) */
  modsActive?: string[]
  /** Unix seconds; defaults to now */
  timestamp?: number
}

/**
 * map.meta for a save, in the game's field order, zero counts omitted like the game does.
 * Counts follow what the game wrote in real saves: units = all actors, structures = all buildings,
 * buildings = buildings that belong to a city, vegetation = trees/plants/crops, mobs = units minus
 * population. `population` here is units in a kingdom, plus same-species units with no kingdom;
 * the game's own number can differ slightly. The load screen only displays these, and the game
 * writes a fresh map.meta every time it saves.
 */
export function buildMapMeta(data: SaveData, opts: MetaOptions = {}): MapMeta {
  const actors = data.actors_data ?? []
  const buildings = data.buildings ?? []
  const civSpecies = new Set<string>(['human', 'elf', 'orc', 'dwarf'])
  for (const k of data.kingdoms ?? []) if (k.original_actor_asset) civSpecies.add(k.original_actor_asset)
  const population = actors.filter(a => (typeof a.civ_kingdom_id === 'number' && a.civ_kingdom_id > 0) || civSpecies.has(String(a.asset_id))).length
  const counts: [keyof MapMeta, number][] = [
    ['cities', (data.cities ?? []).length],
    ['units', actors.length],
    ['population', population],
    ['structures', buildings.length],
    ['mobs', actors.length - population],
    ['vegetation', buildings.filter(b => VEGETATION.test(String(b.asset_id ?? ''))).length],
    ['deaths', Number(data.mapStats?.deaths ?? 0) || 0],
    ['kingdoms', (data.kingdoms ?? []).length],
    ['buildings', buildings.filter(b => typeof b.cityID === 'number' && b.cityID > 0).length],
    ['equipment', (data.items ?? []).length],
    ['books', (data.books ?? []).length],
    ['wars', (data.wars ?? []).length],
    ['alliances', (data.alliances ?? []).length],
    ['families', (data.families ?? []).length],
    ['clans', (data.clans ?? []).length],
    ['cultures', (data.cultures ?? []).length],
    ['religions', (data.religions ?? []).length],
    ['languages', (data.languages ?? []).length],
    ['subspecies', (data.subspecies ?? []).length],
    ['favorites', actors.filter(a => a.favorite === true).length],
    ['favorite_items', (data.items ?? []).filter(i => i.favorite === true).length],
  ]
  const meta: MapMeta = {
    saveVersion: Number(data.saveVersion ?? 17),
    width: data.width,
    height: data.height,
    mapStats: data.mapStats ?? {},
  }
  for (const [key, value] of counts) if (value) (meta as Record<string, unknown>)[key] = value
  const mods = opts.modsActive ?? []
  if (mods.length) meta.modded = true
  meta.modsActive = mods
  meta.timestamp = opts.timestamp ?? Date.now() / 1000
  return meta
}

// ── Snapshots ────────────────────────────────────────────────────────────────────────────────

export interface SnapshotFile {
  name: string
  bytes: number
  sha256: string
}

export interface SnapshotInfo {
  /** Folder holding the snapshot's copies and manifest.json */
  dir: string
  slot: number
  /** ISO time the snapshot was taken */
  created: string
  /** World name from map.meta at the time, '' if unknown */
  name: string
  reason: string
  files: SnapshotFile[]
}

const MANIFEST = 'manifest.json'

function stamp(d = new Date()): string {
  return d.toISOString().replace(/[:.]/g, '-')
}

function sha256File(path: string): string {
  return createHash('sha256').update(readFileSync(path)).digest('hex')
}

/**
 * Copy everything in a slot folder to <snapshotsRoot>/save<N>/<time>/ with a manifest.
 * Returns null when the slot is empty (nothing to keep).
 */
export function snapshotSlot(savesDir: string, slot: number, snapshotsRoot: string, reason = ''): SnapshotInfo | null {
  const src = slotDir(savesDir, slot)
  if (!existsSync(src)) return null
  const names = readdirSync(src, { withFileTypes: true }).filter(e => e.isFile()).map(e => e.name)
  if (!names.length) return null
  const when = nextSnapshotTime()
  let dir = join(snapshotsRoot, slotFolderName(slot), stamp(when))
  for (let n = 2; existsSync(dir); n++) dir = join(snapshotsRoot, slotFolderName(slot), `${stamp(when)}-${n}`)
  mkdirSync(dir, { recursive: true })
  const files: SnapshotFile[] = []
  for (const name of names) {
    copyFileSync(join(src, name), join(dir, name))
    files.push({ name, bytes: statSync(join(dir, name)).size, sha256: sha256File(join(dir, name)) })
  }
  let worldName = ''
  try {
    worldName = String(readMeta(join(src, SLOT_FILES.meta)).mapStats?.name ?? '')
  } catch {
    // no readable meta
  }
  const info: SnapshotInfo = { dir, slot, created: when.toISOString(), name: worldName, reason, files }
  writeFileSync(join(dir, MANIFEST), JSON.stringify({ ...info, dir: undefined }, null, 2))
  return info
}

/** Snapshots for one slot (or all), newest first */
export function listSnapshots(snapshotsRoot: string, slot?: number): SnapshotInfo[] {
  if (!existsSync(snapshotsRoot)) return []
  const slotDirs = slot === undefined ? readdirSync(snapshotsRoot).filter(n => /^save\d+$/.test(n)) : [slotFolderName(slot)]
  const out: SnapshotInfo[] = []
  for (const sd of slotDirs) {
    const base = join(snapshotsRoot, sd)
    if (!existsSync(base)) continue
    for (const name of readdirSync(base)) {
      const dir = join(base, name)
      try {
        const m = JSON.parse(readFileSync(join(dir, MANIFEST), 'utf8')) as SnapshotInfo
        out.push({ ...m, dir })
      } catch {
        // not a snapshot folder
      }
    }
  }
  return out.sort((a, b) => (a.created < b.created ? 1 : a.created > b.created ? -1 : snapshotSuffix(b.dir) - snapshotSuffix(a.dir)))
}

/** "…-2", "…-3" when several snapshots of a slot land in the same millisecond; 1 for the first */
function snapshotSuffix(dir: string): number {
  const m = /-(\d+)$/.exec(basename(dir).replace(/^\d{4}-\d{2}-\d{2}T\d{2}-\d{2}-\d{2}-\d{3}Z/, ''))
  return m ? Number(m[1]) : 1
}

// Snapshot times only ever go forward within this process, so "newest first" is exact even when
// several are taken in the same millisecond (pruning must never drop the newer one)
let lastSnapshotMs = 0
function nextSnapshotTime(): Date {
  lastSnapshotMs = Math.max(Date.now(), lastSnapshotMs + 1)
  return new Date(lastSnapshotMs)
}

/** Check a snapshot's copies against its manifest */
export function verifySnapshot(snapshot: SnapshotInfo): string[] {
  const problems: string[] = []
  for (const f of snapshot.files) {
    const p = join(snapshot.dir, f.name)
    if (!existsSync(p)) problems.push(`${f.name} is missing`)
    else if (sha256File(p) !== f.sha256) problems.push(`${f.name} has changed`)
  }
  return problems
}

/**
 * Put a slot back exactly as the snapshot had it (files not in the snapshot are removed).
 * The slot's current files are snapshotted first, so a restore can be undone too.
 */
export function restoreSnapshot(snapshot: SnapshotInfo, savesDir: string, snapshotsRoot: string, slot = snapshot.slot): SnapshotInfo | null {
  const problems = verifySnapshot(snapshot)
  if (problems.length) throw new Error(`Snapshot is damaged: ${problems.join(', ')}`)
  const before = snapshotSlot(savesDir, slot, snapshotsRoot, `before restoring ${snapshot.created}`)
  const dst = slotDir(savesDir, slot)
  mkdirSync(dst, { recursive: true })
  const keep = new Set(snapshot.files.map(f => f.name))
  for (const e of readdirSync(dst, { withFileTypes: true })) if (e.isFile() && !keep.has(e.name)) rmSync(join(dst, e.name))
  for (const f of snapshot.files) writeFileAtomic(join(dst, f.name), readFileSync(join(snapshot.dir, f.name)))
  return before
}

// ── Writing slots ────────────────────────────────────────────────────────────────────────────

export interface WriteSlotOptions {
  /** Where to keep the automatic snapshot of the slot's old files. Required: writes are always undoable. */
  snapshotsRoot: string
  /**
   * map_stats.s3db is the game's history database (yearly graphs, world log, dead kingdoms), keyed by
   * entity ids. 'keep' when writing back an edited copy of the same world; 'remove' (default) when
   * the slot gets a different world (stitched, template, imported), since the old history would
   * point at the wrong kingdoms. The game starts a fresh one when it's missing.
   */
  statsDb?: 'keep' | 'remove'
  meta?: MetaOptions
  /** Decoded grid to draw the previews from (saves decoding again) */
  grid?: TileGrid
  reason?: string
}

export interface WriteSlotResult {
  slot: number
  dir: string
  files: string[]
  snapshot: SnapshotInfo | null
  removedStats: boolean
}

/** Write a world into a slot: map.wbox + map.meta + preview.png + preview_small.png */
export function writeSlot(savesDir: string, slot: number, data: SaveData, opts: WriteSlotOptions): WriteSlotResult {
  if (!opts?.snapshotsRoot) throw new Error('writeSlot needs a snapshots folder')
  const dir = slotDir(savesDir, slot)
  // Build everything before touching the slot, so a failure leaves it as it was
  const wbox = serializeWbox(data)
  const meta = buildMapMeta(data, opts.meta)
  const previews = renderSlotPreviews(data, opts.grid)
  const snapshot = snapshotSlot(savesDir, slot, opts.snapshotsRoot, opts.reason ?? 'before writing the slot')
  mkdirSync(dir, { recursive: true })
  writeFileAtomic(join(dir, SLOT_FILES.map), wbox)
  writeFileAtomic(join(dir, SLOT_FILES.meta), JSON.stringify(meta))
  writeFileAtomic(join(dir, SLOT_FILES.preview), previews.preview)
  writeFileAtomic(join(dir, SLOT_FILES.previewSmall), previews.previewSmall)
  let removedStats = false
  const statsPath = join(dir, SLOT_FILES.stats)
  if ((opts.statsDb ?? 'remove') === 'remove' && existsSync(statsPath)) {
    rmSync(statsPath)
    removedStats = true
  }
  return { slot, dir, files: [SLOT_FILES.map, SLOT_FILES.meta, SLOT_FILES.preview, SLOT_FILES.previewSmall], snapshot, removedStats }
}

/** Copy one slot's files into another slot (the target is snapshotted first) */
export function copySlot(savesDir: string, from: number, to: number, snapshotsRoot: string): WriteSlotResult {
  if (from === to) throw new Error('Pick a different slot to copy to')
  const src = slotDir(savesDir, from)
  if (!existsSync(join(src, SLOT_FILES.map))) throw new Error(`Slot ${from} is empty`)
  const snapshot = snapshotSlot(savesDir, to, snapshotsRoot, `before copying slot ${from} here`)
  const dst = slotDir(savesDir, to)
  mkdirSync(dst, { recursive: true })
  const names = readdirSync(src, { withFileTypes: true }).filter(e => e.isFile()).map(e => e.name)
  for (const e of readdirSync(dst, { withFileTypes: true })) if (e.isFile() && !names.includes(e.name)) rmSync(join(dst, e.name))
  for (const name of names) writeFileAtomic(join(dst, name), readFileSync(join(src, name)))
  return { slot: to, dir: dst, files: names, snapshot, removedStats: false }
}

/** Empty a slot (its files are snapshotted first) */
export function clearSlot(savesDir: string, slot: number, snapshotsRoot: string): SnapshotInfo | null {
  const snapshot = snapshotSlot(savesDir, slot, snapshotsRoot, 'before clearing the slot')
  const dir = slotDir(savesDir, slot)
  if (existsSync(dir)) for (const e of readdirSync(dir, { withFileTypes: true })) if (e.isFile()) rmSync(join(dir, e.name))
  return snapshot
}
