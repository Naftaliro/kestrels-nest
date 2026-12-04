// Worlds from pictures: a grayscale heightmap (or any photo, read as brightness), a "color map"
// painted in WorldBox's own tile colors, or a procedural Earth-like planet. Pure (no Node, no
// Electron): the Map Editor page runs it for the live preview, the main process re-checks the
// result like any painted grid.
//
// The Earth-like planet is generated here from noise. No real-world map data is bundled.

export interface TileCells {
  width: number
  height: number
  palette: string[]
  /** palette index per tile, row-major, y = 0 at the BOTTOM like the game */
  cells: Uint16Array
}

/** How the land gets its biomes */
export type BiomeMix = 'earth' | 'temperate' | 'lush' | 'arid' | 'frozen' | 'fantasy'

export interface HeightOptions {
  /** 0..1: share of the height range under water. 0.5 is about half sea */
  seaLevel: number
  /** 0..1: how much of the land becomes hills and mountains */
  mountains: number
  biomes: BiomeMix
  seed: number
}

export const DEFAULT_HEIGHT_OPTIONS: HeightOptions = { seaLevel: 0.45, mountains: 0.35, biomes: 'earth', seed: 1 }

// ── Noise ───────────────────────────────────────────────────────────────────────────────────

function mulberry(seed: number): () => number {
  let a = seed >>> 0 || 0x2545f491
  return () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

/** Smooth value noise in [0, 1], `octaves` layers, wrapping horizontally (planets go round) */
export function fbm(width: number, height: number, seed: number, baseCells = 6, octaves = 5): Float32Array {
  const out = new Float32Array(width * height)
  let amp = 1
  let total = 0
  for (let o = 0; o < octaves; o++) {
    const cellsX = baseCells << o
    const cellsY = Math.max(1, Math.round((cellsX * height) / width))
    const rand = mulberry(seed * 131 + o * 977 + 17)
    const lattice = new Float32Array((cellsX + 1) * (cellsY + 1))
    for (let i = 0; i < lattice.length; i++) lattice[i] = rand()
    // wrap the last column onto the first
    for (let y = 0; y <= cellsY; y++) lattice[y * (cellsX + 1) + cellsX] = lattice[y * (cellsX + 1)]
    for (let y = 0; y < height; y++) {
      const fy = (y / height) * cellsY
      const y0 = Math.floor(fy)
      const ty = smooth(fy - y0)
      const y1 = Math.min(cellsY, y0 + 1)
      for (let x = 0; x < width; x++) {
        const fx = (x / width) * cellsX
        const x0 = Math.floor(fx)
        const tx = smooth(fx - x0)
        const x1 = x0 + 1
        const a = lattice[y0 * (cellsX + 1) + x0]
        const b = lattice[y0 * (cellsX + 1) + x1]
        const c = lattice[y1 * (cellsX + 1) + x0]
        const d = lattice[y1 * (cellsX + 1) + x1]
        out[y * width + x] += amp * (a + (b - a) * tx + (c - a) * ty + (a - b - c + d) * tx * ty)
      }
    }
    total += amp
    amp *= 0.5
  }
  for (let i = 0; i < out.length; i++) out[i] /= total
  return out
}

const smooth = (t: number) => t * t * (3 - 2 * t)

/**
 * An Earth-like planet's heights in [0, 1]: a handful of continents of different sizes, ocean
 * between them, polar seas, mountain ridges. Same seed, same planet.
 */
export function earthlikeHeights(width: number, height: number, seed: number): Float32Array {
  const rand = mulberry(seed * 7919 + 3)
  const base = fbm(width, height, seed, 4, 6)
  const ridges = fbm(width, height, seed + 1, 10, 3)
  const n = 5 + Math.floor(rand() * 3)
  const blobs: { x: number; y: number; rx: number; ry: number; w: number }[] = []
  for (let i = 0; i < n; i++) {
    const big = i < 2
    blobs.push({
      x: rand(),
      y: 0.2 + rand() * 0.6,
      rx: (big ? 0.16 : 0.07) + rand() * (big ? 0.1 : 0.08),
      ry: (big ? 0.2 : 0.08) + rand() * (big ? 0.14 : 0.1),
      w: big ? 1 : 0.7 + rand() * 0.3,
    })
  }
  const out = new Float32Array(width * height)
  for (let y = 0; y < height; y++) {
    const v = y / (height - 1 || 1)
    const pole = Math.max(0, Math.abs(v - 0.5) * 2 - 0.82) * 2.2
    for (let x = 0; x < width; x++) {
      const u = x / width
      let land = 0
      for (const b of blobs) {
        let dx = Math.abs(u - b.x)
        if (dx > 0.5) dx = 1 - dx // wraps round
        const d = Math.hypot(dx / b.rx, (v - b.y) / b.ry)
        land = Math.max(land, (1 - d) * b.w)
      }
      const i = y * width + x
      const r = 1 - Math.abs(ridges[i] * 2 - 1)
      let h = 0.32 + land * 0.42 + (base[i] - 0.5) * 0.55 + Math.max(0, land) * r * r * 0.25 - pole
      out[i] = Math.max(0, Math.min(1, h))
    }
  }
  return out
}

// ── Heights to tiles ────────────────────────────────────────────────────────────────────────

/** Brightness 0..1 of an RGBA image (alpha 0 counts as sea), resampled to width x height. Image row 0 is the TOP. */
export function luminance(rgba: Uint8ClampedArray | Uint8Array, imgW: number, imgH: number, width: number, height: number): Float32Array {
  const out = new Float32Array(width * height)
  for (let y = 0; y < height; y++) {
    // game y = 0 is the bottom, image row 0 is the top
    const sy = Math.min(imgH - 1, Math.floor(((height - 1 - y) + 0.5) * imgH / height))
    for (let x = 0; x < width; x++) {
      const sx = Math.min(imgW - 1, Math.floor((x + 0.5) * imgW / width))
      const p = (sy * imgW + sx) * 4
      const a = rgba[p + 3] / 255
      out[y * width + x] = a * (0.2126 * rgba[p] + 0.7152 * rgba[p + 1] + 0.0722 * rgba[p + 2]) / 255
    }
  }
  return out
}

function biomeFor(mix: BiomeMix, lat: number, moist: number, odd: number): string {
  switch (mix) {
    case 'temperate':
      return moist > 0.62 ? 'maple' : moist > 0.45 ? 'grass' : moist > 0.33 ? 'birch' : 'flower'
    case 'lush':
      return moist > 0.6 ? 'jungle' : moist > 0.4 ? 'grass' : moist > 0.3 ? 'clover' : 'flower'
    case 'arid':
      return moist > 0.66 ? 'savanna' : moist > 0.4 ? 'desert' : moist > 0.28 ? 'wasteland' : 'rocklands'
    case 'frozen':
      return lat < 0.3 && moist > 0.55 ? 'birch' : moist > 0.7 ? 'grass' : 'permafrost'
    case 'fantasy': {
      const pick = ['enchanted', 'crystal', 'candy', 'mushroom', 'celestial', 'flower', 'lemon', 'garlic']
      return moist > 0.82 ? 'corrupted' : moist < 0.16 ? 'infernal' : pick[Math.floor(odd * pick.length) % pick.length]
    }
    case 'earth':
    default:
      // lat: 0 at the equator, 1 at the poles
      if (lat > 0.86) return 'permafrost'
      if (lat > 0.7) return moist > 0.5 ? 'birch' : 'permafrost'
      if (lat < 0.16) return moist > 0.48 ? 'jungle' : 'savanna'
      if (lat < 0.34) return moist < 0.42 ? 'desert' : moist < 0.52 ? 'savanna' : 'grass'
      return moist > 0.62 ? 'maple' : moist > 0.42 ? 'grass' : moist > 0.34 ? 'flower' : 'savanna'
  }
}

/** Heights in [0, 1] -> tiles. Water depth, beaches, two soil heights with biomes, hills, mountains and summits. */
export function heightsToTiles(heights: Float32Array, width: number, height: number, opts: HeightOptions): TileCells {
  if (heights.length !== width * height) throw new Error('heights size mismatch')
  const sea = clamp01(opts.seaLevel)
  const mtn = clamp01(opts.mountains)
  // land thresholds as shares of the land range above sea level
  const landSpan = Math.max(1e-6, 1 - sea)
  const beach = sea + landSpan * 0.03
  const highSoil = sea + landSpan * (0.55 - mtn * 0.25)
  const hills = sea + landSpan * (1 - mtn * 0.55)
  const mountains = sea + landSpan * (1 - mtn * 0.3)
  const summit = sea + landSpan * (1 - mtn * 0.1)
  const moist = fbm(width, height, opts.seed + 101, 5, 4)
  const odd = fbm(width, height, opts.seed + 202, 3, 2)

  const palette: string[] = []
  const index = new Map<string, number>()
  const id = (name: string) => {
    let i = index.get(name)
    if (i === undefined) { i = palette.length; palette.push(name); index.set(name, i) }
    return i
  }
  const cells = new Uint16Array(width * height)
  for (let y = 0; y < height; y++) {
    const lat = Math.abs((y + 0.5) / height - 0.5) * 2
    for (let x = 0; x < width; x++) {
      const i = y * width + x
      const h = heights[i]
      let t: string
      if (h < sea) {
        const depth = (sea - h) / Math.max(1e-6, sea)
        t = depth > 0.35 ? 'deep_ocean' : depth > 0.1 ? 'close_ocean' : 'shallow_waters'
      } else if (h < beach) t = 'sand'
      else if (mtn > 0 && h >= summit) t = 'summit'
      else if (mtn > 0 && h >= mountains) t = 'mountains'
      else if (mtn > 0 && h >= hills) t = 'hills'
      else {
        const hi = h >= highSoil
        const b = biomeFor(opts.biomes, lat, moist[i], odd[i])
        t = `${hi ? 'soil_high' : 'soil_low'}:${b}_${hi ? 'high' : 'low'}`
      }
      cells[i] = id(t)
    }
  }
  return { width, height, palette, cells }
}

// ── Color maps ──────────────────────────────────────────────────────────────────────────────

/**
 * A picture painted in tile colors -> the nearest tile for every pixel. `tileColors` maps tile
 * names to 0xRRGGBB (the Map Editor's catalog colors).
 */
export function colorsToTiles(rgba: Uint8ClampedArray | Uint8Array, imgW: number, imgH: number, width: number, height: number, tileColors: Record<string, number>): TileCells {
  const names = Object.keys(tileColors)
  if (!names.length) throw new Error('No tile colors')
  const rs = names.map(n => (tileColors[n] >> 16) & 255)
  const gs = names.map(n => (tileColors[n] >> 8) & 255)
  const bs = names.map(n => tileColors[n] & 255)
  const deep = names.indexOf('deep_ocean')
  const cache = new Map<number, number>()
  const cells = new Uint16Array(width * height)
  for (let y = 0; y < height; y++) {
    const sy = Math.min(imgH - 1, Math.floor(((height - 1 - y) + 0.5) * imgH / height))
    for (let x = 0; x < width; x++) {
      const sx = Math.min(imgW - 1, Math.floor((x + 0.5) * imgW / width))
      const p = (sy * imgW + sx) * 4
      if (rgba[p + 3] < 128 && deep >= 0) { cells[y * width + x] = deep; continue }
      const key = (rgba[p] << 16) | (rgba[p + 1] << 8) | rgba[p + 2]
      let best = cache.get(key)
      if (best === undefined) {
        let bestD = Infinity
        best = 0
        for (let k = 0; k < names.length; k++) {
          // weighted RGB distance (closer to how eyes see it than plain RGB)
          const dr = rs[k] - rgba[p], dg = gs[k] - rgba[p + 1], db = bs[k] - rgba[p + 2]
          const d = 2 * dr * dr + 4 * dg * dg + 3 * db * db
          if (d < bestD) { bestD = d; best = k }
        }
        if (cache.size < 65536) cache.set(key, best)
      }
      cells[y * width + x] = best
    }
  }
  // only the names actually used
  const used = new Map<number, number>()
  const palette: string[] = []
  for (let i = 0; i < cells.length; i++) {
    let u = used.get(cells[i])
    if (u === undefined) { u = palette.length; palette.push(names[cells[i]]); used.set(cells[i], u) }
    cells[i] = u
  }
  return { width, height, palette, cells }
}

/** Share of water tiles, for the preview's caption */
export function waterShare(t: TileCells): number {
  const water = t.palette.map(n => n.includes('ocean') || n.includes('water'))
  let w = 0
  for (let i = 0; i < t.cells.length; i++) if (water[t.cells[i]]) w++
  return t.cells.length ? w / t.cells.length : 0
}

function clamp01(v: number): number {
  return Number.isFinite(v) ? Math.max(0, Math.min(1, v)) : 0.5
}
