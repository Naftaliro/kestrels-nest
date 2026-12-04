import { ZONE_SIZE } from './constants'
import { encodePng } from './png'
import { pyDivmod, pyInt } from './pycompat'
import { decodeTiles, type TileGrid } from './tiles'
import type { SaveData } from './types'

export type RGB = readonly [number, number, number]

// Biome and terrain colors tuned to resemble WorldBox's minimap (same as tools/wbox/render.py)
export const TILE_COLORS: Record<string, RGB> = {
  deep_ocean: [24, 58, 108],
  close_ocean: [36, 86, 146],
  shallow_waters: [66, 134, 186],
  pit_deep_ocean: [20, 48, 92],
  pit_close_ocean: [32, 74, 128],
  pit_shallow_waters: [56, 118, 166],
  sand: [232, 212, 144],
  soil_low: [146, 102, 66],
  soil_high: [122, 84, 52],
  hills: [118, 122, 128],
  mountains: [92, 96, 104],
  summit: [222, 230, 238],
  lava0: [248, 112, 28],
  lava1: [252, 144, 38],
  lava2: [255, 178, 56],
  lava3: [255, 214, 92],
}

// Insertion order matters: unknown tiles fall back to the first key they contain
export const OVERLAY_COLORS: Record<string, RGB> = {
  grass_low: [116, 178, 72],
  grass_high: [86, 148, 54],
  savanna_low: [196, 176, 82],
  savanna_high: [176, 150, 62],
  jungle_low: [48, 134, 62],
  jungle_high: [32, 106, 48],
  desert_low: [228, 198, 126],
  desert_high: [212, 176, 104],
  permafrost_low: [192, 218, 232],
  permafrost_high: [168, 200, 220],
  swamp_low: [82, 106, 74],
  swamp_high: [64, 86, 62],
  enchanted_low: [120, 208, 152],
  enchanted_high: [88, 184, 132],
  corrupted_low: [92, 74, 112],
  corrupted_high: [72, 54, 92],
  infernal_low: [148, 52, 42],
  infernal_high: [118, 36, 30],
  candy_low: [236, 148, 192],
  candy_high: [216, 118, 168],
  crystal_low: [126, 214, 224],
  crystal_high: [94, 188, 206],
  maple_low: [208, 116, 52],
  maple_high: [184, 86, 38],
  birch_low: [152, 196, 94],
  birch_high: [126, 172, 74],
  flower_low: [140, 192, 88],
  flower_high: [118, 168, 72],
  clover_low: [86, 168, 78],
  clover_high: [66, 142, 62],
  garlic_low: [176, 166, 124],
  garlic_high: [152, 142, 104],
  celestial_low: [148, 142, 218],
  celestial_high: [118, 110, 194],
  mushroom_low: [146, 124, 152],
  mushroom_high: [120, 96, 128],
  wasteland_low: [128, 134, 96],
  wasteland_high: [104, 112, 78],
  lemon_low: [182, 206, 86],
  lemon_high: [158, 182, 66],
  rocklands_low: [132, 126, 118],
  rocklands_high: [108, 102, 94],
  paradox_low: [136, 92, 178],
  paradox_high: [106, 68, 148],
  road: [168, 154, 130],
  field: [204, 178, 86],
}

export const KINGDOM_PALETTE: readonly RGB[] = [
  [235, 77, 75],
  [56, 173, 169],
  [246, 185, 59],
  [74, 105, 189],
  [120, 224, 143],
  [229, 142, 38],
  [183, 21, 64],
  [106, 137, 204],
  [248, 194, 145],
  [96, 163, 188],
  [229, 80, 57],
  [155, 89, 182],
  [46, 204, 113],
  [241, 196, 15],
  [230, 126, 34],
  [26, 188, 156],
]

const UNKNOWN: RGB = [110, 110, 110]

export function tileColor(tileName: string): RGB {
  if (tileName in TILE_COLORS) return TILE_COLORS[tileName]
  const colon = tileName.indexOf(':')
  if (colon >= 0) {
    const base = tileName.slice(0, colon)
    const overlay = tileName.slice(colon + 1)
    if (overlay in OVERLAY_COLORS) return OVERLAY_COLORS[overlay]
    if (base in TILE_COLORS) return TILE_COLORS[base]
  }
  for (const key of Object.keys(OVERLAY_COLORS)) {
    if (tileName.includes(key)) return OVERLAY_COLORS[key]
  }
  return UNKNOWN
}

function blendInto(buf: Uint8Array, pos: number, overlay: RGB, alpha: number): void {
  const inv = 1.0 - alpha
  buf[pos] = Math.trunc(buf[pos] * inv + overlay[0] * alpha)
  buf[pos + 1] = Math.trunc(buf[pos + 1] * inv + overlay[1] * alpha)
  buf[pos + 2] = Math.trunc(buf[pos + 2] * inv + overlay[2] * alpha)
}

export interface RenderOptions {
  showKingdoms?: boolean
  showBuildings?: boolean
  /** Integer upscale factor (nearest neighbour) */
  scale?: number
  /** Reuse an already decoded grid (the editor keeps one) */
  grid?: TileGrid
}

export interface RgbImage {
  width: number
  height: number
  /** RGB24, rows top to bottom */
  rgb: Uint8Array
}

const BUILDING_SKIP = new Set(['wheat', 'tree', 'fruit_bush', 'mineral_stone', 'mineral_ore'])
const BUILDING_MARKS = ['house', 'hall', 'barracks', 'tower', 'dock', 'watch_tower', 'temple']

/** Studio map render (same pixels as render_map_png_bytes). y = 0 is drawn at the bottom. */
export function renderMapRgb(data: SaveData, opts: RenderOptions = {}): RgbImage {
  const showKingdoms = opts.showKingdoms ?? true
  const showBuildings = opts.showBuildings ?? true
  const scale = Math.max(1, Math.trunc(opts.scale ?? 1))
  const grid = opts.grid ?? decodeTiles(data)
  const { width, height } = grid
  if (width === 0 || height === 0) throw new Error('Cannot render empty map')

  const paletteColors = grid.palette.map(tileColor)
  const buf = new Uint8Array(width * height * 3)
  const cells = grid.cells
  for (let y = 0; y < height; y++) {
    const rowOffset = (height - 1 - y) * width * 3
    const src = y * width
    for (let x = 0; x < width; x++) {
      const c = paletteColors[cells[src + x]]
      const pos = rowOffset + x * 3
      buf[pos] = c[0]
      buf[pos + 1] = c[1]
      buf[pos + 2] = c[2]
    }
  }

  for (const idx of data.frozen_tiles ?? []) {
    const [fy, fx] = pyDivmod(idx, width)
    if (fy >= 0 && fy < height && fx >= 0 && fx < width) blendInto(buf, ((height - 1 - fy) * width + fx) * 3, [220, 240, 255], 0.45)
  }
  for (const idx of data.fire ?? []) {
    const [fy, fx] = pyDivmod(idx, width)
    if (fy >= 0 && fy < height && fx >= 0 && fx < width) {
      const pos = ((height - 1 - fy) * width + fx) * 3
      buf[pos] = 255
      buf[pos + 1] = 110
      buf[pos + 2] = 20
    }
  }

  if (showKingdoms) {
    const kingdomColors = new Map<number, RGB>()
    ;(data.kingdoms ?? []).forEach((k, i) => {
      const cid = pyInt('color_id' in k ? k.color_id : i)
      const n = KINGDOM_PALETTE.length
      kingdomColors.set(k.id as number, KINGDOM_PALETTE[((cid % n) + n) % n])
    })
    const zoneOwner = new Map<string, number>()
    for (const city of data.cities ?? []) {
      const kid = 'kingdomID' in city ? (city.kingdomID as number) : -1
      if (!kingdomColors.has(kid)) continue
      for (const z of city.zones ?? []) zoneOwner.set(`${pyInt(z.x ?? 0)},${pyInt(z.y ?? 0)}`, kid)
    }
    for (const [key, kid] of zoneOwner) {
      const comma = key.indexOf(',')
      const zx = Number(key.slice(0, comma))
      const zy = Number(key.slice(comma + 1))
      const col = kingdomColors.get(kid)!
      const nTop = zoneOwner.get(`${zx},${zy + 1}`) !== kid
      const nBot = zoneOwner.get(`${zx},${zy - 1}`) !== kid
      const nLeft = zoneOwner.get(`${zx - 1},${zy}`) !== kid
      const nRight = zoneOwner.get(`${zx + 1},${zy}`) !== kid
      const x0 = zx * ZONE_SIZE
      const y0 = zy * ZONE_SIZE
      for (let dy = 0; dy < ZONE_SIZE; dy++) {
        const ty = y0 + dy
        if (!(ty >= 0 && ty < height)) continue
        const imgY = height - 1 - ty
        const isYBorder = (dy === 0 && nBot) || (dy === ZONE_SIZE - 1 && nTop)
        for (let dx = 0; dx < ZONE_SIZE; dx++) {
          const tx = x0 + dx
          if (!(tx >= 0 && tx < width)) continue
          const isXBorder = (dx === 0 && nLeft) || (dx === ZONE_SIZE - 1 && nRight)
          blendInto(buf, (imgY * width + tx) * 3, col, isXBorder || isYBorder ? 0.78 : 0.22)
        }
      }
    }
  }

  if (showBuildings) {
    for (const bld of data.buildings ?? []) {
      const asset = String(bld.asset_id ?? '')
      if (BUILDING_SKIP.has(asset)) continue
      if (BUILDING_MARKS.some(m => asset.includes(m))) {
        const bx = pyInt(bld.mainX ?? 0)
        const by = pyInt(bld.mainY ?? 0)
        if (bx >= 0 && bx < width && by >= 0 && by < height) blendInto(buf, ((height - 1 - by) * width + bx) * 3, [255, 245, 220], 0.55)
      }
    }
  }

  if (scale > 1) return { width: width * scale, height: height * scale, rgb: upscale(buf, width, height, 3, scale) }
  return { width, height, rgb: buf }
}

function upscale(buf: Uint8Array, width: number, height: number, ch: number, scale: number): Uint8Array {
  const sw = width * scale
  const out = new Uint8Array(sw * height * scale * ch)
  for (let sy = 0; sy < height * scale; sy++) {
    const srcRow = Math.floor(sy / scale) * width * ch
    const dstRow = sy * sw * ch
    for (let sx = 0; sx < sw; sx++) {
      const sp = srcRow + Math.floor(sx / scale) * ch
      const dp = dstRow + sx * ch
      for (let c = 0; c < ch; c++) out[dp + c] = buf[sp + c]
    }
  }
  return out
}

/** Studio map render as PNG bytes */
export function renderMapPng(data: SaveData, opts: RenderOptions = {}): Buffer {
  const img = renderMapRgb(data, opts)
  return encodePng(img.rgb, img.width, img.height, 3)
}

// ── Game-style previews (preview.png / preview_small.png) ───────────────────────────────────
//
// The game's preview.png is its world texture: RGBA, one pixel per tile, y = 0 at the bottom.
// These colors were measured from the game's own previews (most common pixel per tile type).
// The game redraws both previews the next time it saves the world, so close is good enough.

export const GAME_BASE_COLORS: Record<string, RGB> = {
  deep_ocean: [51, 112, 204],
  close_ocean: [64, 132, 226],
  shallow_waters: [85, 174, 240],
  pit_deep_ocean: [137, 137, 137],
  pit_close_ocean: [160, 160, 160],
  pit_shallow_waters: [193, 193, 193],
  sand: [247, 232, 152],
  soil_low: [226, 147, 75],
  soil_high: [182, 111, 58],
  hills: [91, 94, 92],
  mountains: [65, 69, 69],
  summit: [252, 253, 253],
  lava0: [246, 45, 20],
  lava1: [255, 103, 0],
  lava2: [255, 172, 0],
  lava3: [255, 222, 0],
}

export const GAME_OVERLAY_COLORS: Record<string, RGB> = {
  road: [193, 153, 124],
  field: [168, 102, 58],
  wall_order: [161, 177, 162],
  wall_iron: [89, 125, 148],
  birch_high: [118, 172, 43],
  birch_low: [147, 207, 58],
  candy_high: [251, 135, 164],
  candy_low: [255, 150, 176],
  celestial_high: [198, 131, 234],
  celestial_low: [181, 115, 218],
  clover_high: [62, 140, 123],
  clover_low: [73, 171, 135],
  corrupted_low: [111, 85, 108],
  crystal_high: [95, 214, 203],
  crystal_low: [104, 234, 222],
  desert_high: [225, 186, 90],
  desert_low: [232, 199, 110],
  enchanted_high: [118, 177, 83],
  enchanted_low: [140, 220, 106],
  flower_high: [57, 163, 52],
  flower_low: [84, 204, 58],
  garlic_high: [140, 142, 101],
  garlic_low: [172, 169, 121],
  grass_high: [95, 131, 60],
  grass_low: [126, 175, 70],
  infernal_high: [104, 55, 45],
  infernal_low: [156, 54, 38],
  jungle_high: [31, 112, 32],
  jungle_low: [70, 160, 82],
  lemon_low: [209, 231, 113],
  maple_high: [167, 89, 36],
  maple_low: [181, 127, 34],
  mushroom_high: [85, 99, 56],
  mushroom_low: [103, 118, 66],
  permafrost_high: [180, 207, 229],
  permafrost_low: [153, 188, 219],
  rocklands_low: [141, 141, 141],
  savanna_high: [207, 147, 27],
  savanna_low: [240, 177, 33],
  swamp_high: [69, 62, 52],
  swamp_low: [77, 72, 62],
  wasteland_high: [108, 119, 89],
  wasteland_low: [132, 147, 113],
}

export function gameTileColor(tileName: string): RGB {
  const colon = tileName.indexOf(':')
  if (colon >= 0) {
    const overlay = tileName.slice(colon + 1)
    if (overlay in GAME_OVERLAY_COLORS) return GAME_OVERLAY_COLORS[overlay]
  } else if (tileName in GAME_BASE_COLORS) return GAME_BASE_COLORS[tileName]
  return tileColor(tileName)
}

const FROZEN_WATER: RGB = [167, 214, 244]
const FROZEN_HIGH: RGB = [211, 228, 227]
const FROZEN_LOW: RGB = [186, 213, 211]

export function isWaterTile(name: string): boolean {
  return name.includes('ocean') || name.includes('water')
}

export interface RgbaImage {
  width: number
  height: number
  /** RGBA, rows top to bottom */
  rgba: Uint8Array
}

/** Game-style preview.png pixels: RGBA, one pixel per tile */
export function renderGamePreview(data: SaveData, grid: TileGrid = decodeTiles(data)): RgbaImage {
  const { width, height, cells } = grid
  const colors = grid.palette.map(gameTileColor)
  const frozenColors = grid.palette.map(n => (isWaterTile(n) ? FROZEN_WATER : n.startsWith('soil_high') || n.startsWith('hills') || n.startsWith('mountains') ? FROZEN_HIGH : FROZEN_LOW))
  const out = new Uint8Array(width * height * 4)
  for (let y = 0; y < height; y++) {
    const row = (height - 1 - y) * width * 4
    for (let x = 0; x < width; x++) {
      const c = colors[cells[y * width + x]]
      const p = row + x * 4
      out[p] = c[0]
      out[p + 1] = c[1]
      out[p + 2] = c[2]
      out[p + 3] = 255
    }
  }
  const put = (idx: number, pick: (cell: number) => RGB) => {
    if (!Number.isInteger(idx) || idx < 0 || idx >= width * height) return
    const y = Math.floor(idx / width)
    const x = idx - y * width
    const c = pick(cells[idx])
    const p = ((height - 1 - y) * width + x) * 4
    out[p] = c[0]
    out[p + 1] = c[1]
    out[p + 2] = c[2]
  }
  for (const idx of data.frozen_tiles ?? []) put(idx, cell => frozenColors[cell])
  for (const idx of data.fire ?? []) put(idx, () => [255, 110, 20])
  return { width, height, rgba: out }
}

/** Box-filter an RGBA image down to size x size (the game's preview_small.png is 32x32) */
export function downscaleRgba(img: RgbaImage, size = 32): RgbaImage {
  const out = new Uint8Array(size * size * 4)
  for (let ty = 0; ty < size; ty++) {
    const y0 = Math.floor((ty * img.height) / size)
    const y1 = Math.max(y0 + 1, Math.floor(((ty + 1) * img.height) / size))
    for (let tx = 0; tx < size; tx++) {
      const x0 = Math.floor((tx * img.width) / size)
      const x1 = Math.max(x0 + 1, Math.floor(((tx + 1) * img.width) / size))
      const sum = [0, 0, 0, 0]
      let n = 0
      for (let y = y0; y < y1 && y < img.height; y++) {
        for (let x = x0; x < x1 && x < img.width; x++) {
          const p = (y * img.width + x) * 4
          for (let c = 0; c < 4; c++) sum[c] += img.rgba[p + c]
          n++
        }
      }
      const q = (ty * size + tx) * 4
      for (let c = 0; c < 4; c++) out[q + c] = n ? Math.round(sum[c] / n) : 0
    }
  }
  return { width: size, height: size, rgba: out }
}

/** preview.png + preview_small.png bytes for a save slot */
export function renderSlotPreviews(data: SaveData, grid?: TileGrid): { preview: Buffer; previewSmall: Buffer } {
  const big = renderGamePreview(data, grid)
  const small = downscaleRgba(big, 32)
  return {
    preview: encodePng(big.rgba, big.width, big.height, 4),
    previewSmall: encodePng(small.rgba, small.width, small.height, 4),
  }
}

