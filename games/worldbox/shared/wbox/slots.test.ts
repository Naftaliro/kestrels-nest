import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import { readWboxFile, summarizeSave } from './io'
import { decodePng } from './png'
import { buildMapMeta, clearSlot, copySlot, listSaveSlots, listSnapshots, readSlot, restoreSnapshot, SLOT_FILES, slotFolderName, writeSlot } from './slots'
import { generateTemplateWorld } from './templates'
import type { SaveData } from './types'

const inputs = JSON.parse(readFileSync(join(__dirname, '__golden__', 'inputs.json'), 'utf8')) as { worlds: Record<string, SaveData> }

let root: string
let saves: string
let snaps: string

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'wbox-slots-'))
  saves = join(root, 'saves')
  snaps = join(root, 'snapshots')
  mkdirSync(saves)
})
afterEach(() => rmSync(root, { recursive: true, force: true }))

describe('slots', () => {
  it('rejects bad slot numbers (no path tricks)', () => {
    expect(() => slotFolderName(0)).toThrow()
    expect(() => slotFolderName(61)).toThrow()
    expect(() => slotFolderName(1.5)).toThrow()
    expect(slotFolderName(30)).toBe('save30')
  })

  it('lists empty and occupied slots', () => {
    expect(listSaveSlots(join(root, 'missing')).exists).toBe(false)
    const data = structuredClone(inputs.worlds.beta)
    writeSlot(saves, 3, data, { snapshotsRoot: snaps })
    mkdirSync(join(saves, 'save5'))
    writeFileSync(join(saves, 'save5', 'map.wbox'), 'x')
    const list = listSaveSlots(saves)
    expect(list.slots).toHaveLength(30)
    expect(list.slots[2]).toMatchObject({ slot: 3, occupied: true, name: 'Beta', size: '2x1', hasPreview: true, hasStats: false })
    expect(list.slots[4]).toMatchObject({ occupied: true, name: 'save5', metaProblem: 'map.meta is missing' })
    expect(list.slots[0].occupied).toBe(false)
  })

  it('writes map.wbox, map.meta and game-style previews', () => {
    const data = generateTemplateWorld('template:archipelago')
    const res = writeSlot(saves, 7, data, { snapshotsRoot: snaps, meta: { modsActive: ['NeoModLoader'], timestamp: 1795500000.5 } })
    expect(res.snapshot).toBeNull()
    const dir = join(saves, 'save7')
    expect(summarizeSave(readWboxFile(join(dir, SLOT_FILES.map)))).toEqual(summarizeSave(data))
    const meta = JSON.parse(readFileSync(join(dir, SLOT_FILES.meta), 'utf8'))
    expect(Object.keys(meta)).toEqual(['saveVersion', 'width', 'height', 'mapStats', 'modded', 'modsActive', 'timestamp'])
    expect(meta).toMatchObject({ saveVersion: 17, width: 4, height: 4, modded: true, modsActive: ['NeoModLoader'], timestamp: 1795500000.5 })
    const big = decodePng(readFileSync(join(dir, SLOT_FILES.preview)))
    const small = decodePng(readFileSync(join(dir, SLOT_FILES.previewSmall)))
    expect([big.width, big.height, big.channels]).toEqual([256, 256, 4])
    expect([small.width, small.height, small.channels]).toEqual([32, 32, 4])
    expect(readSlot(saves, 7).meta!.mapStats!.name).toBe('Template: Island Archipelago')
  })

  it('meta counts follow the game rules and omit zeros', () => {
    const d = structuredClone(inputs.worlds.alpha)
    const m = buildMapMeta(d, { timestamp: 1 })
    expect(m.units).toBe(d.actors_data!.length)
    expect(m.structures).toBe(d.buildings!.length)
    expect(m.buildings).toBe(d.buildings!.filter(b => (b.cityID ?? -1) > 0).length)
    expect(m.mobs).toBe(m.units! - m.population!)
    expect(m.equipment).toBe(d.items!.length)
    expect('favorites' in m).toBe(false)
    expect('modded' in m).toBe(false)
    expect(m.modsActive).toEqual([])
  })

  it('snapshots before overwriting, and restore is exact and undoable', () => {
    const a = structuredClone(inputs.worlds.alpha)
    const b = structuredClone(inputs.worlds.gamma)
    writeSlot(saves, 2, a, { snapshotsRoot: snaps })
    writeFileSync(join(saves, 'save2', SLOT_FILES.stats), 'fake sqlite')
    const firstWbox = readFileSync(join(saves, 'save2', SLOT_FILES.map))

    const res = writeSlot(saves, 2, b, { snapshotsRoot: snaps })
    expect(res.snapshot).not.toBeNull()
    expect(res.removedStats).toBe(true)
    expect(existsSync(join(saves, 'save2', SLOT_FILES.stats))).toBe(false)
    expect(readSlot(saves, 2).data.mapStats!.name).toBe('Gamma')

    // keep the stats db when writing an edited copy of the same world
    writeFileSync(join(saves, 'save2', SLOT_FILES.stats), 'fresh')
    writeSlot(saves, 2, b, { snapshotsRoot: snaps, statsDb: 'keep' })
    expect(readFileSync(join(saves, 'save2', SLOT_FILES.stats), 'utf8')).toBe('fresh')

    const snapsList = listSnapshots(snaps, 2)
    expect(snapsList).toHaveLength(2)
    const oldest = snapsList[snapsList.length - 1]
    expect(oldest.name).toBe('Alpha')
    expect(oldest.files.map(f => f.name).sort()).toContain(SLOT_FILES.stats)

    const before = restoreSnapshot(oldest, saves, snaps)
    expect(before).not.toBeNull()
    expect(readFileSync(join(saves, 'save2', SLOT_FILES.map))).toEqual(firstWbox)
    expect(readFileSync(join(saves, 'save2', SLOT_FILES.stats), 'utf8')).toBe('fake sqlite')
    // undo the restore
    restoreSnapshot(before!, saves, snaps)
    expect(readSlot(saves, 2).data.mapStats!.name).toBe('Gamma')
    expect(readFileSync(join(saves, 'save2', SLOT_FILES.stats), 'utf8')).toBe('fresh')
  })

  it('refuses a damaged snapshot', () => {
    writeSlot(saves, 1, structuredClone(inputs.worlds.alpha), { snapshotsRoot: snaps })
    writeSlot(saves, 1, structuredClone(inputs.worlds.beta), { snapshotsRoot: snaps })
    const [snap] = listSnapshots(snaps, 1)
    writeFileSync(join(snap.dir, SLOT_FILES.map), 'tampered')
    expect(() => restoreSnapshot(snap, saves, snaps)).toThrow(/damaged/)
    expect(readSlot(saves, 1).data.mapStats!.name).toBe('Beta')
  })

  it('copies and clears slots with snapshots', () => {
    writeSlot(saves, 1, structuredClone(inputs.worlds.alpha), { snapshotsRoot: snaps })
    writeSlot(saves, 4, structuredClone(inputs.worlds.beta), { snapshotsRoot: snaps })
    const res = copySlot(saves, 1, 4, snaps)
    expect(res.snapshot!.name).toBe('Beta')
    expect(readSlot(saves, 4).data.mapStats!.name).toBe('Alpha')
    expect(() => copySlot(saves, 9, 4, snaps)).toThrow(/empty/)
    const snap = clearSlot(saves, 4, snaps)
    expect(snap!.name).toBe('Alpha')
    expect(listSaveSlots(saves).slots[3].occupied).toBe(false)
  })

  it('writeSlot requires a snapshots folder', () => {
    expect(() => writeSlot(saves, 1, structuredClone(inputs.worlds.alpha), { snapshotsRoot: '' })).toThrow()
  })
})
