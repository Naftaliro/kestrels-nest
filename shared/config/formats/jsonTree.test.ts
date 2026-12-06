import { describe, it, expect } from 'vitest'
import { parseJsonTree, inferJsonSchema, readJsonTree, writeJsonTree, jsonTreeCodec, labelFromKey, pathKey, splitPath, jsonProblem, JsonSyntaxError } from './jsonTree'
import { buildForm, changedValues, validateValue, parseValue } from '../schema'

const CRLF = String.fromCharCode(13, 10)
const BOM = String.fromCharCode(0xfeff)

// Json.NET's indented style (two spaces, CRLF on Windows, no newline at the end)
const DOC = [
  '{',
  '  "EnemySpawnRate": 1.5,',
  '  "MaxSpawns": 12,',
  '  "Announce": true,',
  '  "Greeting": "Hi there",',
  '  "Spawns": {',
  '    "Multiplier": 0.75,',
  '    "Bosses": {',
  '      "AllowEye": false',
  '    }',
  '  },',
  '  "Banned": [',
  '    1,',
  '    2',
  '  ],',
  '  "Table": {',
  '    "Terraria/GoldCoin": 2.0',
  '  },',
  '  "Nothing": null,',
  '  "Empty": {}',
  '}',
].join(CRLF)

describe('json tree: parse', () => {
  it('keeps where every value is and how numbers are written', () => {
    const root = parseJsonTree(DOC)
    const rate = root.entries.find(e => e.key === 'EnemySpawnRate')!.node
    expect(rate).toMatchObject({ type: 'number', raw: '1.5' })
    expect(DOC.slice(rate.start, rate.end)).toBe('1.5')
    expect(root.entries.map(e => e.key)).toEqual(['EnemySpawnRate', 'MaxSpawns', 'Announce', 'Greeting', 'Spawns', 'Banned', 'Table', 'Nothing', 'Empty'])
  })

  it('reads what Json.NET reads too: a BOM, comments and a trailing comma', () => {
    const t = `${BOM}{\n  // a note\n  "A": 1, /* more */\n  "B": [1, 2,],\n}`
    const root = parseJsonTree(t)
    expect(root.entries.map(e => e.key)).toEqual(['A', 'B'])
  })

  it('says where a broken file breaks', () => {
    expect(() => parseJsonTree('{\n  "A": 1\n  "B": 2\n}')).toThrow(JsonSyntaxError)
    expect(jsonProblem('{\n  "A": 1\n  "B": 2\n}')).toMatch(/line 3/)
    expect(jsonProblem('[1, 2]')).toMatch(/start with \{/)
    expect(jsonProblem('')).toMatch(/empty/)
    expect(jsonProblem('{"A": "never ends}')).toMatch(/never ends/)
    expect(jsonProblem('{"A": 1} extra')).toMatch(/after the end/)
    expect(jsonProblem('{"A": 1}')).toBeNull()
  })
})

describe('json tree: labels and paths', () => {
  it('turns keys into labels', () => {
    expect(labelFromKey('EnemySpawnRate')).toBe('Enemy spawn rate')
    expect(labelFromKey('NPCSpawnMultiplier')).toBe('NPC spawn multiplier')
    expect(labelFromKey('PlayerRespawnTime_BossAlive')).toBe('Player respawn time boss alive')
    expect(labelFromKey('max_players2')).toBe('Max players 2')
    expect(labelFromKey('x')).toBe('X')
  })
  it('paths escape dots and backslashes in keys', () => {
    expect(pathKey(['A', 'b.c', 'd\\e'])).toBe('A.b\\.c.d\\\\e')
    expect(splitPath(pathKey(['A', 'b.c', 'd\\e']))).toEqual(['A', 'b.c', 'd\\e'])
  })
})

describe('json tree: the form from the file', () => {
  it('infers fields: on/off, whole and decimal numbers as written, text, sections, and JSON for the rest', () => {
    const s = inferJsonSchema(DOC)
    const byKey = Object.fromEntries(s.fields.map(f => [f.key, f]))
    expect(byKey.EnemySpawnRate).toMatchObject({ type: 'float', label: 'Enemy spawn rate', category: 'General' })
    expect(byKey.MaxSpawns.type).toBe('int')
    expect(byKey.Announce.type).toBe('bool')
    expect(byKey.Greeting.type).toBe('string')
    expect(byKey['Spawns.Multiplier']).toMatchObject({ type: 'float', category: 'Spawns' })
    expect(byKey['Spawns.Bosses.AllowEye']).toMatchObject({ type: 'bool', category: 'Spawns › Bosses' })
    expect(byKey.Banned).toMatchObject({ type: 'json', help: expect.stringMatching(/list of 2 items/) })
    expect(byKey.Table).toMatchObject({ type: 'json', help: expect.stringMatching(/table of 1 entry/) })
    expect(byKey.Nothing.type).toBe('json')
    expect(byKey.Empty.type).toBe('json')
    expect(s.categories).toEqual(['General', 'Spawns', 'Spawns › Bosses'])
  })

  it('a game can mark special values (a colour) as JSON', () => {
    const s = inferJsonSchema('{"Tint": "1, 2, 3, 4", "Name": "x"}', { special: v => (typeof v === 'string' && /^\d+, \d+, \d+, \d+$/.test(v) ? 'A colour.' : null) })
    expect(s.fields.map(f => [f.key, f.type])).toEqual([['Tint', 'json'], ['Name', 'string']])
  })

  it('builds the core form, and the values read back fit their fields', () => {
    const s = inferJsonSchema(DOC)
    const raw = readJsonTree(DOC)
    const form = buildForm(s, raw)
    expect(form.unknownKeys).toEqual([])
    expect(form.sections.flatMap(x => x.fields).filter(f => f.invalidRaw !== undefined)).toEqual([])
    expect(raw).toMatchObject({ EnemySpawnRate: '1.5', MaxSpawns: '12', Announce: 'true', Greeting: 'Hi there', 'Spawns.Bosses.AllowEye': 'false', Banned: '[1,2]', Table: '{"Terraria/GoldCoin":2}', Nothing: 'null' })
  })

  it('json fields check the text is JSON', () => {
    const f = { key: 'k', label: 'K', type: 'json' as const }
    expect(validateValue(f, '[1, 2]')).toBeNull()
    expect(validateValue(f, '[1, 2')).toMatch(/valid JSON/)
    expect(parseValue(f, '[ 1,\n 2 ]')).toBe('[1,2]')
  })
})

describe('json tree: writing', () => {
  const codec = jsonTreeCodec()

  it('no changes: byte for byte the same', () => {
    expect(codec.write(DOC, {})).toBe(DOC)
  })

  it('a change touches only that value', () => {
    const out = codec.write(DOC, { EnemySpawnRate: '2.0', 'Spawns.Bosses.AllowEye': 'true', Greeting: 'Say "hi"' })
    expect(out).toBe(DOC.replace('"EnemySpawnRate": 1.5', '"EnemySpawnRate": 2.0').replace('"AllowEye": false', '"AllowEye": true').replace('"Hi there"', '"Say \\"hi\\""'))
  })

  it('through the core: the form engine only sends what changed, as the file writes it', () => {
    const s = inferJsonSchema(DOC)
    const raw = readJsonTree(DOC)
    // floats stay floats (3 -> 3.0), the same value isn't a change, ints stay ints
    const changes = changedValues(s, raw, { EnemySpawnRate: 3, MaxSpawns: 12, Announce: false, Banned: '[1, 2]' })
    expect(changes).toEqual({ EnemySpawnRate: '3.0', Announce: 'false' })
    const out = codec.write(DOC, changes)
    expect(out.split(CRLF)).toEqual(DOC.replace('1.5', '3.0').replace('"Announce": true', '"Announce": false').split(CRLF))
  })

  it('a JSON value is written in the file\'s indent and line endings', () => {
    const out = codec.write(DOC, { Banned: '[3, {"Name": "Wood"}]' })
    expect(out).toContain(['  "Banned": [', '    3,', '    {', '      "Name": "Wood"', '    }', '  ],'].join(CRLF))
    expect(out.replace(/"Banned": \[[\s\S]*?\n {2}\],/, '')).toBe(DOC.replace(/"Banned": \[[\s\S]*?\n {2}\],/, ''))
  })

  it('a key the file lost meanwhile is added back, indented like its neighbours', () => {
    const out = codec.write(DOC, { 'Spawns.Bosses.MinPlayers': '2', 'Spawns.New.Deep': 'true' })
    expect(out).toContain(['      "AllowEye": false,', '      "MinPlayers": 2', '    }'].join(CRLF))
    expect(out).toContain(['    "New": {', '      "Deep": true', '    }'].join(CRLF))
    expect(() => parseJsonTree(out)).not.toThrow()
    expect(codec.write('{}', { A: 'x' })).toBe('{\n  "A": "x"\n}')
  })

  it('keeps comments and keys it was never asked about', () => {
    const t = '{\n  // tuned by hand\n  "A": 1,\n  "Odd": {"x": [1, {"y": 2}]}\n}\n'
    expect(codec.write(t, { A: '5' })).toBe(t.replace('"A": 1', '"A": 5'))
  })

  it('refuses a value of the wrong kind, and never writes a file that does not parse', () => {
    expect(() => codec.write(DOC, { MaxSpawns: 'lots' })).toThrow(/number/)
    expect(() => codec.write(DOC, { Announce: 'maybe' })).toThrow(/true or false/)
    expect(() => codec.write(DOC, { Banned: '[1,' })).toThrow(/valid JSON/)
    expect(() => codec.write('{ "A": 1 "B": 2 }', { A: '2' })).toThrow(/isn't valid JSON/)
    expect(codec.read('{ "A": 1 "B": 2 }')).toEqual({})
    expect(codec.check!('{"A": 1}')).toBeNull()
    expect(codec.check!('{"A": 1')).toMatch(/isn't valid JSON: .*ends too soon/)
  })

  it('a duplicate key: the last one is the one read and written (as Json.NET does)', () => {
    const t = '{"A": 1, "A": 2}'
    expect(readJsonTree(t)).toEqual({ A: '2' })
    expect(writeJsonTree(t, { A: '3' })).toBe('{"A": 1, "A": 3}')
    expect(inferJsonSchema(t).fields).toHaveLength(1)
  })
})
