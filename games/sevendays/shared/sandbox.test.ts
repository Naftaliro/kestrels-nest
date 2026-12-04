import { describe, it, expect } from 'vitest'
import { readFileSync } from 'fs'
import { join } from 'path'
import { decodeSandboxCode, encodeSandboxCode, sandboxCodeProblem, presetForCode, parseSandboxOptions, describeOptions, DIFFICULTY_PRESETS, DEFAULT_SANDBOX_CODE } from './sandbox'

describe('the V3 game rules code (SandboxCode)', () => {
  it('decodes the default (Adventurer) as the server reported it', () => {
    // gso on V3.4.0: Ranged/Melee/Block/Terrain 9/150%, IncomingDamage 5/75%, AISmellMode 2/Jog
    expect(decodeSandboxCode(DEFAULT_SANDBOX_CODE)).toEqual({ version: 0, entries: [
      { option: 0, step: 9 }, { option: 1, step: 9 }, { option: 2, step: 9 }, { option: 3, step: 9 }, { option: 17, step: 5 }, { option: 39, step: 2 },
    ] })
    expect(encodeSandboxCode(decodeSandboxCode(DEFAULT_SANDBOX_CODE)!.entries)).toBe(DEFAULT_SANDBOX_CODE)
    expect(decodeSandboxCode('A')).toEqual({ version: 0, entries: [] })
  })
  it('refuses what the game would not take', () => {
    expect(decodeSandboxCode('AAAJAB')).toBeNull()
    expect(decodeSandboxCode('AAAJAAJ')).toBeNull()
    expect(decodeSandboxCode('aaaj')).toBeNull()
    expect(sandboxCodeProblem('')).toMatch(/Paste the code/)
    expect(sandboxCodeProblem('AAA1')).toMatch(/only letters/)
    expect(sandboxCodeProblem('AAAJA')).toMatch(/whole code/)
    expect(sandboxCodeProblem('AAAJABJACJADJARFBNC')).toBeNull()
  })
  it('knows the six difficulties, Warrior with or without the default smell setting', () => {
    expect(DIFFICULTY_PRESETS.map(p => p.id)).toEqual(['scavenger', 'adventurer', 'nomad', 'warrior', 'survivalist', 'insane'])
    for (const p of DIFFICULTY_PRESETS) expect(presetForCode(p.code)?.id).toBe(p.id)
    expect(presetForCode('AAAGABGACGADGARJBND')?.id).toBe('warrior')
    expect(presetForCode('AAAJABJACJADJARFBNCBAB')).toBeUndefined()
    expect(presetForCode('nonsense')).toBeUndefined()
  })
  it('reads getsandboxoptions and says what differs in plain words', () => {
    // what the V3.4.0 server printed for Survivalist (docs/SEVENDAYS.md)
    const lines = [
      'Sandbox Code: AAAEABEACEADEARKBNE',
      'Sandbox Options:',
      'Option RangedDamage: 4/65% (default: 7/100%)',
      'Option MeleeDamage: 4/65% (default: 7/100%)',
      'Option IncomingDamage: 10/200% (default: 7/100%)',
      'Option AISmellMode: 4/Sprint (default: 3/Run)',
      'Option XPMultiplier: 7/100% (default: 7/100%)',
    ]
    const r = parseSandboxOptions(lines)
    expect(r.code).toBe('AAAEABEACEADEARKBNE')
    expect(r.options).toHaveLength(5)
    expect(describeOptions(r.options)).toEqual([
      'Your damage with guns and bows: 65% (normally 100%)',
      'Your melee damage: 65% (normally 100%)',
      'Damage you take: 200% (normally 100%)',
      'Zombies smell you when you: Sprint (normally Run)',
    ])
    expect(parseSandboxOptions(['*** GROUP ***', 'Option FooBar: 1/On (default: 0/Off)']).options[0]).toMatchObject({ group: 'GROUP', name: 'FooBar' })
    expect(describeOptions(parseSandboxOptions(['Option FooBar: 1/On (default: 0/Off)']).options)).toEqual(['Foo Bar: On (normally Off)'])
  })
})

describe('the real console answer', () => {
  it('reads getsandboxoptions from the V3.4.0 server (banner and log lines mixed in)', () => {
    const text = readFileSync(join(__dirname, 'fixtures', 'telnet-v3.4.0.txt'), 'utf-8')
    const gso = text.split('# version')[0].split(/\r?\n/)
    const r = parseSandboxOptions(gso)
    expect(r.code).toBe('AAAGABGACGADGARJ')
    expect(presetForCode(r.code!)?.id).toBe('warrior')
    expect(r.options.map(o => `${o.name}=${o.label}`)).toEqual(['RangedDamage=85%', 'MeleeDamage=85%', 'BlockDamage=85%', 'TerrainDamage=85%', 'IncomingDamage=150%'])
    expect(r.options[0].group).toBe('GENERAL')
  })
})
