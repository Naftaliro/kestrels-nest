// tModLoader mod settings files. The fixtures (fixtures/modconfigs) are written the way
// tModLoader's ConfigManager.Save writes (Json.NET, indented, CRLF on Windows, no newline at
// the end, settings at their default left out): CalamityMod's are from its CalamityConfig.cs
// (CalamityServerConfig is ServerSide, CalamityClientConfig ClientSide), BossTweaks is a made-up
// ServerSide config with every kind of value ExampleMod's config showcases have (nested
// classes, a list of ItemDefinitions, a Color, a Vector2, a dictionary, enums as a name and as
// a number), AutoTrash's has a hand edit that broke it, Better_Spawns is an empty one from a
// mod with "_" in its name.

import { describe, it, expect } from 'vitest'
import { readFileSync } from 'fs'
import { join } from 'path'
import { inferJsonSchema, jsonTreeCodec } from '../../../shared/config/formats/jsonTree'
import { buildForm, changedValues } from '../../../shared/config/schema'
import { describeModConfig, modConfigFileId, splitModConfigName, spaceWords, looksClientSide, TML_JSON_OPTIONS, malformedReason } from './modConfigs'
import { groupModConfigs } from '../ui/logic'

const dir = join(__dirname, 'fixtures', 'modconfigs')
const fixture = (n: string) => readFileSync(join(dir, n), 'utf-8')
const CRLF = String.fromCharCode(13, 10)
const codec = jsonTreeCodec(TML_JSON_OPTIONS)

const BOSS = 'BossTweaks_BossTweaksServerConfig.json'
const CAL_SERVER = 'CalamityMod_CalamityServerConfig.json'
const MODS = [{ name: 'CalamityMod', enabled: true }, { name: 'BossTweaks', enabled: true }, { name: 'AutoTrash', enabled: false }, { name: 'Better_Spawns', enabled: true }]

describe('tModLoader mod settings: names', () => {
  it('file ids are safe folder names', () => {
    expect(modConfigFileId(CAL_SERVER)).toBe('tml-CalamityMod_CalamityServerConfig')
    expect(modConfigFileId('noUnderscore.json')).toBeNull()
    expect(modConfigFileId('../evil_x.json')).toBeNull()
    expect(modConfigFileId('A_B.txt')).toBeNull()
  })

  it('splits the mod from the config, knowing mods with "_" in their name', () => {
    expect(splitModConfigName('CalamityMod_CalamityServerConfig')).toEqual({ mod: 'CalamityMod', config: 'CalamityServerConfig' })
    expect(splitModConfigName('Better_Spawns_SpawnServerConfig')).toEqual({ mod: 'Better_Spawns', config: 'SpawnServerConfig' })
    expect(splitModConfigName('Better_Spawns_SpawnServerConfig', ['Better'])).toEqual({ mod: 'Better', config: 'Spawns_SpawnServerConfig' })
    expect(splitModConfigName('Better_Spawns_SpawnServerConfig', ['Better', 'Better_Spawns'])).toEqual({ mod: 'Better_Spawns', config: 'SpawnServerConfig' })
  })

  it('readable names, and which look client-side', () => {
    expect(spaceWords('CalamityServerConfig')).toBe('Calamity Server Config')
    expect(spaceWords('NPCConfig')).toBe('NPC Config')
    expect(spaceWords('Spawn_ServerConfig')).toBe('Spawn Server Config')
    expect(looksClientSide('CalamityClientConfig')).toBe(true)
    expect(looksClientSide('CalamityServerConfig')).toBe(false)
    expect(looksClientSide('ClientServerSync')).toBe(false)
  })
})

describe('tModLoader mod settings: the form', () => {
  it('a ServerSide config with nested classes, a list, a Color, a Vector2, a dictionary and enums', () => {
    const s = inferJsonSchema(fixture(BOSS), TML_JSON_OPTIONS)
    const f = Object.fromEntries(s.fields.map(x => [x.key, x]))
    expect(f.EnemySpawnRate).toMatchObject({ type: 'float', label: 'Enemy spawn rate', category: 'General' })
    expect(f.MaxSpawns.type).toBe('int')
    expect(f.AnnounceBosses.type).toBe('bool')
    // an enum with StringEnumConverter is its name; without, a number
    expect(f.Difficulty.type).toBe('string')
    expect(f.SpawnMode.type).toBe('int')
    expect(f['Spawns.BossSpawnMultiplier']).toMatchObject({ type: 'float', category: 'Spawns' })
    expect(f['Spawns.Bosses.AllowEyeOfCthulhu']).toMatchObject({ type: 'bool', label: 'Allow eye of cthulhu', category: 'Spawns › Bosses' })
    expect(f.BannedItems).toMatchObject({ type: 'json', help: expect.stringMatching(/list of 2/) })
    expect(f.BossBarColor).toMatchObject({ type: 'json', help: expect.stringMatching(/colour/) })
    expect(f.ArenaCenter).toMatchObject({ type: 'json', help: expect.stringMatching(/x, y/) })
    expect(f.StarterItem).toMatchObject({ type: 'json', help: expect.stringMatching(/Terraria\/CopperShortsword/) })
    expect(f.LootMultipliers).toMatchObject({ type: 'json', help: expect.stringMatching(/table of 2/) })
    expect(f.ExtraNPCs.type).toBe('json')
    // a key the mod may not have any more is still just a setting in the file
    expect(f.RetiredSetting.type).toBe('int')
    const form = buildForm(s, codec.read(fixture(BOSS)))
    expect(form.unknownKeys).toEqual([])
    expect(form.sections.map(x => x.category)).toEqual(['General', 'Spawns', 'Spawns › Bosses'])
    expect(form.sections.flatMap(x => x.fields).every(x => x.present && x.invalidRaw === undefined)).toBe(true)
  })

  it('a missing key (at its default, so tModLoader left it out) is not in the form, and a save does not add it', () => {
    const t = fixture(CAL_SERVER)
    const s = inferJsonSchema(t, TML_JSON_OPTIONS)
    expect(s.fields.map(x => x.key)).not.toContain('BossZen')
    const out = codec.write(t, changedValues(s, codec.read(t), { TownNPCSpawnRateMultiplier: 5 }))
    expect(out).not.toContain('BossZen')
  })
})

describe('tModLoader mod settings: round trips', () => {
  for (const name of [BOSS, CAL_SERVER, 'CalamityMod_CalamityClientConfig.json', 'Better_Spawns_SpawnServerConfig.json']) {
    it(`${name}: saving with nothing changed leaves it byte for byte`, () => {
      const t = fixture(name)
      const s = inferJsonSchema(t, TML_JSON_OPTIONS)
      const raw = codec.read(t)
      // what the form holds when nothing is touched: every value as it read
      const values = Object.fromEntries(buildForm(s, raw).sections.flatMap(x => x.fields).map(x => [x.field.key, x.value]))
      const changes = changedValues(s, raw, values)
      expect(changes).toEqual({})
      expect(codec.write(t, changes)).toBe(t)
    })
  }

  it('a change touches only that key; lists, colours and the key the mod may not know stay as they were', () => {
    const t = fixture(BOSS)
    const s = inferJsonSchema(t, TML_JSON_OPTIONS)
    const out = codec.write(t, changedValues(s, codec.read(t), { 'Spawns.Bosses.MinPlayers': 4, BossHealth: 1 }))
    const before = t.split(CRLF)
    const after = out.split(CRLF)
    expect(after).toHaveLength(before.length)
    expect(after.filter((l, i) => l !== before[i])).toEqual(['      "MinPlayers": 4'])
  })

  it('a float stays a float (150.0 -> 200.0), an int an int', () => {
    const t = fixture(CAL_SERVER)
    const s = inferJsonSchema(t, TML_JSON_OPTIONS)
    const out = codec.write(t, changedValues(s, codec.read(t), { BossHealthBoost: 200, PlayerRespawnTime_BossAlive: 45 }))
    expect(out).toBe(t.replace('150.0', '200.0').replace(': 30', ': 45'))
  })

  it('a colour or item list changed as JSON keeps the file style', () => {
    const t = fixture(BOSS)
    const s = inferJsonSchema(t, TML_JSON_OPTIONS)
    const out = codec.write(t, changedValues(s, codec.read(t), { BossBarColor: '"0, 128, 255, 255"', StarterItem: '{"Mod": "CalamityMod", "Name": "WulfrumKnife"}' }))
    expect(out).toContain(`"BossBarColor": "0, 128, 255, 255",${CRLF}`)
    expect(out).toContain(['  "StarterItem": {', '    "Mod": "CalamityMod",', '    "Name": "WulfrumKnife"', '  },'].join(CRLF))
    expect(out).not.toContain('\n  "StarterItem": {\n')
  })

  it('a malformed file: no form, never written, and the reason says what tModLoader does with it', () => {
    const t = fixture('AutoTrash_AutoTrashServerConfig.json')
    expect(() => inferJsonSchema(t, TML_JSON_OPTIONS)).toThrow(/line 3/)
    expect(() => codec.write(t, { MaxItems: '10' })).toThrow(/isn't valid JSON/)
    expect(codec.check!(t)).toMatch(/isn't valid JSON: .*line 3/)
    expect(malformedReason('Expected a comma or } (line 3, column 3)')).toMatch(/deletes the file/)
  })
})

describe('tModLoader mod settings: the list', () => {
  const entries = [BOSS, CAL_SERVER, 'CalamityMod_CalamityClientConfig.json', 'AutoTrash_AutoTrashServerConfig.json', 'Better_Spawns_SpawnServerConfig.json', 'GoneMod_GoneConfig.json']
    .map(fileName => ({ id: modConfigFileId(fileName)!, fileName, text: fileName.startsWith('GoneMod') ? '{}' : fixture(fileName) }))
  const files = entries.map(e => describeModConfig(e, MODS))
  const by = Object.fromEntries(files.map(f => [f.id, f]))

  it('labels, groups and tags', () => {
    expect(by['tml-CalamityMod_CalamityServerConfig']).toMatchObject({ label: 'Calamity Mod · Calamity Server Config', group: 'Calamity Mod', format: 'json', scope: 'server' })
    expect(by['tml-CalamityMod_CalamityServerConfig'].tags).toBeUndefined()
    expect(by['tml-CalamityMod_CalamityClientConfig'].tags).toEqual(['Client-side'])
    expect(by['tml-CalamityMod_CalamityClientConfig'].help).toMatch(/do nothing/)
    expect(by['tml-AutoTrash_AutoTrashServerConfig']).toMatchObject({ tags: ['Damaged file', 'Mod off'] })
    expect(by['tml-AutoTrash_AutoTrashServerConfig'].schema).toBeUndefined()
    expect(by['tml-Better_Spawns_SpawnServerConfig']).toMatchObject({ label: 'Better Spawns · Spawn Server Config' })
    expect(by['tml-GoneMod_GoneConfig'].tags).toEqual(['Not installed'])
    expect(describeModConfig({ id: 'tml-CalamityMod_X', fileName: 'CalamityMod_X.json', text: '{}' }, [{ name: 'CalamityMod', enabled: true, title: 'Calamity Mod (No Calamity Music)' }]).label)
      .toBe('Calamity Mod (No Calamity Music) · X')
  })

  it('the window groups them by mod, the ones that count first', () => {
    const g = groupModConfigs(files)
    expect(g.map(x => x.mod)).toEqual(['Auto Trash', 'Better Spawns', 'Boss Tweaks', 'Calamity Mod', 'Gone Mod'])
    expect(g.find(x => x.mod === 'Calamity Mod')!.files.map(f => [f.config, f.dim])).toEqual([['Calamity Server Config', false], ['Calamity Client Config', true]])
  })
})
