import { describe, it, expect } from 'vitest'
import { readFileSync } from 'fs'
import { join } from 'path'
import { decodeValue, parseOptionSettings, quote, splitTopLevel, tupleItems, unquote, updateOptionSettings } from './optionSettings'

const DEFAULT_FILE = readFileSync(join(__dirname, 'fixtures', 'DefaultPalWorldSettings.ini'), 'utf8')

describe('parseOptionSettings', () => {
  it('reads every key of the real DefaultPalWorldSettings.ini (v1.0.5)', () => {
    const p = parseOptionSettings(DEFAULT_FILE)
    expect(p.problems).toEqual([])
    expect(p.entries).toHaveLength(122)
    expect(p.raw.ServerName).toBe('"Default Palworld Server"')
    expect(p.raw.CrossplayPlatforms).toBe('(Steam,Xbox,PS5,Mac)')
    expect(p.raw.DenyTechnologyList).toBe('')
    expect(p.raw.ExpRate).toBe('1.000000')
    expect(p.raw.PhysicsActiveDropItemMaxNum).toBe('-1')
    expect(p.raw.BanListURL).toBe('"https://b.palworldgame.com/api/banlist.txt"')
    expect(p.raw.bAllowEnemyCampSpawnNearBaseCamp).toBe('False')
    expect(p.entries[0]).toEqual({ key: 'Difficulty', raw: 'None' })
  })

  it('keeps commas and parentheses inside quotes and nested tuples', () => {
    const p = parseOptionSettings('[/Script/Pal.PalGameWorldSettings]\nOptionSettings=(ServerName="a, (b)",DenyTechnologyList=("PALBOX","RepairBench"),X=((1,2),(3,4)),Y="say \\"hi\\"")')
    expect(p.raw).toEqual({ ServerName: '"a, (b)"', DenyTechnologyList: '("PALBOX","RepairBench")', X: '((1,2),(3,4))', Y: '"say \\"hi\\""' })
  })

  it('reports files the server would ignore or misread', () => {
    expect(parseOptionSettings('').problems).toEqual([])
    expect(parseOptionSettings('[/Script/Pal.PalGameWorldSettings]\n').problems[0]).toMatch(/no OptionSettings/)
    expect(parseOptionSettings('OptionSettings=(ExpRate=2.0)').problems[0]).toMatch(/not under/)
    expect(parseOptionSettings('[/Script/Pal.PalGameWorldSettings]\nOptionSettings=(ExpRate=2.0').problems[0]).toMatch(/closing/)
    expect(parseOptionSettings('[/Script/Pal.PalGameWorldSettings]\nOptionSettings=(ExpRate=2.0,ExpRate=3.0)').problems[0]).toMatch(/twice/)
    expect(parseOptionSettings('[/Script/Pal.PalGameWorldSettings]\nOptionSettings=ExpRate=2.0').problems[0]).toMatch(/start with/)
  })

  it('prefers the line in the right section', () => {
    const p = parseOptionSettings('OptionSettings=(ExpRate=9.0)\n[/Script/Pal.PalGameWorldSettings]\nOptionSettings=(ExpRate=2.0)\n')
    expect(p.raw.ExpRate).toBe('2.0')
  })
})

describe('updateOptionSettings', () => {
  it('round-trips the real file exactly when nothing changes', () => {
    expect(updateOptionSettings(DEFAULT_FILE, {})).toBe(DEFAULT_FILE)
  })

  it('changes only the value it was asked to, keeping comments, CRLF and order', () => {
    const out = updateOptionSettings(DEFAULT_FILE, { ExpRate: '2.000000', ServerName: '"Friends"' })
    expect(out.split('ExpRate=2.000000').length).toBe(2)
    expect(out).toContain('ServerName="Friends",ServerDescription=""')
    expect(out.replace('ExpRate=2.000000', 'ExpRate=1.000000').replace('ServerName="Friends"', 'ServerName="Default Palworld Server"')).toBe(DEFAULT_FILE)
    expect(out.startsWith('; This configuration file')).toBe(true)
    expect(out.includes('\r\n')).toBe(true)
  })

  it('appends new keys, removes keys with null, keeps unknown keys', () => {
    const src = '[/Script/Pal.PalGameWorldSettings]\nOptionSettings=(FutureKey=(A=1,B="x"),ExpRate=1.000000)\n'
    const out = updateOptionSettings(src, { ExpRate: null, DeathPenalty: 'None' })
    expect(out).toBe('[/Script/Pal.PalGameWorldSettings]\nOptionSettings=(FutureKey=(A=1,B="x"),DeathPenalty=None)\n')
  })

  it('keeps spacing a hand-edited file has', () => {
    const src = '[/Script/Pal.PalGameWorldSettings]\nOptionSettings=( ExpRate = 1.0 , bIsPvP=False )\n'
    expect(updateOptionSettings(src, { ExpRate: '3.0' })).toBe('[/Script/Pal.PalGameWorldSettings]\nOptionSettings=( ExpRate = 3.0 , bIsPvP=False )\n')
  })

  it('creates the section and line in an empty or comment-only file', () => {
    expect(updateOptionSettings('', { ServerPassword: '"pw"' })).toBe('[/Script/Pal.PalGameWorldSettings]\nOptionSettings=(ServerPassword="pw")\n')
    expect(updateOptionSettings('; notes\r\n', { ExpRate: '2.000000' })).toBe('; notes\r\n[/Script/Pal.PalGameWorldSettings]\r\nOptionSettings=(ExpRate=2.000000)\r\n')
  })

  it('updates a duplicated key everywhere and repairs a missing ")"', () => {
    const out = updateOptionSettings('[/Script/Pal.PalGameWorldSettings]\nOptionSettings=(ExpRate=1.0,ExpRate=2.0', { ExpRate: '5.0' })
    expect(out).toBe('[/Script/Pal.PalGameWorldSettings]\nOptionSettings=(ExpRate=5.0,ExpRate=5.0)')
  })

  it('keeps a BOM and refuses line breaks and bad key names', () => {
    expect(updateOptionSettings('﻿[/Script/Pal.PalGameWorldSettings]\nOptionSettings=(A=1)', { A: '2' })).toBe('﻿[/Script/Pal.PalGameWorldSettings]\nOptionSettings=(A=2)')
    expect(() => updateOptionSettings('', { A: '"x\ny"' })).toThrow(/line break/)
    expect(() => updateOptionSettings('', { 'A=B': '1' })).toThrow(/setting name/)
  })
})

describe('values', () => {
  it('decodes every value shape the file uses', () => {
    expect(decodeValue('')).toEqual({ kind: 'empty' })
    expect(decodeValue('True')).toEqual({ kind: 'bool', value: true })
    expect(decodeValue('false')).toEqual({ kind: 'bool', value: false })
    expect(decodeValue('1.000000')).toEqual({ kind: 'number', value: 1 })
    expect(decodeValue('-1')).toEqual({ kind: 'number', value: -1 })
    expect(decodeValue('ItemAndEquipment')).toEqual({ kind: 'word', value: 'ItemAndEquipment' })
    expect(decodeValue('"a\\"b"')).toEqual({ kind: 'string', value: 'a"b' })
    expect(decodeValue('(Steam,Xbox)')).toEqual({ kind: 'tuple', items: [{ kind: 'word', value: 'Steam' }, { kind: 'word', value: 'Xbox' }] })
    expect(decodeValue('()')).toEqual({ kind: 'tuple', items: [] })
  })

  it('quotes and unquotes symmetrically', () => {
    for (const s of ['', 'plain', 'with "quotes"', 'back\\slash', 'a,b(c)']) expect(unquote(quote(s))).toBe(s)
    expect(unquote('bare')).toBe('bare')
  })

  it('lists tuple items without quotes', () => {
    expect(tupleItems('("PALBOX","RepairBench")')).toEqual(['PALBOX', 'RepairBench'])
    expect(tupleItems('(Steam,Xbox,PS5,Mac)')).toEqual(['Steam', 'Xbox', 'PS5', 'Mac'])
    expect(tupleItems('')).toEqual([])
    expect(tupleItems('"one"')).toEqual(['one'])
  })

  it('splits only at top-level commas and keeps the pieces exact', () => {
    const body = 'a=1, b="x,y" ,c=(1,(2,3))'
    expect(splitTopLevel(body)).toEqual(['a=1', ' b="x,y" ', 'c=(1,(2,3))'])
    expect(splitTopLevel(body).join(',')).toBe(body)
  })
})
