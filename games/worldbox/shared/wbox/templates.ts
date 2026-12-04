// Built-in procedural continent templates: 4x4 chunks = 256x256 tiles, deterministic per seed
// (port of tools/wbox/templates.py; same random numbers via PyRandom).

import { CHUNK_SIZE, ENTITY_COUNTERS, ENTITY_SECTIONS } from './constants'
import { PyRandom, pyMod } from './pycompat'
import { encodeTiles, TileGrid } from './tiles'
import type { SaveData } from './types'

export const TEMPLATE_CHUNKS = 4
export const TEMPLATE_TILES = TEMPLATE_CHUNKS * CHUNK_SIZE

export interface TemplateSpec {
  id: string
  name: string
  slug: string
  description: string
  seed: number
}

export const TEMPLATE_SPECS: readonly TemplateSpec[] = [
  {
    id: 'template:continents',
    name: 'Template: Twin Continents',
    slug: 'template_continents',
    description: 'Two rich landmasses split by a winding central ocean channel with varied biomes.',
    seed: 1701,
  },
  {
    id: 'template:pangaea',
    name: 'Template: Central Pangaea',
    slug: 'template_pangaea',
    description: 'A vast central supercontinent with mountain spines, northern frost, and southern savannas.',
    seed: 2309,
  },
  {
    id: 'template:archipelago',
    name: 'Template: Island Archipelago',
    slug: 'template_archipelago',
    description: 'A chain of lush tropical and temperate islands separated by navigable shallow seas.',
    seed: 4117,
  },
  {
    id: 'template:ring_atoll',
    name: 'Template: Volcanic Ring Atoll',
    slug: 'template_ring_atoll',
    description: 'A breached ring landmass enclosing a deep lagoon and a smoldering central caldera peak.',
    seed: 5821,
  },
]

const SPEC_BY_ID = new Map(TEMPLATE_SPECS.map(s => [s.id, s]))
const CACHE = new Map<string, SaveData>()

export function isTemplateId(saveId: string): boolean {
  return SPEC_BY_ID.has(saveId)
}

export function listTemplates() {
  return TEMPLATE_SPECS.map(spec => ({
    id: spec.id,
    name: spec.name,
    slug: spec.slug,
    filename: `${spec.slug}.wbox`,
    description: spec.description,
    width_chunks: TEMPLATE_CHUNKS,
    height_chunks: TEMPLATE_CHUNKS,
  }))
}

type Grid2 = Float64Array[]

function makeValueNoiseLayer(size: number, cell: number, rng: PyRandom): Grid2 {
  const gw = Math.floor(size / cell) + 2
  const gh = Math.floor(size / cell) + 2
  const coarse: Float64Array[] = []
  for (let y = 0; y < gh; y++) {
    const row = new Float64Array(gw)
    for (let x = 0; x < gw; x++) row[x] = rng.random()
    coarse.push(row)
  }
  const invCell = 1.0 / cell
  const xIdx = new Int32Array(size)
  const xWt = new Float64Array(size)
  for (let x = 0; x < size; x++) {
    xIdx[x] = Math.floor(x / cell)
    const fx = (x % cell) * invCell
    xWt[x] = fx * fx * (3.0 - 2.0 * fx)
  }
  const out: Grid2 = []
  for (let y = 0; y < size; y++) {
    const gy = Math.floor(y / cell)
    const fy = (y % cell) * invCell
    const sy = fy * fy * (3.0 - 2.0 * fy)
    const row0 = coarse[gy]
    const row1 = coarse[gy + 1]
    const outRow = new Float64Array(size)
    for (let x = 0; x < size; x++) {
      const gx = xIdx[x]
      const sx = xWt[x]
      const v00 = row0[gx]
      const v10 = row0[gx + 1]
      const v01 = row1[gx]
      const v11 = row1[gx + 1]
      const top = v00 + (v10 - v00) * sx
      const bot = v01 + (v11 - v01) * sx
      outRow[x] = top + (bot - top) * sy
    }
    out.push(outRow)
  }
  return out
}

function fbmGrid(size: number, seed: number): Grid2 {
  const rng = new PyRandom(seed)
  const n1 = makeValueNoiseLayer(size, 64, rng)
  const n2 = makeValueNoiseLayer(size, 32, rng)
  const n3 = makeValueNoiseLayer(size, 16, rng)
  const n4 = makeValueNoiseLayer(size, 8, rng)
  const grid: Grid2 = []
  for (let y = 0; y < size; y++) {
    const row = new Float64Array(size)
    const r1 = n1[y]
    const r2 = n2[y]
    const r3 = n3[y]
    const r4 = n4[y]
    for (let x = 0; x < size; x++) row[x] = r1[x] * 0.5 + r2[x] * 0.27 + r3[x] * 0.15 + r4[x] * 0.08
    grid.push(row)
  }
  return grid
}

function biomeTile(elev: number, moist: number, lat: number, forceBiome: string | null = null): string {
  if (elev < -0.22) return 'deep_ocean'
  if (elev < -0.08) return 'close_ocean'
  if (elev < 0.0) return 'shallow_waters'
  if (elev < 0.045) return 'sand'
  if (elev > 0.62) return 'summit'
  if (elev > 0.5) return 'mountains'
  if (elev > 0.4) return 'hills'
  const high = elev >= 0.2
  const soil = high ? 'soil_high' : 'soil_low'
  const suffix = high ? 'high' : 'low'
  if (forceBiome) return `${soil}:${forceBiome}_${suffix}`
  let biome: string
  if (lat > 0.8) biome = 'permafrost'
  else if (lat < 0.22) biome = moist < 0.44 ? 'desert' : 'savanna'
  else if (moist > 0.64) biome = lat < 0.55 ? 'jungle' : 'maple'
  else if (moist < 0.36) biome = lat < 0.62 ? 'savanna' : 'birch'
  else biome = moist > 0.46 ? 'grass' : 'flower'
  return `${soil}:${biome}_${suffix}`
}

const sq = (v: number) => v * v

function buildContinents(size: number, seed: number): TileGrid {
  const elevN = fbmGrid(size, seed)
  const moistN = fbmGrid(size, seed + 97)
  const inv = 1.0 / (size - 1)
  const grid = new TileGrid(size, size)
  for (let y = 0; y < size; y++) {
    const v = y * inv
    const rowE = elevN[y]
    const rowM = moistN[y]
    const straitX = 0.5 + 0.045 * Math.sin(v * Math.PI * 2.4 + 0.5)
    for (let x = 0; x < size; x++) {
      const u = x * inv
      const dw = Math.hypot((u - 0.25) / 0.22, (v - 0.5) / 0.38)
      const de = Math.hypot((u - 0.75) / 0.22, (v - 0.5) / 0.38)
      const lobe = Math.max(1.0 - dw, 1.0 - de)
      const straitCut = Math.exp(-sq((u - straitX) / 0.068)) * 0.48
      const edgeD = Math.min(u, 1.0 - u, v, 1.0 - v)
      const edgeFade = Math.min(1.0, edgeD / 0.08)
      const h = (lobe * 0.72 + (rowE[x] - 0.44) * 0.85 - straitCut) * edgeFade - (1.0 - edgeFade) * 0.35
      grid.set(x, y, biomeTile(h, rowM[x], v))
    }
  }
  return grid
}

function buildPangaea(size: number, seed: number): TileGrid {
  const elevN = fbmGrid(size, seed)
  const moistN = fbmGrid(size, seed + 131)
  const inv = 1.0 / (size - 1)
  const grid = new TileGrid(size, size)
  for (let y = 0; y < size; y++) {
    const v = y * inv
    const rowE = elevN[y]
    const rowM = moistN[y]
    for (let x = 0; x < size; x++) {
      const u = x * inv
      const dx = u - 0.5
      const dy = v - 0.5
      const ang = Math.atan2(dy, dx)
      const radMod = 0.38 + 0.055 * Math.sin(ang * 3.0 + 0.4) + 0.035 * Math.cos(ang * 5.0 - 0.7)
      const dist = Math.hypot(dx, dy) / radMod
      const ridge = Math.exp(-sq((u - (0.48 + 0.07 * Math.sin(v * Math.PI * 2.0))) / 0.065)) * 0.24
      const edgeD = Math.min(u, 1.0 - u, v, 1.0 - v)
      const edgeFade = Math.min(1.0, edgeD / 0.09)
      const h = ((1.0 - dist) * 0.68 + ridge + (rowE[x] - 0.43) * 0.72) * edgeFade - (1.0 - edgeFade) * 0.38
      grid.set(x, y, biomeTile(h, rowM[x], v))
    }
  }
  return grid
}

function buildArchipelago(size: number, seed: number): TileGrid {
  const elevN = fbmGrid(size, seed)
  const moistN = fbmGrid(size, seed + 193)
  const rng = new PyRandom(seed + 7)
  const inv = 1.0 / (size - 1)
  const base: [number, number, number, string | null][] = [
    [0.22, 0.24, 0.145, 'savanna'],
    [0.49, 0.21, 0.13, 'jungle'],
    [0.77, 0.26, 0.145, 'grass'],
    [0.19, 0.52, 0.135, 'birch'],
    [0.46, 0.49, 0.16, 'jungle'],
    [0.74, 0.54, 0.14, 'flower'],
    [0.26, 0.79, 0.14, 'maple'],
    [0.54, 0.78, 0.135, 'grass'],
    [0.8, 0.79, 0.125, 'savanna'],
    [0.35, 0.36, 0.085, null],
    [0.62, 0.65, 0.085, null],
  ]
  const islands = base.map(([u, v, r, b]) => {
    const ju = u + rng.uniform(-0.025, 0.025)
    const jv = v + rng.uniform(-0.025, 0.025)
    return [ju, jv, r, b] as [number, number, number, string | null]
  })
  const grid = new TileGrid(size, size)
  for (let y = 0; y < size; y++) {
    const v = y * inv
    const rowE = elevN[y]
    const rowM = moistN[y]
    for (let x = 0; x < size; x++) {
      const u = x * inv
      let bestCone = -0.45
      let bestBiome: string | null = null
      for (const [iu, iv, ir, ib] of islands) {
        const cone = 1.0 - Math.hypot(u - iu, v - iv) / ir
        if (cone > bestCone) {
          bestCone = cone
          bestBiome = ib
        }
      }
      const edgeD = Math.min(u, 1.0 - u, v, 1.0 - v)
      const edgeFade = Math.min(1.0, edgeD / 0.07)
      const h = (bestCone * 0.72 + (rowE[x] - 0.48) * 0.62) * edgeFade - (1.0 - edgeFade) * 0.35
      grid.set(x, y, biomeTile(h, rowM[x], v, h >= 0.045 ? bestBiome : null))
    }
  }
  return grid
}

function buildRingAtoll(size: number, seed: number): TileGrid {
  const elevN = fbmGrid(size, seed)
  const moistN = fbmGrid(size, seed + 251)
  const inv = 1.0 / (size - 1)
  const grid = new TileGrid(size, size)
  const twoPi = 2.0 * Math.PI
  for (let y = 0; y < size; y++) {
    const v = y * inv
    const rowE = elevN[y]
    const rowM = moistN[y]
    for (let x = 0; x < size; x++) {
      const u = x * inv
      const dx = u - 0.5
      const dy = v - 0.5
      const r = Math.hypot(dx, dy)
      const ang = Math.atan2(dy, dx)
      const ringCenter = 0.31 + 0.025 * Math.sin(ang * 4.0 + 0.6)
      const ringBand = 1.0 - Math.abs(r - ringCenter) / 0.115
      const ch1 = Math.exp(-sq((pyMod(ang - 0.35 + Math.PI, twoPi) - Math.PI) / 0.22))
      const ch2 = Math.exp(-sq((pyMod(ang + 2.55 + Math.PI, twoPi) - Math.PI) / 0.22))
      const channelCut = (ch1 + ch2) * 0.65
      const volcano = 1.0 - r / 0.115
      const baseH = Math.max(ringBand - channelCut, volcano)
      const edgeD = Math.min(u, 1.0 - u, v, 1.0 - v)
      const edgeFade = Math.min(1.0, edgeD / 0.07)
      const h = (baseH * 0.72 + (rowE[x] - 0.46) * 0.52) * edgeFade - (1.0 - edgeFade) * 0.35
      let tile: string
      if (r < 0.032) tile = r < 0.018 ? 'lava1' : 'lava0'
      else if (r < 0.056 && h > 0.22) tile = 'mountains'
      else if (r < 0.095 && h >= 0.045) tile = biomeTile(h, rowM[x], v, 'infernal')
      else {
        const m = rowM[x]
        const ringBiome = m > 0.52 ? 'jungle' : m < 0.34 ? 'savanna' : 'grass'
        tile = biomeTile(h, m, v, h >= 0.045 ? ringBiome : null)
      }
      grid.set(x, y, tile)
    }
  }
  return grid
}

/** A blank saveVersion 17 save around a tile grid (no entities, all counters at 1) */
export function assembleBlankSave(name: string, grid: TileGrid): SaveData {
  if (grid.width % CHUNK_SIZE || grid.height % CHUNK_SIZE) throw new Error('Grid size must be a multiple of 64 tiles')
  const enc = encodeTiles(grid)
  const mapStats: Record<string, unknown> = {
    name,
    world_time: 0.0,
    history_current_year: 1,
    world_age_id: 'age_hope',
    population: 0,
    id_projectile: 1,
    id_status: 1,
  }
  for (const counterKey of Object.values(ENTITY_COUNTERS)) mapStats[counterKey] = 1
  const save: SaveData = {
    saveVersion: 17,
    width: grid.width / CHUNK_SIZE,
    height: grid.height / CHUNK_SIZE,
    hotkey_tabs_data: {},
    camera_pos_x: grid.width / 2.0,
    camera_pos_y: grid.height / 2.0,
    camera_zoom: Math.max(grid.width, grid.height) * 0.45,
    mapStats,
    worldLaws: { list: [] },
    tileMap: enc.tileMap,
    tileArray: enc.tileArray,
    tileAmounts: enc.tileAmounts,
    fire: [],
    conwayEater: [],
    conwayCreator: [],
    frozen_tiles: [],
    tiles: [],
  }
  for (const sec of ENTITY_SECTIONS) (save as Record<string, unknown>)[sec] = []
  return save
}

/** Generate (or copy from cache) a built-in template world */
export function generateTemplateWorld(templateId: string): SaveData {
  const spec = SPEC_BY_ID.get(templateId)
  if (!spec) throw new Error(`Unknown template ID: ${templateId}`)
  let cached = CACHE.get(templateId)
  if (!cached) {
    let grid: TileGrid
    switch (templateId) {
      case 'template:continents': grid = buildContinents(TEMPLATE_TILES, spec.seed); break
      case 'template:pangaea': grid = buildPangaea(TEMPLATE_TILES, spec.seed); break
      case 'template:archipelago': grid = buildArchipelago(TEMPLATE_TILES, spec.seed); break
      case 'template:ring_atoll': grid = buildRingAtoll(TEMPLATE_TILES, spec.seed); break
      default: throw new Error(`Unsupported template ID: ${templateId}`)
    }
    cached = assembleBlankSave(spec.name, grid)
    CACHE.set(templateId, cached)
  }
  return structuredClone(cached)
}
