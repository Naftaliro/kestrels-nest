import { describe, it, expect } from 'vitest'
import { parseIni, updateIni } from './ini'
import { parseFlatJson, updateFlatJson } from './json'
import { codecFor, FORM_FORMATS, formEditable } from './index'

const CRLF = String.fromCharCode(13, 10)
const BOM = String.fromCharCode(0xfeff)

const PZ_INI = [
  '# Players can hurt and kill each other',
  'PVP=true',
  '',
  '# Clients may join without already having a character',
  'PauseEmpty=true',
  'Mods=ModA;ModB',
  'PublicName=My  Server ',
  'PVP=false',
  '',
].join(CRLF)

describe('ini', () => {
  it("reads key=value lines, skipping comments, and the last copy of a key wins (it's the one the game reads)", () => {
    const { values, entries } = parseIni(PZ_INI)
    expect(values).toEqual({ PVP: 'false', PauseEmpty: 'true', Mods: 'ModA;ModB', PublicName: 'My  Server ' })
    expect(entries.map(e => e.key)).toEqual(['PVP', 'PauseEmpty', 'Mods', 'PublicName', 'PVP'])
  })

  it('changes values in place and keeps comments, order and CRLF line endings', () => {
    const out = updateIni(PZ_INI, { PauseEmpty: 'false', PVP: 'true' })
    expect(out.split(CRLF)).toEqual([
      '# Players can hurt and kill each other',
      'PVP=true',
      '',
      '# Clients may join without already having a character',
      'PauseEmpty=false',
      'Mods=ModA;ModB',
      'PublicName=My  Server ',
      'PVP=true',
      '',
    ])
  })

  it('adds missing keys at the end', () => {
    expect(updateIni('A=1\n', { B: '2' })).toBe('A=1\nB=2\n')
    expect(updateIni('A=1', { B: '2' })).toBe('A=1\nB=2')
  })

  it('reads [sections] as Section.key and adds new keys to the right section', () => {
    const text = '[Server]\nname=x\n\n[World]\nseed=1\n'
    expect(parseIni(text).values).toEqual({ 'Server.name': 'x', 'World.seed': '1' })
    expect(updateIni(text, { 'Server.port': '2456', 'World.seed': '2', 'Extra.on': 'true' })).toBe('[Server]\nname=x\nport=2456\n\n[World]\nseed=2\n\n[Extra]\non=true\n')
  })

  it('ignores a BOM and refuses a value with a line break in it', () => {
    expect(parseIni(`${BOM}A=1`).values).toEqual({ A: '1' })
    expect(() => updateIni('A=1', { A: 'x\nB=2' })).toThrow(/line break/)
  })
})

describe('json', () => {
  it('reads top-level and one-deep settings as strings', () => {
    expect(parseFlatJson('{"a":1,"b":true,"c":"x","d":{"e":2},"f":[1,2]}')).toEqual({ a: '1', b: 'true', c: 'x', 'd.e': '2', f: '1,2' })
    expect(parseFlatJson('not json')).toEqual({})
  })

  it('writes values back as the type they were, keeping the indent', () => {
    const text = '{\n    "a": 1,\n    "b": true,\n    "d": {\n        "e": 2\n    }\n}\n'
    const out = updateFlatJson(text, { a: '5', b: 'false', 'd.e': '3', n: '7' })
    expect(JSON.parse(out)).toEqual({ a: 5, b: false, d: { e: 3 }, n: 7 })
    expect(out).toMatch(/^\{\n {4}"a": 5,/)
    expect(out.endsWith('}\n')).toBe(true)
  })
})

describe('codec registry', () => {
  it('has a form codec for ini, kv and json, and none for the rest (raw editor only)', () => {
    expect(FORM_FORMATS.sort()).toEqual(['ini', 'json', 'kv'])
    expect(codecFor('lua')).toBeNull()
    expect(codecFor('ini')!.read('A=1')).toEqual({ A: '1' })
  })
})

describe('formEditable', () => {
  it('opens a form for a schema in a format with a codec, or with a codec of the game', () => {
    expect(formEditable({ schema: { fields: [] }, format: 'ini' })).toBe(true)
    expect(formEditable({ schema: { fields: [] }, format: 'xml' })).toBe(false)
    expect(formEditable({ schema: { fields: [] }, format: 'xml', gameCodec: true })).toBe(true)
    expect(formEditable({ format: 'xml', gameCodec: true })).toBe(false)
    expect(formEditable({ format: 'ini' })).toBe(false)
  })
})
