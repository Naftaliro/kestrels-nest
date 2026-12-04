import { describe, expect, it, beforeEach, afterEach } from 'vitest'
import { mkdtempSync, rmSync, mkdirSync, writeFileSync, existsSync, copyFileSync, readFileSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import { worldHistory, frameOf, logText, pickSources, legendsFromSave, openReadOnlyDb, mergeChronicleLegends } from './historyCore'
import { writeSlot, slotDir, SLOT_FILES, buildMapMeta, type SaveData } from '../../shared/wbox'

const inputs = JSON.parse(readFileSync(join(__dirname, '../../shared/wbox/__golden__/inputs.json'), 'utf8')) as { worlds: Record<string, SaveData> }
const world = (): SaveData => structuredClone(inputs.worlds.beta)

let root: string
let saves: string, autos: string, snaps: string
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'wbhist-'))
  saves = join(root, 'saves'); autos = join(root, 'autosaves'); snaps = join(root, 'snaps')
  mkdirSync(saves, { recursive: true }); mkdirSync(autos, { recursive: true })
})
afterEach(() => rmSync(root, { recursive: true, force: true }))

function at(d: SaveData, t: number, year: number): SaveData {
  d.mapStats = { ...(d.mapStats ?? {}), world_time: t, history_current_year: year, name: 'Old World' }
  return d
}

describe('frames', () => {
  it('maps city zones to their kingdom', () => {
    const d = world()
    const f = frameOf(d, 'This slot')
    expect(f.kingdoms.length).toBe(d.kingdoms!.length)
    const owned = [...f.zones].filter(z => z >= 0).length
    // distinct zones (a fixture city can list a zone twice)
    const zones = new Set<string>()
    for (const c of d.cities!) if ((d.kingdoms ?? []).some(k => k.id === c.kingdomID)) for (const z of c.zones ?? []) zones.add(`${z.x ?? 0},${z.y ?? 0}`)
    expect(owned).toBe(zones.size)
  })

  it('collects the slot, its snapshots and matching autosaves, oldest first', () => {
    writeSlot(saves, 4, at(world(), 600, 10), { snapshotsRoot: snaps })
    // a second save: the first becomes a snapshot
    writeSlot(saves, 4, at(world(), 1800, 30), { snapshotsRoot: snaps })
    // an autosave of the same world, and one of another world
    const a1 = join(autos, '1001'); mkdirSync(a1)
    const mid = at(world(), 1200, 20)
    writeFileSync(join(a1, 'map.wbax'), JSON.stringify(mid))
    writeFileSync(join(a1, 'map.meta'), JSON.stringify(buildMapMeta(mid)))
    const a2 = join(autos, '1002'); mkdirSync(a2)
    const other = at(world(), 900, 15); other.mapStats!.name = 'Somewhere Else'
    writeFileSync(join(a2, 'map.wbax'), JSON.stringify(other))
    writeFileSync(join(a2, 'map.meta'), JSON.stringify(buildMapMeta(other)))
    const h = worldHistory(saves, autos, snaps, 4)
    expect(h.frames.map(f => f.year)).toEqual([10, 20, 30])
    expect(h.frames[h.frames.length - 1].source).toBe('This slot')
    expect(h.worldName).toBe('Old World')
    expect(h.base.startsWith('data:image/png;base64,')).toBe(true)
    expect(h.notes.some(n => /history database/.test(n))).toBe(true)
  })

  it('spreads a long history over the frame budget and keeps the newest', () => {
    const cur = { file: 'c', source: 'This slot', worldTime: 10000, size: 1 }
    const others = Array.from({ length: 100 }, (_, i) => ({ file: `f${i}`, source: 'Autosave', worldTime: (i + 1) * 90, size: 1 }))
    const p = pickSources(cur, others, 10)
    expect(p.length).toBeLessThanOrEqual(10)
    expect(p[p.length - 1]).toBe(cur)
    expect(p[0].worldTime).toBe(90)
  })
})

describe('legends', () => {
  it('ranks rulers by reign and wars by deaths', () => {
    const d = at(world(), 6000, 100)
    d.kingdoms![0].past_rulers = [{ id: 1, name: 'Long', timestamp_ago: 60, timestamp_end: 3060 }, { id: 2, name: 'Now', timestamp_ago: 3060 }]
    d.wars = [
      { id: 1, name: 'Small War', created_time: 100, died_time: 200, total_deaths: 3, winner: 3, main_attacker: d.kingdoms![0].id, main_defender: d.kingdoms![1].id },
      { id: 2, name: 'Great War', created_time: 300, total_deaths: 90, main_attacker: d.kingdoms![1].id, main_defender: 999 },
    ]
    d.mapStats!.id_war = 3
    const l = legendsFromSave(d, new Map([[999, 'Fallen Realm']]))
    expect(l.rulers[0].name).toBe('Long')
    expect(l.rulers[0].years).toBe(50)
    expect(l.rulers.find(r => r.name === 'Now')!.to).toBeNull()
    expect(l.wars[0].name).toBe('Great War')
    expect(l.wars[0].defender).toBe('Fallen Realm')
    expect(l.wars[0].outcome).toBe('still going')
    expect(l.wars[1].outcome).toBe('ended in peace')
  })

  it('words the world log', () => {
    expect(logText('king_killed', 'Windsia', 'Pinova', 'Clelfild')).toBe('Pinova, ruler of Windsia, was killed by Clelfild')
    expect(logText('diplomacy_war_started', 'A', 'B', '')).toBe('A declared war on B')
    expect(logText('disaster_meteorite', '', '', '')).toBe('Disaster: meteorite')
  })
})

type SqlMod = { DatabaseSync: new (p: string) => { exec(s: string): void; close(): void } }
const hasSqlite = !!openReadOnlyDb(':memory:')

describe.skipIf(!hasSqlite)('history database', () => {
  it('reads fallen kingdoms, the log and population from map_stats.s3db', () => {
    writeSlot(saves, 2, at(world(), 1200, 20), { snapshotsRoot: snaps })
    const mod = (process as unknown as { getBuiltinModule: (id: string) => SqlMod }).getBuiltinModule('node:sqlite')
    const db = new mod.DatabaseSync(join(slotDir(saves, 2), SLOT_FILES.stats))
    db.exec(`CREATE TABLE KingdomData (id INT, name VARCHAR, color_id INT, created_time DOUBLE, died_time DOUBLE, total_kills INT, total_deaths INT, total_births INT, renown INT);
      INSERT INTO KingdomData VALUES (77, 'Lost Empire', 5, 60, 900, 40, 20, 30, 500);
      CREATE TABLE WorldLogMessage (asset_id VARCHAR, timestamp INT, special1 VARCHAR, special2 VARCHAR, special3 VARCHAR, color_special_1 VARCHAR);
      INSERT INTO WorldLogMessage VALUES ('kingdom_new', 60, 'Lost Empire', NULL, NULL, '#8AA3FF'), ('kingdom_destroyed', 900, 'Lost Empire', NULL, NULL, NULL), ('king_new', 70, 'Lost Empire', 'Bob', NULL, NULL);
      CREATE TABLE KingdomYearly10 (id INT, timestamp INT, population INT);
      INSERT INTO KingdomYearly10 VALUES (77, 0, 10), (77, 10, 40);
      CREATE TABLE WorldYearly10 (timestamp INT, population_civ INT, population_beasts INT);
      INSERT INTO WorldYearly10 VALUES (0, 50, 5), (10, 90, 10);`)
    db.close()
    const h = worldHistory(saves, autos, snaps, 2)
    expect(h.legends.historyDb).toBe(true)
    expect(h.legends.fallen[0]).toMatchObject({ name: 'Lost Empire', founded: 1, fell: 15, years: 14 })
    expect(h.legends.timeline.map(e => e.text)).toEqual(['Lost Empire was founded', 'Bob became ruler of Lost Empire', 'Lost Empire fell'])
    expect(h.legends.population?.years).toEqual([0, 10])
    expect(h.legends.population?.world).toEqual([55, 100])
    expect(h.legends.population?.kingdoms[0]).toMatchObject({ id: 77, name: 'Lost Empire', colorId: 5, values: [10, 40] })
  })
})

const REAL = process.env.WBOX_REAL_SAVES ?? ''
describe.skipIf(!existsSync(join(REAL, 'save12', 'map_stats.s3db')) || !hasSqlite)('a real save copy', () => {
  it('builds history and legends', () => {
    const sv = join(root, 'real')
    mkdirSync(join(sv, 'save12'), { recursive: true })
    for (const f of ['map.wbox', 'map.meta', 'preview.png', 'map_stats.s3db']) copyFileSync(join(REAL, 'save12', f), join(sv, 'save12', f))
    const h = worldHistory(sv, autos, snaps, 12)
    expect(h.frames.length).toBe(1)
    expect(h.legends.fallen.length).toBeGreaterThan(0)
    expect(h.legends.timeline.length).toBeGreaterThan(20)
    expect(h.legends.rulers.length).toBeGreaterThan(0)
    expect(h.legends.population!.years.length).toBeGreaterThan(10)
  })
})

describe('EraChronicle legends', () => {
  const A = 'a'.repeat(32)
  const B = 'b'.repeat(32)
  const withId = (d: SaveData, id: string) => { d.mapStats = { ...(d.mapStats ?? {}), custom_data: { custom_data_string: { erachronicle_world_id: id } } }; return d }
  const legend = (o: Record<string, unknown>) => ({ Year: 0, Kind: 'hero_died', Name: '', Species: '', Kingdom: '', Kills: 0, Renown: 0, Level: 1, Age: 0, Deaths: 0, Text: '', ...o })
  const L = (o: Record<string, unknown>) => ({ year: 0, worldTime: 0, kind: 'hero_died', name: '', species: '', kingdom: '', kills: 0, renown: 0, level: 1, age: 0, deaths: 0, text: '', ...o })

  it('merges fallen heroes, fallen kingdoms, great wars and the chronicle of events', () => {
    const base = { rulers: [], heroes: [{ name: 'Living', species: 'human', kingdom: 'K', kills: 3, renown: 50, level: 2, died: null }], wars: [], oldest: [], fallen: [], timeline: [{ year: 5, kind: 'kingdom_new', text: 'game log line' }] }
    const merged = mergeChronicleLegends(base, [
      L({ year: 10, kind: 'hero_died', name: 'Ana', species: 'elf', kingdom: 'K', kills: 40, renown: 300, level: 7, text: 'Ana fell' }),
      L({ year: 11, kind: 'hero_died', name: 'Living', species: 'human', text: 'not really' }),
      L({ year: 12, kind: 'kingdom_fell', name: 'Old Realm', age: 80, text: 'Old Realm fell after 80 years' }),
      L({ year: 13, kind: 'great_war', name: 'The Long War', deaths: 900, age: 7, text: 'The Long War (North against South) ended after 7 years and 900 dead' }),
      L({ year: 99, kind: 'hero_died', name: 'Future', text: 'from a later save' }),
    ], 50)
    expect(merged.heroes.map(x => x.name)).toEqual(['Ana', 'Living'])
    expect(merged.heroes[0].died).toBe(10)
    expect(merged.fallen[0]).toMatchObject({ name: 'Old Realm', founded: 0, fell: 12, years: 80 })
    expect(merged.wars[0]).toMatchObject({ name: 'The Long War', attacker: 'North', defender: 'South', deaths: 900, from: 6, to: 13 })
    expect(merged.timeline.map(e => e.kind)).toEqual(['kingdom_new', 'legend_hero_died', 'legend_hero_died', 'legend_kingdom_fell', 'legend_great_war'])
    expect(merged.timeline.some(e => e.text === 'from a later save')).toBe(false)
  })

  it('leaves the save legends alone when there is no chronicle', () => {
    const base = { rulers: [], heroes: [], wars: [], oldest: [], fallen: [], timeline: [] }
    expect(mergeChronicleLegends(base, [], 10)).toBe(base)
  })

  it('reads the chronicle for the slot by id and skips autosaves of another world with the same name', () => {
    writeSlot(saves, 2, withId(at(world(), 1800, 30), A), { snapshotsRoot: snaps })
    const add = (name: string, d: SaveData) => {
      const dir = join(autos, name); mkdirSync(dir)
      writeFileSync(join(dir, 'map.wbax'), JSON.stringify(d))
      writeFileSync(join(dir, 'map.meta'), JSON.stringify(buildMapMeta(d)))
    }
    add('2001', withId(at(world(), 600, 10), B)) // its parent: part of its past
    add('2002', withId(at(world(), 900, 15), 'c'.repeat(32))) // another world sharing the name
    add('2003', at(world(), 1200, 20)) // from before the mod gave ids: kept
    const chron = join(root, 'chronicles'); mkdirSync(chron)
    writeFileSync(join(chron, 'Old_World_aaaaaaaaaaaa_chronicle.json'), JSON.stringify({
      WorldName: 'Old World', WorldId: A, ParentId: B, BranchedAtYear: 12,
      Entries: [], Legends: [legend({ Year: 25, Kind: 'kingdom_fell', Name: 'Gone', Age: 20, Text: 'Gone fell after 20 years' })],
    }))
    writeFileSync(join(chron, 'Old_World_bbbbbbbbbbbb_chronicle.json'), JSON.stringify({ WorldName: 'Old World', WorldId: B, Entries: [], Legends: [] }))
    const h = worldHistory(saves, autos, snaps, 2, undefined, [chron])
    expect(h.frames.map(f => f.year)).toEqual([10, 20, 30])
    expect(h.legends.chronicle).toBe(true)
    expect(h.legends.fallen.map(f => f.name)).toContain('Gone')
    expect(h.legends.timeline.some(e => e.kind === 'legend_kingdom_fell')).toBe(true)
  })
})
