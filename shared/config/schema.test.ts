import { describe, it, expect } from 'vitest'
import {
  parseValue, formatValue, validateValue, validateAll, buildForm, changedValues, shareableValues, schemaProblems,
  type ConfigSchema, type ConfigField,
} from './schema'

const f = (o: Partial<ConfigField> & Pick<ConfigField, 'key' | 'type'>): ConfigField => ({ label: o.key, ...o })

const SCHEMA: ConfigSchema = {
  categories: ['Joining', 'Gameplay'],
  fields: [
    f({ key: 'PVP', type: 'bool', default: true, category: 'Gameplay', side: 'both' }),
    f({ key: 'MaxPlayers', type: 'int', min: 1, max: 100, default: 32, category: 'Joining', side: 'server' }),
    f({ key: 'SpeedLimit', type: 'float', min: 10, max: 150, default: 70, category: 'Gameplay', advanced: true }),
    f({ key: 'Difficulty', type: 'enum', options: [{ value: 'easy', label: 'Easy' }, { value: 'hard', label: 'Hard' }], category: 'Gameplay', side: 'client' }),
    f({ key: 'Mods', type: 'list', separator: ';', readOnly: true, category: 'Managed', side: 'both' }),
    f({ key: 'Password', type: 'password', secret: true, side: 'both' }),
    f({ key: 'Welcome', type: 'string', side: 'client' }),
  ],
}

describe('reading values from a file', () => {
  it('reads each type the way the game writes it', () => {
    expect(parseValue(SCHEMA.fields[0], 'True')).toBe(true)
    expect(parseValue(SCHEMA.fields[0], 'false')).toBe(false)
    expect(parseValue(SCHEMA.fields[0], 'maybe')).toBeUndefined()
    expect(parseValue(SCHEMA.fields[1], ' 16 ')).toBe(16)
    expect(parseValue(SCHEMA.fields[1], '16.5')).toBeUndefined()
    expect(parseValue(SCHEMA.fields[2], '70.0')).toBe(70)
    expect(parseValue(SCHEMA.fields[2], '.5')).toBe(0.5)
    expect(parseValue(SCHEMA.fields[3], 'hard')).toBe('hard')
    expect(parseValue(SCHEMA.fields[3], 'nightmare')).toBeUndefined()
    expect(parseValue(SCHEMA.fields[4], '2392709985;2200148440;')).toEqual(['2392709985', '2200148440'])
    expect(parseValue(SCHEMA.fields[4], '')).toEqual([])
    // text stays exactly as it is, spaces too
    expect(parseValue(SCHEMA.fields[6], ' hi there ')).toBe(' hi there ')
  })

  it('writes them back in the same shape', () => {
    expect(formatValue(SCHEMA.fields[0], true)).toBe('true')
    expect(formatValue(SCHEMA.fields[1], 12.9)).toBe('12')
    expect(formatValue(SCHEMA.fields[2], 70)).toBe('70.0')
    expect(formatValue(SCHEMA.fields[2], 72.5)).toBe('72.5')
    expect(formatValue(SCHEMA.fields[4], ['a', 'b'])).toBe('a;b')
  })
})

describe('checking what was typed', () => {
  it('keeps numbers in range and whole where they have to be', () => {
    expect(validateValue(SCHEMA.fields[1], 0)).toMatch(/lowest is 1/)
    expect(validateValue(SCHEMA.fields[1], 101)).toMatch(/highest is 100/)
    expect(validateValue(SCHEMA.fields[1], 2.5)).toMatch(/whole number/)
    expect(validateValue(SCHEMA.fields[1], 'abc')).toMatch(/number/)
    expect(validateValue(SCHEMA.fields[1], '12')).toBeNull()
    expect(validateValue(SCHEMA.fields[2], 72.5)).toBeNull()
  })

  it("won't take a line break, which would start a new setting in the file", () => {
    expect(validateValue(SCHEMA.fields[6], 'hi\nPVP=false')).toMatch(/line break/)
    expect(validateValue(SCHEMA.fields[6], 'hi')).toBeNull()
  })

  it('only takes listed options and real booleans', () => {
    expect(validateValue(SCHEMA.fields[3], 'nightmare')).not.toBeNull()
    expect(validateValue(SCHEMA.fields[0], 'true')).not.toBeNull()
  })

  it('reports every problem by key and skips read-only fields', () => {
    expect(validateAll(SCHEMA, { MaxPlayers: 500, PVP: true, Mods: 'whatever' as unknown as string[] })).toEqual({ MaxPlayers: 'The highest is 100.' })
  })
})

describe('the form', () => {
  const raw = { PVP: 'false', MaxPlayers: 'lots', Difficulty: 'hard', Mods: 'a;b', CustomKey: 'x' }

  it('groups fields by category in the schema order, with defaults for missing keys', () => {
    const form = buildForm(SCHEMA, raw)
    expect(form.sections.map(s => s.category)).toEqual(['Joining', 'Gameplay', 'General', 'Managed'])
    const pvp = form.sections[1].fields.find(x => x.field.key === 'PVP')!
    expect(pvp).toMatchObject({ value: false, present: true })
    const welcome = form.sections[2].fields.find(x => x.field.key === 'Welcome')!
    expect(welcome).toMatchObject({ value: '', present: false })
  })

  it("flags a value the field doesn't understand and keeps keys it doesn't know", () => {
    const form = buildForm(SCHEMA, raw)
    const max = form.sections[0].fields[0]
    expect(max).toMatchObject({ value: 32, present: true, invalidRaw: 'lots' })
    expect(form.unknownKeys).toEqual(['CustomKey'])
  })

  it('hides advanced fields unless asked, and filters by a search', () => {
    expect(buildForm(SCHEMA, raw).sections.flatMap(s => s.fields).some(x => x.field.key === 'SpeedLimit')).toBe(false)
    expect(buildForm(SCHEMA, raw, { advanced: true }).sections.flatMap(s => s.fields).some(x => x.field.key === 'SpeedLimit')).toBe(true)
    expect(buildForm(SCHEMA, raw, { query: 'pvp' }).sections.flatMap(s => s.fields).map(x => x.field.key)).toEqual(['PVP'])
  })
})

describe('what gets written', () => {
  const raw = { PVP: 'True', MaxPlayers: '16', SpeedLimit: '70.0', Mods: 'a;b' }

  it('only the keys that really changed, not the same value spelled differently', () => {
    expect(changedValues(SCHEMA, raw, { PVP: true, MaxPlayers: 20, SpeedLimit: 70 })).toEqual({ MaxPlayers: '20' })
  })

  it('adds keys that were missing and never writes read-only ones', () => {
    expect(changedValues(SCHEMA, raw, { Welcome: 'hello', Mods: ['c'] })).toEqual({ Welcome: 'hello' })
  })
})

describe('share codes', () => {
  it('carry client-side settings only, never secrets', () => {
    const values = { PVP: false, MaxPlayers: 10, Difficulty: 'hard', Password: 'hunter2', Welcome: 'hi', Mods: ['a'] }
    expect(shareableValues(SCHEMA, values)).toEqual({ PVP: false, Difficulty: 'hard', Welcome: 'hi', Mods: ['a'] })
  })
})

describe('schemaProblems', () => {
  it('passes a good schema and catches the usual mistakes', () => {
    expect(schemaProblems(SCHEMA)).toEqual([])
    const bad: ConfigSchema = {
      fields: [
        f({ key: 'A', type: 'int', min: 5, max: 1 }),
        f({ key: 'A', type: 'bool' }),
        f({ key: 'E', type: 'enum' }),
        f({ key: 'D', type: 'int', min: 0, max: 10, default: 50 }),
      ],
    }
    const problems = schemaProblems(bad)
    expect(problems).toContain('A has min above max')
    expect(problems).toContain('A is in the schema twice')
    expect(problems).toContain('E is an enum without options')
    expect(problems.some(p => p.startsWith("D's default"))).toBe(true)
  })
})
