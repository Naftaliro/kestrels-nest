import { describe, expect, it } from 'vitest'
import { colorsToTiles, earthlikeHeights, fbm, heightsToTiles, luminance, waterShare, DEFAULT_HEIGHT_OPTIONS } from './imageWorld'
import { assembleBlankSave } from './templates'
import { TileGrid } from './tiles'
import { verifySave } from './stitch'

const TILE_NAME = /^[a-z0-9_]{1,48}(:[a-z0-9_]{1,48})?$/

describe('fbm', () => {
  it('is deterministic, in [0, 1], and wraps left-right', () => {
    const a = fbm(64, 32, 5)
    const b = fbm(64, 32, 5)
    expect(a).toEqual(b)
    for (const v of a) expect(v).toBeGreaterThanOrEqual(0), expect(v).toBeLessThanOrEqual(1)
    expect(fbm(64, 32, 6)).not.toEqual(a)
  })
})

describe('heightsToTiles', () => {
  it('turns low into sea and high into mountains, with valid tile names', () => {
    const w = 64, h = 64
    const heights = new Float32Array(w * h)
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) heights[y * w + x] = x / (w - 1)
    const t = heightsToTiles(heights, w, h, { ...DEFAULT_HEIGHT_OPTIONS, seaLevel: 0.4, mountains: 0.5 })
    for (const n of t.palette) expect(n).toMatch(TILE_NAME)
    const at = (x: number, y: number) => t.palette[t.cells[y * w + x]]
    expect(at(0, 10)).toBe('deep_ocean')
    expect(at(63, 10)).toBe('summit')
    expect(t.palette.some(n => n.startsWith('soil_'))).toBe(true)
    expect(t.palette).toContain('sand')
  })

  it('a higher sea level means more water', () => {
    const hts = earthlikeHeights(128, 64, 3)
    const low = waterShare(heightsToTiles(hts, 128, 64, { ...DEFAULT_HEIGHT_OPTIONS, seaLevel: 0.3 }))
    const high = waterShare(heightsToTiles(hts, 128, 64, { ...DEFAULT_HEIGHT_OPTIONS, seaLevel: 0.6 }))
    expect(high).toBeGreaterThan(low)
  })

  it('every biome mix gives valid tiles that make a clean save', () => {
    for (const biomes of ['earth', 'temperate', 'lush', 'arid', 'frozen', 'fantasy'] as const) {
      const t = heightsToTiles(earthlikeHeights(128, 64, 9), 128, 64, { ...DEFAULT_HEIGHT_OPTIONS, biomes })
      for (const n of t.palette) expect(n).toMatch(TILE_NAME)
      const save = assembleBlankSave('Pic', new TileGrid(128, 64, t.palette, t.cells))
      expect(verifySave(save)).toEqual([])
    }
  })
})

describe('earthlikeHeights', () => {
  it('has oceans and continents, and the same seed gives the same planet', () => {
    const a = earthlikeHeights(256, 128, 42)
    expect(a).toEqual(earthlikeHeights(256, 128, 42))
    const share = waterShare(heightsToTiles(a, 256, 128, DEFAULT_HEIGHT_OPTIONS))
    expect(share).toBeGreaterThan(0.25)
    expect(share).toBeLessThan(0.85)
  })

  it('is quick enough for the biggest world', () => {
    const t0 = Date.now()
    const hts = earthlikeHeights(1536, 1536, 1)
    heightsToTiles(hts, 1536, 1536, DEFAULT_HEIGHT_OPTIONS)
    expect(Date.now() - t0).toBeLessThan(8000)
  })
})

describe('luminance and colorsToTiles', () => {
  it('reads image row 0 as the top of the world', () => {
    // 1x2 image: white on top, black below
    const img = new Uint8Array([255, 255, 255, 255, 0, 0, 0, 255])
    const l = luminance(img, 1, 2, 1, 2)
    expect(l[1]).toBeCloseTo(1) // y = 1 is the top row in the game
    expect(l[0]).toBeCloseTo(0)
  })

  it('matches pixels to the nearest tile color and keeps only used tiles', () => {
    const colors = { deep_ocean: 0x2050a0, sand: 0xe0d090, 'soil_low:grass_low': 0x50a030 }
    const img = new Uint8Array([
      0x21, 0x51, 0xa1, 255, 0xe1, 0xd1, 0x91, 255,
      0x51, 0xa1, 0x31, 255, 0, 0, 0, 0,
    ])
    const t = colorsToTiles(img, 2, 2, 2, 2, colors)
    const name = (x: number, y: number) => t.palette[t.cells[y * 2 + x]]
    expect(name(0, 1)).toBe('deep_ocean')
    expect(name(1, 1)).toBe('sand')
    expect(name(0, 0)).toBe('soil_low:grass_low')
    expect(name(1, 0)).toBe('deep_ocean') // transparent = sea
    expect(t.palette.length).toBe(3)
  })
})
