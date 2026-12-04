import { deflateSync, gunzipSync, inflateRawSync, inflateSync } from 'zlib'
import { constants as bufferConstants } from 'buffer'
import { mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'fs'
import { dirname } from 'path'
import { CHUNK_SIZE } from './constants'
import { mostCommon, pyRound, pyStrCompare } from './pycompat'
import type { SaveData } from './types'

function stripBom(text: string): string {
  return text.charCodeAt(0) === 0xfeff ? text.slice(1) : text
}

/** Decode a .wbox (zlib JSON), raw-deflate, gzip or plain JSON (.wbax/.json) save */
/** Most bytes a save's JSON can have (V8's longest string) */
export const MAX_JSON_BYTES = bufferConstants.MAX_STRING_LENGTH

export function parseWbox(raw: Uint8Array): SaveData {
  // a world can't be bigger than the longest string JSON.parse can take; capping the unpacked
  // size there means a tiny file that unpacks to gigabytes fails cleanly instead of eating memory
  const limit = { maxOutputLength: MAX_JSON_BYTES }
  const attempts: (() => Buffer | Uint8Array)[] = [
    () => inflateSync(raw, limit),
    () => inflateRawSync(raw, limit),
    () => gunzipSync(raw, limit),
    () => raw,
  ]
  for (const attempt of attempts) {
    try {
      const payload = attempt()
      const parsed = JSON.parse(stripBom(Buffer.from(payload.buffer, payload.byteOffset, payload.byteLength).toString('utf8')))
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) return parsed as SaveData
    } catch {
      // try the next encoding
    }
  }
  throw new Error('Could not decode WorldBox save file')
}

/** Serialize and zlib-compress a save (compact JSON, UTF-8, like the game) */
export function serializeWbox(data: SaveData, level = 6): Buffer {
  return deflateSync(Buffer.from(JSON.stringify(data), 'utf8'), { level })
}

export function readWboxFile(path: string): SaveData {
  try {
    return parseWbox(readFileSync(path))
  } catch (err) {
    throw new Error(`Could not decode WorldBox save file: ${path} (${(err as Error).message})`)
  }
}

/** Write a file through a temp file + rename, so a crash never leaves half a save behind */
export function writeFileAtomic(path: string, bytes: Uint8Array | string): void {
  mkdirSync(dirname(path), { recursive: true })
  const tmp = `${path}.tmp-${process.pid}-${Date.now()}`
  try {
    writeFileSync(tmp, bytes)
    renameSync(tmp, path)
  } catch (err) {
    rmSync(tmp, { force: true })
    throw err
  }
}

export function writeWboxFile(data: SaveData, path: string, level = 6): string {
  writeFileAtomic(path, serializeWbox(data, level))
  return path
}

export interface KingdomSummary {
  id: number
  name: string
  motto: string
  species: string
  color_id: number
  cities: number
  population: number
  renown: number
  kills: number
  deaths: number
}

export interface WarSummary {
  id: number
  name: string
  active: boolean
  total_deaths: number
  dead_attackers: number
  dead_defenders: number
  started_by: string
  created_time: number
  died_time: number
}

export interface SaveSummary {
  name: string
  saveVersion: number | null
  width_chunks: number
  height_chunks: number
  width_tiles: number
  height_tiles: number
  total_tiles: number
  land_percent: number
  year: number
  world_time: number
  world_age: string
  counts: Record<
    | 'actors'
    | 'cities'
    | 'kingdoms'
    | 'buildings'
    | 'armies'
    | 'clans'
    | 'cultures'
    | 'languages'
    | 'religions'
    | 'subspecies'
    | 'families'
    | 'wars'
    | 'books'
    | 'items',
    number
  >
  kingdoms: KingdomSummary[]
  wars: WarSummary[]
  top_species: [string, number][]
  top_tiles: [string, number][]
}

// Python's `x.get(k, default)`: only a missing key gives the default (null stays null)
function get<T>(obj: Record<string, unknown> | undefined, key: string, dflt: T): T {
  if (!obj || !(key in obj)) return dflt
  return obj[key] as T
}

function len(v: unknown): number {
  return Array.isArray(v) ? v.length : 0
}

function truthyPositive(v: unknown): v is number {
  return typeof v === 'number' && v !== 0 && v > 0
}

/** Same structure and values as tools/wbox summarize_save */
export function summarizeSave(data: SaveData): SaveSummary {
  const stats = (data.mapStats ?? {}) as Record<string, unknown>
  const wChunks = Math.trunc(Number(get(data as Record<string, unknown>, 'width', 0)))
  const hChunks = Math.trunc(Number(get(data as Record<string, unknown>, 'height', 0)))

  const citiesByKingdom = new Map<number, number>()
  for (const city of data.cities ?? []) {
    const kid = get(city, 'kingdomID', -1 as unknown)
    if (truthyPositive(kid)) citiesByKingdom.set(kid, (citiesByKingdom.get(kid) ?? 0) + 1)
  }

  const popByKingdom = new Map<number, number>()
  const speciesCounts = new Map<string, number>()
  for (const actor of data.actors_data ?? []) {
    const kid = get(actor, 'civ_kingdom_id', -1 as unknown)
    if (truthyPositive(kid)) popByKingdom.set(kid, (popByKingdom.get(kid) ?? 0) + 1)
    const sp = String(get(actor, 'asset_id', 'unknown'))
    speciesCounts.set(sp, (speciesCounts.get(sp) ?? 0) + 1)
  }

  const kingdoms: KingdomSummary[] = (data.kingdoms ?? []).map(k => {
    const kid = get(k, 'id', 0) as number
    return {
      id: kid,
      name: get(k, 'name', 'Unnamed'),
      motto: get(k, 'motto', ''),
      species: get(k, 'original_actor_asset', 'unknown'),
      color_id: get(k, 'color_id', 0),
      cities: citiesByKingdom.get(kid) ?? 0,
      population: popByKingdom.get(kid) ?? 0,
      renown: get(k, 'renown', 0),
      kills: get(k, 'total_kills', 0),
      deaths: get(k, 'total_deaths', 0),
    }
  })
  kingdoms.sort((a, b) => b.population - a.population || b.cities - a.cities || pyStrCompare(a.name, b.name))

  const wars: WarSummary[] = (data.wars ?? []).map(w => ({
    id: get(w, 'id', 0),
    name: get(w, 'name', 'Unnamed War'),
    active: get(w, 'died_time', 0) === 0 && get(w, 'winner', 0) === 0,
    total_deaths: get(w, 'total_deaths', 0),
    dead_attackers: get(w, 'dead_attackers', 0),
    dead_defenders: get(w, 'dead_defenders', 0),
    started_by: get(w, 'started_by_kingdom_name', ''),
    created_time: get(w, 'created_time', 0.0),
    died_time: get(w, 'died_time', 0.0),
  }))
  wars.sort((a, b) => Number(b.active) - Number(a.active) || b.total_deaths - a.total_deaths)

  // Tile breakdown straight from the RLE counts (no full decode)
  const palette = data.tileMap ?? []
  const tileCounts = new Map<string, number>()
  const tArr = data.tileArray ?? []
  const tAmt = data.tileAmounts ?? []
  const rows = Math.min(tArr.length, tAmt.length)
  for (let y = 0; y < rows; y++) {
    const vals = tArr[y]
    const amts = tAmt[y]
    const n = Math.min(vals.length, amts.length)
    for (let i = 0; i < n; i++) {
      const t = palette[vals[i]]
      tileCounts.set(t, (tileCounts.get(t) ?? 0) + amts[i])
    }
  }

  const totalTiles = wChunks * CHUNK_SIZE * hChunks * CHUNK_SIZE
  let waterTiles = 0
  for (const [t, c] of tileCounts) if (t.includes('ocean') || t.includes('water')) waterTiles += c

  return {
    name: get(stats, 'name', 'Untitled World'),
    saveVersion: get(data as Record<string, unknown>, 'saveVersion', null),
    width_chunks: wChunks,
    height_chunks: hChunks,
    width_tiles: wChunks * CHUNK_SIZE,
    height_tiles: hChunks * CHUNK_SIZE,
    total_tiles: totalTiles,
    land_percent: pyRound((100.0 * (totalTiles - waterTiles)) / Math.max(totalTiles, 1), 1),
    year: get(stats, 'history_current_year', 0),
    world_time: pyRound(Number(get(stats, 'world_time', 0.0)), 1),
    world_age: get(stats, 'world_age_id', ''),
    counts: {
      actors: len(data.actors_data),
      cities: len(data.cities),
      kingdoms: len(data.kingdoms),
      buildings: len(data.buildings),
      armies: len(data.armies),
      clans: len(data.clans),
      cultures: len(data.cultures),
      languages: len(data.languages),
      religions: len(data.religions),
      subspecies: len(data.subspecies),
      families: len(data.families),
      wars: len(data.wars),
      books: len(data.books),
      items: len(data.items),
    },
    kingdoms,
    wars: wars.slice(0, 25),
    top_species: mostCommon(speciesCounts, 12),
    top_tiles: mostCommon(tileCounts, 12),
  }
}
