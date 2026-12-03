import { describe, it, expect } from 'vitest'
import { readFileSync } from 'fs'
import { join } from 'path'
import { readClientConsole, type ClientLogMod } from './clientCrash'

const fixture = (n: string) => readFileSync(join(__dirname, 'fixtures', n), 'utf-8')

const MODS: ClientLogMod[] = [
  { id: 'tsarslib', name: "Tsar's Common Library", workshopId: '2392709985' },
  { id: 'BetterSortCC', name: 'Better Sorting', workshopId: '2313387159' },
  { id: 'SpnCloth', name: "Spongie's Clothing", workshopId: '2087000001' },
  { id: 'ModManager', name: 'Mod Manager', workshopId: '2694448564' },
]

describe('Project Zomboid: likely culprits from console.txt', () => {
  it('finds the mod behind Lua stack traces and script errors, and says the game ran out of memory', () => {
    const r = readClientConsole(fixture('console-client-broken.txt'), MODS)
    expect(r.crashed).toBe(true)
    expect(r.summary).toBe('the game ran out of memory, 2 mods logged errors')
    expect(r.suspects.map(s => s.modId)).toEqual(['BetterSortCC', 'SpnCloth'])
    expect(r.suspects[0]).toMatchObject({ name: 'Better Sorting', reasons: ['threw 2 script errors'] })
    expect(r.suspects[0].evidence[0]).toMatch(/non-table: null.*\(x2\)/)
    expect(r.suspects[1]).toMatchObject({ reasons: ['logged 1 other error'] })
    // the AnimSets "missing folder" noise doesn't blame tsarslib
    expect(r.suspects.some(s => s.modId === 'tsarslib')).toBe(false)
  })

  it('a normal session is clean despite the usual noise', () => {
    expect(readClientConsole(fixture('console-client-clean.txt'), MODS)).toEqual({ crashed: false, summary: 'No mod problems in the log.', suspects: [] })
  })
})
