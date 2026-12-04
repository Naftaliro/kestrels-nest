// Parity with the Python implementation (tools/wbox). Goldens come from tools/make_goldens.py.

import { describe, expect, it } from 'vitest'
import { createHash } from 'crypto'
import { readFileSync } from 'fs'
import { join } from 'path'
import { PyRandom, pyRound } from './pycompat'
import { decodeTiles, encodeTiles } from './tiles'
import { summarizeSave } from './io'
import { renderMapRgb } from './render'
import { stitchWorlds, verifySave, type StitchOptions } from './stitch'
import { generateTemplateWorld, listTemplates } from './templates'
import type { SaveData } from './types'

const dir = join(__dirname, '__golden__')
const inputs = JSON.parse(readFileSync(join(dir, 'inputs.json'), 'utf8')) as { worlds: Record<string, SaveData>; broken: Record<string, SaveData> }
const golden = JSON.parse(readFileSync(join(dir, 'goldens.json'), 'utf8'))

const clone = <T>(v: T): T => structuredClone(v)

function tileHash(data: SaveData): string {
  const rows = decodeTiles(data).toRows()
  return createHash('sha256').update(rows.map(r => r.join(',')).join('\n'), 'utf8').digest('hex')
}

function pixelHash(data: SaveData, opts: Parameters<typeof renderMapRgb>[1] = {}) {
  const img = renderMapRgb(data, opts)
  return { width: img.width, height: img.height, sha256: createHash('sha256').update(img.rgb).digest('hex') }
}

// Same normalization as canon() in make_goldens.py: JSON round trip (undefined dropped, -0 -> 0)
const norm = (v: unknown) => JSON.parse(JSON.stringify(v))

function stripTiles(d: SaveData) {
  const { tileMap, tileArray, tileAmounts, ...rest } = d
  return rest
}

describe('PyRandom matches Python random.Random', () => {
  for (const [seed, exp] of Object.entries(golden.random) as [string, any][]) {
    it(`seed ${seed}`, () => {
      const r = new PyRandom(Number(seed))
      expect(Array.from({ length: 5 }, () => r.random())).toEqual(exp.random)
      expect(Array.from({ length: 8 }, () => r.randint(7, 15))).toEqual(exp.randint)
      expect(Array.from({ length: 3 }, () => r.uniform(-0.025, 0.025))).toEqual(exp.uniform)
      const lst = Array.from({ length: 20 }, (_, i) => i)
      r.shuffle(lst)
      expect(lst).toEqual(exp.shuffle)
      expect(Array.from({ length: 6 }, () => r.choice(['a', 'b', 'c']))).toEqual(exp.choice)
      expect(Array.from({ length: 3 }, () => r.getrandbits(32))).toEqual(exp.getrandbits32)
    })
  }
})

describe('pyRound matches Python round(x, 1)', () => {
  it('rounds the exact binary value, ties to even', () => {
    for (const [x, want] of golden.round as [number, number][]) expect(pyRound(x, 1)).toBe(want)
  })
})

describe('synthetic worlds', () => {
  for (const [key, exp] of Object.entries(golden.worlds) as [string, any][]) {
    describe(key, () => {
      const data = inputs.worlds[key]
      it('summary', () => expect(norm(summarizeSave(clone(data)))).toEqual(exp.summary))
      it('tiles decode', () => expect(tileHash(data)).toBe(exp.tile_hash))
      it('tiles re-encode to the same RLE', () => {
        const enc = encodeTiles(decodeTiles(data))
        expect(enc.tileMap).toEqual(data.tileMap)
        expect(enc.tileArray).toEqual(data.tileArray)
        expect(enc.tileAmounts).toEqual(data.tileAmounts)
      })
      it('verify', () => expect(verifySave(data)).toEqual(exp.verify))
      it('render pixels', () => {
        expect(pixelHash(data)).toEqual(exp.render.default)
        expect(pixelHash(data, { showKingdoms: false, showBuildings: false })).toEqual(exp.render.plain)
        expect(pixelHash(data, { scale: 2 })).toEqual(exp.render.scale2)
      })
    })
  }
})

describe('stitch', () => {
  for (const [name, exp] of Object.entries(golden.stitch) as [string, any][]) {
    it(name, () => {
      const worlds = (exp.worlds as string[]).map(k => clone(inputs.worlds[k]))
      const before = JSON.stringify(worlds)
      const merged = stitchWorlds(worlds, exp.options as StitchOptions)
      expect(JSON.stringify(worlds)).toBe(before) // inputs untouched
      const want = clone(exp.result)
      // Deliberate fix: the peace preset ends wars as Peace (3); Python used Attackers (1)
      if (exp.options.diplomacy_preset === 'peace') {
        // (no input war has winner 1, so every 1 in the golden came from the preset)
        for (const w of want.wars) if (w.winner === 1) w.winner = 3
      }
      expect(norm(stripTiles(merged))).toEqual(want)
      expect(merged.tileMap).toEqual(exp.tileMap)
      expect(tileHash(merged)).toBe(exp.tile_hash)
      expect(verifySave(merged)).toEqual(exp.verify)
      expect(norm(summarizeSave(merged))).toEqual(exp.summary)
    })
  }
})

describe('verifySave on broken saves', () => {
  for (const [name, errs] of Object.entries(golden.verify_broken) as [string, string[]][]) {
    it(name, () => expect(verifySave(inputs.broken[name])).toEqual(errs))
  }
})

describe('templates', () => {
  it('lists the same templates', () => {
    expect(listTemplates()).toEqual(Object.values(golden.templates).map((t: any) => t.meta))
  })
  for (const [id, exp] of Object.entries(golden.templates) as [string, any][]) {
    it(id, () => {
      const data = generateTemplateWorld(id)
      // Count differing tiles first so a libm last-bit difference shows up as a number, not a hash
      const want = decodeTiles({ ...data, tileMap: exp.tileMap, tileArray: exp.tileArray, tileAmounts: exp.tileAmounts })
      const got = decodeTiles(data)
      let diff = 0
      for (let i = 0; i < got.cells.length; i++) if (got.getIndex(i) !== want.getIndex(i)) diff++
      expect(diff).toBe(0)
      expect(data.tileMap).toEqual(exp.tileMap)
      expect(tileHash(data)).toBe(exp.tile_hash)
      expect(norm(summarizeSave(data))).toEqual(exp.summary)
      expect(pixelHash(data)).toEqual(exp.render)
    })
  }
})
