import { CHUNK_SIZE } from './constants'
import type { SaveData } from './types'

/**
 * The tile layer as a flat typed array: cells[y * width + x] is an index into `palette`.
 * y = 0 is the bottom row, like the game. The palette only ever grows while editing, so a cell
 * index stays valid (undo records rely on that); encodeTiles() drops unused entries.
 */
export class TileGrid {
  readonly width: number
  readonly height: number
  readonly palette: string[]
  readonly cells: Uint16Array
  private readonly lookup: Map<string, number>

  constructor(width: number, height: number, palette: string[] = [], cells?: Uint16Array) {
    this.width = width
    this.height = height
    this.palette = palette
    this.cells = cells ?? new Uint16Array(width * height)
    if (this.cells.length !== width * height) throw new Error('TileGrid cells length mismatch')
    this.lookup = new Map()
    palette.forEach((name, i) => {
      if (!this.lookup.has(name)) this.lookup.set(name, i)
    })
  }

  /** A grid filled with one tile */
  static filled(width: number, height: number, tile: string): TileGrid {
    return new TileGrid(width, height, [tile])
  }

  /** Palette index for a tile name, added if new */
  indexOf(name: string): number {
    let idx = this.lookup.get(name)
    if (idx === undefined) {
      idx = this.palette.length
      if (idx > 0xffff) throw new Error('Too many distinct tile types')
      this.palette.push(name)
      this.lookup.set(name, idx)
    }
    return idx
  }

  inBounds(x: number, y: number): boolean {
    return x >= 0 && y >= 0 && x < this.width && y < this.height
  }

  get(x: number, y: number): string {
    return this.palette[this.cells[y * this.width + x]]
  }

  set(x: number, y: number, name: string): void {
    this.cells[y * this.width + x] = this.indexOf(name)
  }

  getIndex(i: number): string {
    return this.palette[this.cells[i]]
  }

  clone(): TileGrid {
    return new TileGrid(this.width, this.height, [...this.palette], this.cells.slice())
  }

  /** Rows of tile names (y = 0 first), mainly for tests and small maps */
  toRows(): string[][] {
    const rows: string[][] = []
    for (let y = 0; y < this.height; y++) {
      const row: string[] = new Array(this.width)
      for (let x = 0; x < this.width; x++) row[x] = this.get(x, y)
      rows.push(row)
    }
    return rows
  }

  static fromRows(rows: string[][]): TileGrid {
    const height = rows.length
    const width = height ? rows[0].length : 0
    const grid = new TileGrid(width, height)
    for (let y = 0; y < height; y++) {
      if (rows[y].length !== width) throw new Error(`Row ${y} has ${rows[y].length} tiles, expected ${width}`)
      for (let x = 0; x < width; x++) grid.set(x, y, rows[y][x])
    }
    return grid
  }
}

/** Expand run-length encoded tileArray/tileAmounts into a TileGrid (same checks as decode_tiles) */
export function decodeTiles(data: SaveData): TileGrid {
  const widthTiles = Math.trunc(data.width) * CHUNK_SIZE
  const heightTiles = Math.trunc(data.height) * CHUNK_SIZE
  const palette = data.tileMap
  const tileArray = data.tileArray
  const tileAmounts = data.tileAmounts
  if (!Array.isArray(palette) || !Array.isArray(tileArray) || !Array.isArray(tileAmounts)) {
    throw new Error('Save has no tile data (tileMap/tileArray/tileAmounts)')
  }
  if (tileArray.length !== heightTiles || tileAmounts.length !== heightTiles) {
    throw new Error(`Tile row count mismatch: expected ${heightTiles}, got ${tileArray.length}/${tileAmounts.length}`)
  }
  const grid = new TileGrid(widthTiles, heightTiles, [...palette])
  const cells = grid.cells
  for (let y = 0; y < heightTiles; y++) {
    const vals = tileArray[y]
    const amts = tileAmounts[y]
    const n = Math.min(vals.length, amts.length) // Python zip() stops at the shorter list
    let x = 0
    const rowStart = y * widthTiles
    for (let i = 0; i < n; i++) {
      const v = vals[i]
      const count = amts[i]
      if (!(v >= 0 && v < palette.length)) throw new Error(`Row ${y}: palette index ${v} out of range`)
      if (count > 0) {
        if (x + count > widthTiles) throw new Error(`Row ${y} expanded past ${widthTiles} tiles`)
        cells.fill(v, rowStart + x, rowStart + x + count)
        x += count
      }
    }
    if (x !== widthTiles) throw new Error(`Row ${y} expanded to ${x} tiles, expected ${widthTiles}`)
  }
  return grid
}

export interface EncodedTiles {
  tileMap: string[]
  tileArray: number[][]
  tileAmounts: number[][]
}

/** Compress a TileGrid into (tileMap, tileArray, tileAmounts); palette in first-seen order like encode_tiles */
export function encodeTiles(grid: TileGrid): EncodedTiles {
  const remap = new Int32Array(grid.palette.length).fill(-1)
  const tileMap: string[] = []
  const tileArray: number[][] = []
  const tileAmounts: number[][] = []
  const { width, height, cells } = grid
  const idxOf = (src: number): number => {
    let v = remap[src]
    if (v < 0) {
      v = tileMap.length
      remap[src] = v
      tileMap.push(grid.palette[src])
    }
    return v
  }
  for (let y = 0; y < height; y++) {
    if (width === 0) {
      tileArray.push([])
      tileAmounts.push([])
      continue
    }
    const rowVals: number[] = []
    const rowAmts: number[] = []
    const base = y * width
    let cur = idxOf(cells[base])
    let count = 1
    for (let x = 1; x < width; x++) {
      const t = idxOf(cells[base + x])
      if (t === cur) count++
      else {
        rowVals.push(cur)
        rowAmts.push(count)
        cur = t
        count = 1
      }
    }
    rowVals.push(cur)
    rowAmts.push(count)
    tileArray.push(rowVals)
    tileAmounts.push(rowAmts)
  }
  return { tileMap, tileArray, tileAmounts }
}

/** Write a grid back into a save (tileMap/tileArray/tileAmounts). The grid must match the save size. */
export function applyTiles(data: SaveData, grid: TileGrid): void {
  if (grid.width !== data.width * CHUNK_SIZE || grid.height !== data.height * CHUNK_SIZE) {
    throw new Error(`Grid is ${grid.width}x${grid.height}, save is ${data.width * CHUNK_SIZE}x${data.height * CHUNK_SIZE} tiles`)
  }
  const enc = encodeTiles(grid)
  data.tileMap = enc.tileMap
  data.tileArray = enc.tileArray
  data.tileAmounts = enc.tileAmounts
}
