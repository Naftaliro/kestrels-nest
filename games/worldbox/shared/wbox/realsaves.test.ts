// Local-only checks against copies of real game saves. Skipped when the copies aren't there
// (CI, other machines). Point WBOX_REAL_SAVES at a folder of save<N>/ copies to use another set.
// Never point this at the game's own saves folder: the tests only read, but copies are safer.

import { describe, expect, it } from 'vitest'
import { execFileSync } from 'child_process'
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'fs'
import { inflateSync } from 'zlib'
import { tmpdir } from 'os'
import { join } from 'path'
import { commitTiles, endAllWars, paintBrush, removeKingdom, setWorldLaw, startWar } from './edit'
import { parseWbox, readWboxFile, serializeWbox, summarizeSave } from './io'
import { decodePng } from './png'
import { renderGamePreview, renderMapRgb } from './render'
import { buildMapMeta, readMeta } from './slots'
import { verifySave } from './stitch'
import { decodeTiles, encodeTiles } from './tiles'

const ROOT = process.env.WBOX_REAL_SAVES ?? ''
const slots = existsSync(ROOT)
  ? readdirSync(ROOT)
      .filter(n => /^save\d+$/.test(n) && existsSync(join(ROOT, n, 'map.wbox')))
      .sort((a, b) => Number(a.slice(4)) - Number(b.slice(4)))
  : []

// Same JSON the Python Studio would produce (for the summary parity check)
function pythonSummary(path: string): unknown | null {
  try {
    const out = execFileSync('python', ['-I', '-c', 'import sys, json; sys.path.insert(0, sys.argv[2]); from tools.wbox import load_wbox, summarize_save; print(json.dumps(summarize_save(load_wbox(sys.argv[1]))))', path, join(__dirname, '..', '..', '..')], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 })
    return JSON.parse(out)
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') return null // no python on this machine
    throw err
  }
}

// Integral floats print as 100.0 in Python and 100 in JS; compare as numbers
const norm = (v: unknown) => JSON.parse(JSON.stringify(v))

it.skipIf(slots.length > 0)('real save copies are not on this machine (skipped)', () => {})

describe.skipIf(!slots.length)('real save copies', () => {
  for (const slot of slots) {
    describe(slot, () => {
      const path = join(ROOT, slot, 'map.wbox')
      const raw = readFileSync(path)
      const data = parseWbox(raw)

      it('round-trips through serialize/parse unchanged', () => {
        const again = parseWbox(serializeWbox(data))
        expect(again).toEqual(data)
        // no integer in the file is too big for a JS number (would lose precision)
        const text = inflateSync(raw).toString('utf8')
        expect(text.match(/(?<![\d.])\d{16,}(?![\d.])/)).toBeNull()
      })

      it('tiles decode and re-encode to identical RLE', () => {
        const enc = encodeTiles(decodeTiles(data))
        expect(enc.tileArray).toEqual(data.tileArray)
        expect(enc.tileAmounts).toEqual(data.tileAmounts)
        expect(enc.tileMap).toEqual(data.tileMap)
      })

      it('summary matches the Python Studio', () => {
        const py = pythonSummary(path)
        if (py === null) return // python not available
        expect(norm(summarizeSave(data))).toEqual(norm(py))
      })

      it('renders', () => {
        const img = renderMapRgb(data, { scale: 1 })
        expect(img.width).toBe(data.width * 64)
        const prev = renderGamePreview(data)
        expect(prev.rgba.length).toBe(data.width * 64 * data.height * 64 * 4)
      })

      it('game-style preview is close to the game’s own preview.png', () => {
        const game = decodePng(readFileSync(join(ROOT, slot, 'preview.png')))
        if (game.channels !== 4 || game.width !== data.width * 64) return // not written by the game
        const ours = renderGamePreview(data)
        let close = 0
        const n = game.width * game.height
        for (let i = 0; i < n; i++) {
          const d = Math.abs(game.pixels[i * 4] - ours.rgba[i * 4]) + Math.abs(game.pixels[i * 4 + 1] - ours.rgba[i * 4 + 1]) + Math.abs(game.pixels[i * 4 + 2] - ours.rgba[i * 4 + 2])
          if (d < 30) close++
        }
        // Buildings, units and frost the game draws on top aren't reproduced; terrain should match
        expect(close / n).toBeGreaterThan(0.6)
      })

      it('map.meta counts match what the game wrote', () => {
        const metaPath = join(ROOT, slot, 'map.meta')
        const game = readMeta(metaPath)
        if (!game.modsActive || game.vegetation === undefined) return // not a full game-written meta
        const ours = buildMapMeta(data, { modsActive: game.modsActive, timestamp: game.timestamp })
        for (const key of ['cities', 'units', 'structures', 'vegetation', 'deaths', 'kingdoms', 'buildings', 'equipment', 'books', 'wars', 'alliances', 'families', 'clans', 'cultures', 'religions', 'languages', 'subspecies'] as const) {
          expect([key, ours[key] ?? 0]).toEqual([key, game[key] ?? 0])
        }
        expect(Math.abs((ours.population ?? 0) - (game.population ?? 0)) / Math.max(1, game.population ?? 0)).toBeLessThan(0.1)
        expect(ours.mapStats).toEqual(game.mapStats)
      })

      it('edits add no new verify problems', () => {
        const baseline = verifySave(data)
        const d = structuredClone(data)
        const grid = decodeTiles(d)
        const ch = paintBrush(grid, Math.floor(grid.width / 2), Math.floor(grid.height / 2), 12, 'soil_low:grass_low')
        commitTiles(d, grid, [ch])
        setWorldLaw(d, 'world_law_rebellions', false)
        endAllWars(d)
        const ks = (d.kingdoms ?? []).map(k => k.id!)
        if (ks.length >= 2) startWar(d, ks[0], ks[1])
        if (ks.length >= 3) removeKingdom(d, ks[2], { units: 'release' })
        if (ks.length >= 4) removeKingdom(d, ks[3], { units: 'delete' })
        const after = verifySave(d)
        expect(after.filter(e => !baseline.includes(e))).toEqual([])
        // and it still loads back
        const tmp = mkdtempSync(join(tmpdir(), 'wbox-real-'))
        try {
          const p = join(tmp, 'map.wbox')
          writeFileSync(p, serializeWbox(d))
          expect(summarizeSave(readWboxFile(p)).counts.kingdoms).toBe(Math.max(0, ks.length - (ks.length >= 4 ? 2 : ks.length >= 3 ? 1 : 0)))
        } finally {
          rmSync(tmp, { recursive: true, force: true })
        }
      })
    })
  }
})
