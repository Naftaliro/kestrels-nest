import { describe, it, expect } from 'vitest'
import { readFileSync } from 'fs'
import { join } from 'path'
import { buildForm, changedValues, schemaProblems, shareableValues } from '../../../shared/config/schema'
import { DEFAULT_RAW, PALWORLD_SETTINGS_CODEC, QUICK_SETTINGS_SCHEMA, SETTINGS_SCHEMA, initialSettingsText, settingsIssues } from './configSchema'
import { parseOptionSettings } from './optionSettings'
import { CATEGORIES, DEFAULT_OPTION_SETTINGS_LINE, SETTINGS, plainFromRaw, rawFromPlain } from './settings'

const DEFAULT_FILE = readFileSync(join(__dirname, 'fixtures', 'DefaultPalWorldSettings.ini'), 'utf8')

describe('the settings table', () => {
  it('keeps the shipped default line verbatim', () => {
    const line = DEFAULT_FILE.split(/\r?\n/).find(l => l.startsWith('OptionSettings='))
    expect(line).toBe(DEFAULT_OPTION_SETTINGS_LINE)
  })

  it('knows every key of the shipped defaults, and nothing twice', () => {
    const known = new Set(SETTINGS.map(s => s.key))
    expect(known.size).toBe(SETTINGS.length)
    const missing = Object.keys(DEFAULT_RAW).filter(k => !known.has(k))
    expect(missing).toEqual([])
  })

  it('has a type that fits every default value', () => {
    for (const s of SETTINGS) {
      const raw = DEFAULT_RAW[s.key]
      if (raw === undefined) continue
      if (s.type === 'bool') expect(raw, s.key).toMatch(/^(True|False)$/)
      if (s.type === 'float' || s.type === 'int') expect(Number.isFinite(Number(raw)), s.key).toBe(true)
      if (s.type === 'int') expect(raw, s.key).toMatch(/^-?\d+$/)
      if (s.type === 'string' || s.type === 'password') expect(raw, s.key).toMatch(/^".*"$/)
      if (s.type === 'enum') expect(s.options?.map(o => o.value), s.key).toContain(raw)
    }
  })
})

describe('SETTINGS_SCHEMA', () => {
  it('passes the core schema checks (defaults fit their own ranges)', () => {
    expect(schemaProblems(SETTINGS_SCHEMA)).toEqual([])
    expect(schemaProblems(QUICK_SETTINGS_SCHEMA)).toEqual([])
  })

  it('groups fields in the six categories, in order', () => {
    expect(SETTINGS_SCHEMA.categories).toEqual(['Difficulty & rates', 'Pals', 'Death & drops', 'Building', 'Server & players', 'Advanced'])
    const cats = new Set(SETTINGS_SCHEMA.fields.map(f => f.category))
    expect([...cats].every(c => Object.values(CATEGORIES).includes(c as never))).toBe(true)
  })

  it('builds a form from the real default file with nothing unknown but the unused keys', () => {
    const form = buildForm(SETTINGS_SCHEMA, PALWORLD_SETTINGS_CODEC.read(DEFAULT_FILE), { advanced: true })
    expect(form.sections.map(s => s.category)).toEqual(SETTINGS_SCHEMA.categories)
    expect(form.unknownKeys.sort()).toEqual(['CoopPlayerMaxNum', 'Difficulty', 'DropItemMaxNum_UNKO', 'Region', 'bActiveUNKO', 'bIsMultiplay'])
    const invalid = form.sections.flatMap(s => s.fields).filter(f => f.invalidRaw !== undefined)
    expect(invalid).toEqual([])
    const exp = form.sections[0].fields.find(f => f.field.key === 'ExpRate')!
    expect(exp).toMatchObject({ value: 1, present: true })
    const crossplay = form.sections.flatMap(s => s.fields).find(f => f.field.key === 'CrossplayPlatforms')!
    expect(crossplay.value).toEqual(['Steam', 'Xbox', 'PS5', 'Mac'])
  })

  it('keeps passwords out of share codes and marks app-managed keys read-only', () => {
    const vals = { ServerName: 'x', ServerPassword: 'p', AdminPassword: 'a', ExpRate: 2 }
    expect(shareableValues(SETTINGS_SCHEMA, vals)).toEqual({})
    const admin = SETTINGS_SCHEMA.fields.find(f => f.key === 'AdminPassword')!
    expect(admin).toMatchObject({ secret: true, readOnly: true, type: 'password' })
    expect(SETTINGS_SCHEMA.fields.find(f => f.key === 'RESTAPIEnabled')!.readOnly).toBe(true)
  })

  it('has a small quick view of what friends change', () => {
    const keys = QUICK_SETTINGS_SCHEMA.fields.map(f => f.key)
    expect(keys).toEqual(expect.arrayContaining(['ExpRate', 'PalCaptureRate', 'DeathPenalty', 'ServerPassword', 'BaseCampWorkerMaxNum', 'PalEggDefaultHatchingTime']))
    expect(keys.length).toBeLessThan(35)
  })
})

describe('PALWORLD_SETTINGS_CODEC', () => {
  it('writes form edits in the server\'s own style and nothing else', () => {
    const raw = PALWORLD_SETTINGS_CODEC.read(DEFAULT_FILE)
    const edited = { ExpRate: 2.5, ServerName: 'Our "Pal" Place', bIsPvP: true, DeathPenalty: 'None', CrossplayPlatforms: ['Steam', 'Xbox'], DenyTechnologyList: ['GrapplingGun', 'GuildChest'], ServerPlayerMaxNum: 8, PalEggDefaultHatchingTime: 0 }
    const changes = changedValues(SETTINGS_SCHEMA, raw, edited)
    const out = PALWORLD_SETTINGS_CODEC.write(DEFAULT_FILE, changes)
    const p = parseOptionSettings(out).raw
    expect(p.ExpRate).toBe('2.500000')
    expect(p.ServerName).toBe('"Our \\"Pal\\" Place"')
    expect(p.bIsPvP).toBe('True')
    expect(p.DeathPenalty).toBe('None')
    expect(p.CrossplayPlatforms).toBe('(Steam,Xbox)')
    expect(p.DenyTechnologyList).toBe('("GrapplingGun","GuildChest")')
    expect(p.ServerPlayerMaxNum).toBe('8')
    expect(p.PalEggDefaultHatchingTime).toBe('0.000000')
    // reading back gives the same values
    expect(PALWORLD_SETTINGS_CODEC.read(out)).toMatchObject({ ServerName: 'Our "Pal" Place', DenyTechnologyList: 'GrapplingGun,GuildChest', ExpRate: '2.500000' })
    // every other key is untouched
    for (const [k, v] of Object.entries(parseOptionSettings(DEFAULT_FILE).raw)) if (!(k in changes)) expect(p[k], k).toBe(v)
  })

  it('sees "same value, other spelling" as no change', () => {
    const raw = PALWORLD_SETTINGS_CODEC.read(DEFAULT_FILE)
    expect(changedValues(SETTINGS_SCHEMA, raw, { ExpRate: 1, bIsPvP: false, ServerName: 'Default Palworld Server' })).toEqual({})
  })

  it('writes an empty block list like the default file, an empty platform list as ()', () => {
    expect(rawFromPlain('DenyTechnologyList', '')).toBe('')
    expect(rawFromPlain('CrossplayPlatforms', '')).toBe('()')
  })

  it('keeps the style of keys it does not know', () => {
    expect(rawFromPlain('NewThing', 'x', '"old"')).toBe('"x"')
    expect(rawFromPlain('NewTuple', 'A, B', '(A)')).toBe('(A,B)')
    expect(rawFromPlain('NewWord', 'Foo', 'Bar')).toBe('Foo')
    expect(plainFromRaw('NewTuple', '("a","b")')).toBe('a,b')
    expect(plainFromRaw('NewString', '"x"')).toBe('x')
  })

  it('normalises numbers and booleans', () => {
    expect(rawFromPlain('ExpRate', '3')).toBe('3.000000')
    // review L10: a value that isn't a number is refused, never written as typed (it could add
    // another OptionSettings entry)
    expect(() => rawFromPlain('ExpRate', 'abc')).toThrow(/needs a number/)
    expect(() => rawFromPlain('ExpRate', '1,RESTAPIEnabled=False')).toThrow(/needs a number/)
    expect(() => rawFromPlain('ServerPlayerMaxNum', '8,AdminPassword=x')).toThrow(/whole number/)
    expect(() => rawFromPlain('DeathPenalty', 'Item,RESTAPIEnabled=False')).toThrow()
    expect(() => rawFromPlain('SomeNewKey', '1,bIsPvP=True', '1')).toThrow()
    expect(rawFromPlain('SomeNewKey', '2', '1')).toBe('2')
    expect(rawFromPlain('ServerPlayerMaxNum', '8.7')).toBe('8')
    expect(rawFromPlain('bIsPvP', 'true')).toBe('True')
    expect(rawFromPlain('bIsPvP', 'off')).toBe('False')
  })
})

describe('initialSettingsText', () => {
  it('starts a new file from the shipped defaults without the sample comments', () => {
    const t = initialSettingsText(DEFAULT_FILE)
    expect(t.startsWith('[/Script/Pal.PalGameWorldSettings]\r\nOptionSettings=(Difficulty=None')).toBe(true)
    expect(t).not.toContain('; ')
    expect(initialSettingsText()).toBe(`[/Script/Pal.PalGameWorldSettings]\r\n${DEFAULT_OPTION_SETTINGS_LINE}\r\n`)
  })
})

describe('settingsIssues', () => {
  const ok = { ServerName: 'Friends', ServerPassword: 'join-me', AdminPassword: 'admin-secret', RESTAPIEnabled: true }

  it('accepts a sensible setup', () => {
    expect(settingsIssues(ok)).toEqual([])
  })

  it('needs the admin API and a separate admin password', () => {
    const keys = (v: Record<string, unknown>) => settingsIssues({ ...ok, ...v } as never).map(i => `${i.level}:${i.key}`)
    expect(keys({ AdminPassword: '' })).toContain('error:AdminPassword')
    expect(keys({ AdminPassword: 'join-me' })).toContain('error:AdminPassword')
    expect(keys({ RESTAPIEnabled: false })).toContain('error:RESTAPIEnabled')
    expect(keys({ ServerPassword: '' })).toEqual(['warning:ServerPassword'])
    expect(keys({ ServerName: 'a"b' })).toContain('error:ServerName')
    expect(keys({ ServerPlayerMaxNum: 64 })).toContain('error:ServerPlayerMaxNum')
  })

  it('explains settings that need a partner or slow things down', () => {
    const msgs = settingsIssues({ ...ok, bIsPvP: true, PalSpawnNumRate: 3, BaseCampWorkerMaxNum: 40, bHardcore: true, CrossplayPlatforms: ['Steam', 'Switch'], RCONEnabled: true, RCONPort: 8212 })
    const keys = msgs.map(m => m.key)
    expect(keys).toEqual(expect.arrayContaining(['bEnablePlayerToPlayerDamage', 'PalSpawnNumRate', 'BaseCampWorkerMaxNum', 'bHardcore', 'CrossplayPlatforms', 'RCONPort', 'RCONEnabled']))
    expect(settingsIssues({ ...ok, CrossplayPlatforms: [] }).map(m => m.message)).toContain('Pick at least one platform, or nobody can join.')
  })
})
