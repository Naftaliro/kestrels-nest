import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { createHash } from 'crypto'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, utimesSync, writeFileSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import { readWboxFile, restoreSnapshot, snapshotSlot, verifySave, writeSlot, type SaveData } from '../../shared/wbox'
import {
  applyEdits,
  chronicleFileName,
  chronicleFor,
  chronicleLineage,
  cleanEdits,
  cleanSlot,
  cleanSlotsSettings,
  deleteSnapshot,
  findSnapshot,
  likelyOpenSlot,
  listAutosaves,
  parseChronicle,
  pruneSnapshots,
  readChronicles,
  resolveSnapshotId,
  restoreAutosave,
  slotCards,
  snapshotEntries,
  snapshotUsage,
  worldIdOf,
  worldModel,
} from './slotsCore'
import { findColorLibrary } from './gameColors'

const inputs = JSON.parse(readFileSync(join(__dirname, '../../shared/wbox/__golden__/inputs.json'), 'utf8')) as { worlds: Record<string, SaveData> }
const world = (k = 'beta'): SaveData => structuredClone(inputs.worlds[k])
const sha = (p: string) => createHash('sha256').update(readFileSync(p)).digest('hex')

let root: string
let saves: string
let snaps: string
let autos: string

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'wb-slotscore-'))
  saves = join(root, 'saves')
  snaps = join(root, 'snapshots')
  autos = join(root, 'autosaves')
  mkdirSync(saves)
  mkdirSync(autos)
})
afterEach(() => rmSync(root, { recursive: true, force: true }))

describe('settings', () => {
  it('keeps only known fields, clamps retention', () => {
    expect(cleanSlotsSettings({ snapshotKeep: 1, other: 1 })).toEqual({ snapshotKeep: 3 })
    expect(cleanSlotsSettings({ snapshotKeep: 12.4 })).toEqual({ snapshotKeep: 12 })
    expect(cleanSlotsSettings({ snapshotKeep: 'x' })).toEqual({})
    expect(cleanSlotsSettings({ worldboxDataDir: '' })).toEqual({ worldboxDataDir: undefined })
    expect(cleanSlotsSettings(null)).toEqual({})
  })
  it('slot numbers are 1..30 only', () => {
    expect(cleanSlot(30)).toBe(30)
    for (const bad of [0, 31, 2.5, '3', null]) expect(() => cleanSlot(bad)).toThrow()
  })
})

describe('slot cards', () => {
  it('reads map.meta extras and profile bindings without opening map.wbox', () => {
    writeSlot(saves, 2, world(), { snapshotsRoot: snaps })
    const cards = slotCards(saves, { 'slot:save2': 'Modern Warfare' }, null)
    expect(cards).toHaveLength(30)
    const c = cards[1]
    expect(c.occupied).toBe(true)
    expect(c.kingdoms).toBe(3)
    expect(c.profile).toBe('Modern Warfare')
    expect(c.savedWhileRunning).toBeUndefined()
    expect(cards[0].occupied).toBe(false)
  })
  it('guesses the slot open in the game from saves made while it runs', () => {
    writeSlot(saves, 1, world(), { snapshotsRoot: snaps })
    writeSlot(saves, 4, world(), { snapshotsRoot: snaps })
    const old = new Date(Date.now() - 3600_000)
    utimesSync(join(saves, 'save1', 'map.wbox'), old, old)
    const since = Date.now() - 60_000
    const cards = slotCards(saves, {}, since)
    expect(cards[0].savedWhileRunning).toBeUndefined()
    expect(cards[3].savedWhileRunning).toBe(true)
    expect(likelyOpenSlot(cards)).toBe(4)
    expect(likelyOpenSlot(slotCards(saves, {}, null))).toBeNull()
  })
})

describe('autosaves', () => {
  function makeAutosave(id: string, data: SaveData) {
    const dir = join(autos, id)
    mkdirSync(dir)
    writeFileSync(join(dir, 'map.wbax'), JSON.stringify(data))
    writeFileSync(join(dir, 'map.meta'), JSON.stringify({ saveVersion: 17, width: data.width, height: data.height, mapStats: data.mapStats, population: 7, timestamp: Number(id) + 0.5 }))
    writeFileSync(join(dir, 'preview.png'), 'png')
    writeFileSync(join(dir, 'map_stats.s3db'), 'db')
  }
  it('lists newest first and ignores odd folders', () => {
    makeAutosave('1795650999', world())
    makeAutosave('1795765435', world('alpha'))
    mkdirSync(join(autos, 'not a save!'))
    const list = listAutosaves(autos)
    expect(list.map(a => a.id)).toEqual(['1795765435', '1795650999'])
    expect(list[0].population).toBe(7)
    expect(listAutosaves(join(root, 'nope'))).toEqual([])
  })
  it('restores into a slot as compressed map.wbox with its meta, previews and history, snapshotting first', () => {
    writeSlot(saves, 5, world('gamma'), { snapshotsRoot: snaps })
    writeFileSync(join(saves, 'save5', 'stray.txt'), 'x')
    makeAutosave('1795650999', world())
    const snap = restoreAutosave(autos, '1795650999', saves, 5, snaps)
    expect(snap?.reason).toMatch(/autosave/)
    const data = readWboxFile(join(saves, 'save5', 'map.wbox'))
    expect(data.mapStats?.name).toBe(world().mapStats?.name)
    expect(readFileSync(join(saves, 'save5', 'map.wbox'))[0]).toBe(0x78) // zlib header
    expect(readFileSync(join(saves, 'save5', 'map_stats.s3db'), 'utf8')).toBe('db')
    expect(existsSync(join(saves, 'save5', 'stray.txt'))).toBe(false)
    expect(() => restoreAutosave(autos, '../save5', saves, 5, snaps)).toThrow()
  })
})

describe('snapshots', () => {
  it('ids resolve only inside the snapshot folder', () => {
    writeSlot(saves, 3, world(), { snapshotsRoot: snaps })
    const s = snapshotSlot(saves, 3, snaps, 'test')!
    const [entry] = snapshotEntries(snaps, 3)
    expect(entry.id.startsWith('save3/')).toBe(true)
    expect(entry.bytes).toBeGreaterThan(0)
    expect(resolveSnapshotId(snaps, entry.id)).toBe(s.dir)
    for (const bad of ['../x', 'save3/../../etc', 'save3\\x', 'save3/a/b', 'C:/x', 5, null]) expect(resolveSnapshotId(snaps, bad)).toBeNull()
    expect(findSnapshot(snaps, entry.id)?.reason).toBe('test')
    expect(deleteSnapshot(snaps, entry.id)).toBe(true)
    expect(snapshotEntries(snaps, 3)).toEqual([])
  })
  it('prunes the oldest beyond the limit and adds up disk use', () => {
    writeSlot(saves, 1, world(), { snapshotsRoot: snaps })
    for (let i = 0; i < 5; i++) snapshotSlot(saves, 1, snaps, `n${i}`)
    expect(snapshotEntries(snaps, 1)).toHaveLength(5)
    expect(pruneSnapshots(snaps, 1, 3)).toBe(2)
    const left = snapshotEntries(snaps, 1)
    expect(left.map(e => e.reason)).toEqual(['n4', 'n3', 'n2'])
    const u = snapshotUsage(snaps)
    expect(u.count).toBe(3)
    expect(u.perSlot[1].count).toBe(3)
    expect(u.bytes).toBe(left.reduce((n, e) => n + e.bytes, 0))
  })
})

describe('edits', () => {
  it('rejects malformed edits from the window', () => {
    expect(() => cleanEdits('x')).toThrow()
    expect(() => cleanEdits([{ op: 'renameWorld', name: '' }])).toThrow()
    expect(() => cleanEdits([{ op: 'renameKingdom', id: -1, name: 'x' }])).toThrow()
    expect(() => cleanEdits([{ op: 'setLaw', law: '../x', enabled: true }])).toThrow()
    expect(() => cleanEdits([{ op: 'startWar', attacker: 1, defender: 1 }])).toThrow()
    expect(() => cleanEdits([{ op: 'nuke' }])).toThrow()
    expect(cleanEdits([{ op: 'endAllWars', extra: 1 }])).toEqual([{ op: 'endAllWars' }])
  })
  it('applies a staged batch and leaves the save valid', () => {
    const data = world()
    const edits = cleanEdits([
      { op: 'renameWorld', name: 'New Name' },
      { op: 'renameKingdom', id: 2, name: 'Renamed' },
      { op: 'setMotto', id: 2, motto: 'Onward' },
      { op: 'setColor', id: 2, colorId: 7 },
      { op: 'setLaw', law: 'world_law_rebellions', enabled: false },
      { op: 'setAge', age: 'age_dark' },
      { op: 'endAllWars' },
      { op: 'startWar', attacker: 1, defender: 3 },
      { op: 'removeKingdom', id: 3, units: 'release' },
      // edits to the removed kingdom later in the batch are skipped, not errors
      { op: 'renameKingdom', id: 3, name: 'Ghost' },
    ])
    const done = applyEdits(data, edits)
    expect(done.length).toBe(9)
    expect(verifySave(data)).toEqual([])
    const m = worldModel(data, 1, 0)
    expect(m.name).toBe('New Name')
    expect(m.age).toBe('age_dark')
    expect(m.kingdoms.map(k => k.id).sort()).toEqual([1, 2])
    const k2 = m.kingdoms.find(k => k.id === 2)!
    expect([k2.name, k2.motto, k2.colorId]).toEqual(['Renamed', 'Onward', 7])
    expect(m.laws.find(l => l.id === 'world_law_rebellions')?.enabled).toBe(false)
    expect(m.wars.filter(w => w.active)).toEqual([])
  })
  it('world model lists kingdoms, cities, wars and laws', () => {
    const m = worldModel(world(), 2, 123)
    expect(m.slot).toBe(2)
    expect(m.modifiedMs).toBe(123)
    expect(m.kingdoms).toHaveLength(3)
    expect(m.cities).toHaveLength(6)
    expect(m.wars.length).toBe(2)
    expect(m.wars[0].active).toBe(true)
    expect(m.laws.length).toBeGreaterThan(40)
    expect(m.ages.some(a => a.id === 'age_hope')).toBe(true)
  })
})

describe('snapshot round trip', () => {
  it('edit, save, restore gives back the original files exactly', () => {
    writeSlot(saves, 7, world(), { snapshotsRoot: snaps })
    const before = sha(join(saves, 'save7', 'map.wbox'))
    const data = readWboxFile(join(saves, 'save7', 'map.wbox'))
    applyEdits(data, cleanEdits([{ op: 'renameWorld', name: 'Changed' }, { op: 'endAllWars' }]))
    const res = writeSlot(saves, 7, data, { snapshotsRoot: snaps, statsDb: 'keep', reason: 'before editing' })
    expect(sha(join(saves, 'save7', 'map.wbox'))).not.toBe(before)
    restoreSnapshot(res.snapshot!, saves, snaps)
    expect(sha(join(saves, 'save7', 'map.wbox'))).toBe(before)
  })
})

describe('chronicles', () => {
  it('matches EraChronicle file names', () => {
    expect(chronicleFileName('Blue Box')).toBe('Blue_Box_chronicle.json')
    expect(chronicleFileName('A:B/C?')).toBe('A_B_C__chronicle.json')
    expect(chronicleFileName('')).toBe('Untitled_World_chronicle.json')
  })
  it('parses entries, drops the pre-load year -1 rows, sorts by year', () => {
    const c = parseChronicle('x_chronicle.json', JSON.stringify({
      WorldName: 'X',
      Entries: [
        { Year: 10, WorldAge: 'age_hope', TotalPopulation: 50, Kingdoms: [{ Id: 1, Name: 'K', Era: 'Dawn Age', Population: 50, Cities: 2, King: 'Bob' }], ActiveWars: [], Events: ['e'] },
        { Year: -1, WorldAge: 'age_hope', TotalPopulation: 0 },
        { Year: 5, TotalPopulation: 20 },
      ],
    }))!
    expect(c.entries.map(e => e.year)).toEqual([5, 10])
    expect(c.entries[1].kingdoms[0].era).toBe('Dawn Age')
    expect(parseChronicle('bad', '{')).toBeNull()
  })
  it('reads a folder and finds a world', () => {
    const dir = join(root, 'chronicles')
    mkdirSync(dir)
    writeFileSync(join(dir, 'Blue_Box_chronicle.json'), JSON.stringify({ WorldName: 'Blue Box', Entries: [{ Year: 3, TotalPopulation: 4 }] }))
    writeFileSync(join(dir, 'other.json'), '{}')
    const all = readChronicles([dir, join(root, 'missing')])
    expect(all).toHaveLength(1)
    expect(chronicleFor(all, 'Blue Box')?.entries[0].population).toBe(4)
    expect(chronicleFor(all, 'Nope')).toBeNull()
  })

  const A = 'a'.repeat(32)
  const B = 'b'.repeat(32)
  const C = 'c'.repeat(32)
  it('reads the world id EraChronicle keeps in mapStats.custom_data', () => {
    expect(worldIdOf({ custom_data: { custom_data_string: { erachronicle_world_id: A } } })).toBe(A)
    expect(worldIdOf({ custom_data: { erachronicle_world_id: B } })).toBe(B)
    expect(worldIdOf({ custom_data: { custom_data_string: { dict: { erachronicle_world_id: C } } } })).toBe(C)
    expect(worldIdOf({ custom_data: {} })).toBe('')
    expect(worldIdOf({ custom_data: { erachronicle_world_id: '../../evil' } })).toBe('')
    expect(worldIdOf(null)).toBe('')
  })
  it('parses legends, ids and branch info', () => {
    const c = parseChronicle('W_aaaaaaaaaaaa_chronicle.json', JSON.stringify({
      WorldName: 'W', WorldId: A, ParentId: B, BranchedAtYear: 40,
      Entries: [{ Year: 50, WorldTime: 3000, TotalPopulation: 9 }],
      Legends: [
        { Year: 45, WorldTime: 2700, Kind: 'hero_died', Name: 'Ana', Species: 'human', Kingdom: 'K', Kills: 30, Renown: 120, Level: 6, Text: 'Ana fell' },
        { Year: 41, Kind: 'kingdom_founded', Name: 'K', Text: 'K was founded' },
        { Year: 3, Name: 'no kind' },
        null,
      ],
    }))!
    expect(c.worldId).toBe(A)
    expect(c.parentId).toBe(B)
    expect(c.branchedAtYear).toBe(40)
    expect(c.entries[0].worldTime).toBe(3000)
    expect(c.legends.map(l => l.kind)).toEqual(['kingdom_founded', 'hero_died'])
    expect(c.legends[1]).toMatchObject({ name: 'Ana', kills: 30, renown: 120, level: 6 })
    // an old one-file-per-name chronicle has no id
    expect(parseChronicle('x', JSON.stringify({ WorldName: 'X', WorldId: 'nope' }))!.worldId).toBe('')
  })
  it('finds a world by id first, so worlds that share a name keep separate chronicles', () => {
    const mk = (file: string, o: object) => parseChronicle(file, JSON.stringify({ WorldName: 'Never Box', Entries: [{ Year: 1, TotalPopulation: 1 }], ...o }))!
    const legacy = mk('Never_Box_chronicle.json', {})
    const one = mk('Never_Box_aaaaaaaaaaaa_chronicle.json', { WorldId: A })
    const two = mk('Never_Box_bbbbbbbbbbbb_chronicle.json', { WorldId: B, ParentId: A })
    const all = [legacy, one, two]
    expect(chronicleFor(all, 'Never Box', A)).toBe(one)
    expect(chronicleFor(all, 'Never Box', B)).toBe(two)
    // a save the mod hasn't seen yet (no id) still shows its old history
    expect(chronicleFor(all, 'Never Box')).toBe(legacy)
    // an id with no file of its own yet: its pre-id history
    expect(chronicleFor(all, 'Never Box', C)).toBe(legacy)
    expect(chronicleFor([one, two], 'Never Box', C)).toBeNull()
    expect(chronicleFor([one], 'Never Box')).toBe(one)
    expect([...chronicleLineage(all, B)]).toEqual([B, A])
    expect([...chronicleLineage(all, C)]).toEqual([C])
  })
  it('lineage survives a cycle', () => {
    const x = parseChronicle('x', JSON.stringify({ WorldName: 'L', WorldId: A, ParentId: B }))!
    const y = parseChronicle('y', JSON.stringify({ WorldName: 'L', WorldId: B, ParentId: A }))!
    expect([...chronicleLineage([x, y], A)].sort()).toEqual([A, B])
  })
})

describe('game colors', () => {
  function asset(name: string, json: string, pad = true): Buffer {
    const nameBuf = Buffer.from(name, 'latin1')
    const head = Buffer.alloc(4)
    head.writeInt32LE(nameBuf.length)
    const padding = Buffer.alloc(pad ? (4 - (nameBuf.length % 4)) % 4 : 0)
    const body = Buffer.from(json, 'utf8')
    const len = Buffer.alloc(4)
    len.writeInt32LE(body.length)
    return Buffer.concat([head, nameBuf, padding, len, body])
  }
  const lib = (first: string) => JSON.stringify({ id: 'ASSET_LIBRARY', list: [
    { id: 'b', index_id: 1, color_main: '#00ff00', color_main_2: '#00AA00', color_banner: '#111111' },
    { id: 'a', index_id: 0, color_main: first },
  ] })
  it('reads the current library, not the versioned older copies', () => {
    const buf = Buffer.concat([Buffer.from('junk'), asset('colors_general_0_21_1', lib('#FFFFFF')), Buffer.alloc(9), asset('colors_general', lib('#357FDB')), Buffer.from('tail')])
    const colors = findColorLibrary(buf)!
    expect(colors.map(c => c.index)).toEqual([0, 1])
    expect(colors[0].main).toBe('#357FDB')
    expect(colors[0].main2).toBe('#357FDB')
    expect(colors[1].main).toBe('#00FF00')
    expect(findColorLibrary(Buffer.from('nothing here'))).toBeNull()
  })
  const real = 'C:/Program Files (x86)/Steam/steamapps/common/worldbox/worldbox_Data/resources.assets'
  it.skipIf(!existsSync(real))('finds the library in the installed game (read-only)', () => {
    const colors = findColorLibrary(readFileSync(real))!
    expect(colors.length).toBeGreaterThan(50)
    expect(colors[0].index).toBe(0)
  })
})

describe('creatures', () => {
  // beta plus a wild demon horde (one of them some kingdom unit's best friend) and a wild boat
  const crowded = (): SaveData => {
    const w = world()
    const base = 9000
    const extra = Array.from({ length: 30 }, (_, i) => ({ id: base + i, asset_id: 'demon', x: i % 40, y: 3, created_time: 100 + i }))
    w.actors_data = [...(w.actors_data ?? []), ...extra, { id: base + 99, asset_id: 'boat_fishing', x: 1, y: 1 }, { id: base + 50, asset_id: 'demon', civ_kingdom_id: 1, cityID: 2, x: 2, y: 2 }]
    ;(w.actors_data![0] as Record<string, unknown>).best_friend_id = base + 29
    return w
  }

  it('counts wild units apart from kingdom units, and never counts boats or city members as wild', () => {
    const rows = worldModel(crowded(), 1, 0).creatures
    const demon = rows.find(r => r.species === 'demon')!
    expect(demon).toEqual({ species: 'demon', total: 31, wild: 30, inKingdoms: 1 })
    expect(rows[0].species).toBe('demon')
    expect(rows.find(r => r.species === 'boat_fishing')!.wild).toBe(0)
  })

  it('thins a wild species to the oldest N, cleaning references, and leaves kingdom members alone', () => {
    const w = crowded()
    const before = new Set(verifySave(w))
    const done = applyEdits(w, cleanEdits([{ op: 'thinCreatures', species: 'demon', keep: 5 }]))
    expect(done[0]).toMatch(/from 30 to 5/)
    const demons = (w.actors_data ?? []).filter(a => a.asset_id === 'demon')
    expect(demons.map(a => a.id).sort((a, b) => Number(a) - Number(b))).toEqual([9000, 9001, 9002, 9003, 9004, 9050])
    expect((w.actors_data![0] as Record<string, unknown>).best_friend_id).toBeUndefined()
    expect(verifySave(w).filter(p => !before.has(p))).toEqual([])
    expect(worldModel(w, 1, 0).units).toBe((w.actors_data ?? []).length)
  })

  it('removes every wild one with keep 0, and rejects bad requests', () => {
    const w = crowded()
    applyEdits(w, cleanEdits([{ op: 'thinCreatures', species: 'demon', keep: 0 }]))
    expect((w.actors_data ?? []).filter(a => a.asset_id === 'demon').length).toBe(1)
    expect(() => cleanEdits([{ op: 'thinCreatures', species: '../x', keep: 1 }])).toThrow()
    expect(() => cleanEdits([{ op: 'thinCreatures', species: 'demon', keep: -1 }])).toThrow()
    expect(() => cleanEdits([{ op: 'thinCreatures', species: 'demon', keep: 1.5 }])).toThrow()
  })
})
