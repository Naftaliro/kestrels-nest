import { describe, it, expect } from 'vitest'
import { startHalving, currentTest, answer, closure, dependencyOrder, testsLeft, type HalvingMod, type HalvingState, type HalvingMode } from './halving'

// runs the wizard against a rule that says whether a set of mods is broken
function solve(mods: HalvingMod[], isBroken: (on: Set<string>) => boolean, guard = 50, mode: HalvingMode = 'thorough') {
  let s: HalvingState = startHalving(mods, mode)
  const seen: string[][] = []
  while (!s.result && guard-- > 0) {
    const t = currentTest(s)!
    // every test must carry each mod's requirements
    for (const id of t.enabled) for (const r of s.requires[id] || []) if (s.all.includes(r)) expect(t.enabled).toContain(r)
    seen.push(t.enabled)
    s = answer(s, isBroken(new Set(t.enabled)))
  }
  return { s, seen }
}

const many = (n: number): HalvingMod[] => Array.from({ length: n }, (_, i) => ({ id: `m${i}` }))

describe('halving: find the broken mod', () => {
  it('finds one culprit among 16 mods: vanilla + 4 starts at best, 9 at worst', () => {
    const best = solve(many(16), on => on.has('m0'))
    expect(best.s.result).toEqual({ kind: 'one', mod: 'm0', needs: [] })
    expect(best.seen[0]).toEqual([]) // step 0: every mod off
    expect(best.s.tests).toBe(5)
    // a guilty second half costs a second start per round (that start is what spots pairs)
    const worst = solve(many(16), on => on.has('m15'))
    expect(worst.s.result).toMatchObject({ kind: 'one', mod: 'm15' })
    expect(worst.s.tests).toBe(9)
  })

  it('says it is not a mod when the game is broken with every mod off', () => {
    const { s } = solve(many(8), () => true)
    expect(s.result).toEqual({ kind: 'not-mods' })
    expect(s.tests).toBe(1)
  })

  it('works for every position and odd sizes', () => {
    for (const n of [1, 2, 3, 5, 7, 13]) {
      for (let k = 0; k < n; k++) {
        const { s } = solve(many(n), on => on.has(`m${k}`))
        expect(s.result, `${n}/${k}`).toMatchObject({ kind: 'one', mod: `m${k}` })
        expect(s.tests).toBeLessThanOrEqual(1 + 2 * Math.ceil(Math.log2(Math.max(2, n))))
      }
    }
  })

  it('never runs a mod without what it requires, and names what the culprit needs', () => {
    const mods: HalvingMod[] = [
      { id: 'BetterUI', requires: ['Jotunn'] },
      { id: 'Jotunn' },
      { id: 'Epic', requires: ['Jotunn', 'Lib'] },
      { id: 'Lib' },
      { id: 'Plant' },
      { id: 'Map' },
    ]
    const { s } = solve(mods, on => on.has('Epic'))
    expect(s.result).toMatchObject({ kind: 'one', mod: 'Epic' })
    expect((s.result as { needs: string[] }).needs.sort()).toEqual(['Jotunn', 'Lib'])
  })

  it('finds a library that is broken itself', () => {
    const mods: HalvingMod[] = [{ id: 'A', requires: ['Lib'] }, { id: 'B', requires: ['Lib'] }, { id: 'Lib' }, { id: 'C' }]
    const { s } = solve(mods, on => on.has('Lib'))
    expect(s.result).toMatchObject({ kind: 'one', mod: 'Lib' })
  })

  it('carries requirements when the guilty half cannot run without the other half', () => {
    // a chain: Top needs Mid needs Base; only Top is broken
    const mods: HalvingMod[] = [{ id: 'Top', requires: ['Mid'] }, { id: 'Mid', requires: ['Base'] }, { id: 'Base' }]
    const { s } = solve(mods, on => on.has('Top'))
    expect(s.result).toMatchObject({ kind: 'one', mod: 'Top' })
    expect((s.result as { needs: string[] }).needs.sort()).toEqual(['Base', 'Mid'])
  })

  it('finds two mods that only break together', () => {
    const { s } = solve(many(12), on => on.has('m2') && on.has('m9'))
    expect(s.result?.kind).toBe('pair')
    expect((s.result as { mods: string[] }).mods.sort()).toEqual(['m2', 'm9'])
  })

  it('finds a pair across halves with requirements', () => {
    const mods: HalvingMod[] = [{ id: 'Lib' }, { id: 'X', requires: ['Lib'] }, { id: 'Y' }, { id: 'Z', requires: ['Lib'] }, { id: 'W' }, { id: 'V' }]
    const { s } = solve(mods, on => on.has('X') && on.has('V'))
    expect(s.result?.kind).toBe('pair')
    expect((s.result as { mods: string[] }).mods.sort()).toEqual(['V', 'X'])
  })

  it('stops with a short list when three mods only break together', () => {
    const { s } = solve(many(8), on => on.has('m0') && on.has('m4') && on.has('m6'))
    expect(s.result?.kind).toBe('many')
    const left = (s.result as { mods: string[] }).mods
    expect(left.length).toBeLessThan(8)
  })

  it('has nothing to do for an empty profile', () => {
    expect(startHalving([]).result).toEqual({ kind: 'not-mods' })
  })

  it('keeps the profile order and pulls requirements first', () => {
    expect(dependencyOrder(['A', 'B', 'C'], { A: ['C'], B: [] })).toEqual(['C', 'A', 'B'])
    // a loop doesn't hang
    expect(dependencyOrder(['A', 'B'], { A: ['B'], B: ['A'] }).sort()).toEqual(['A', 'B'])
    expect(closure(['A'], { A: ['B', 'Missing'], B: ['C'] }, ['A', 'B', 'C', 'D'])).toEqual(['A', 'B', 'C'])
  })

  it('estimates the starts left', () => {
    const s = startHalving(many(16))
    expect(testsLeft(s)).toBe(5)
    expect(testsLeft(answer(s, false))).toBe(4)
  })
})

describe('halving: the quick check', () => {
  const quick = (mods: HalvingMod[], isBroken: (on: Set<string>) => boolean) => solve(mods, isBroken, 50, 'quick')

  it('is the default only when asked for', () => {
    expect(startHalving(many(4)).mode).toBeUndefined()
    expect(startHalving(many(4), 'quick').mode).toBe('quick')
  })

  it('takes one start a round, plus one to make sure when it guessed', () => {
    // the second half guilty every round: thorough needs 9 starts for 16 mods, quick 6
    const r = quick(many(16), on => on.has('m15'))
    expect(r.s.result).toMatchObject({ kind: 'one', mod: 'm15' })
    expect(r.s.tests).toBe(6)
    // the last start is just the mod it found
    expect(r.seen[r.seen.length - 1]).toEqual(['m15'])
    // first half guilty every round: nothing was guessed, so no extra start
    const best = quick(many(16), on => on.has('m0'))
    expect(best.s.result).toEqual({ kind: 'one', mod: 'm0', needs: [] })
    expect(best.s.tests).toBe(5)
  })

  it('finds a single culprit anywhere, with what it needs', () => {
    for (const n of [2, 3, 5, 8, 13]) {
      for (let k = 0; k < n; k++) {
        const { s } = quick(many(n), on => on.has(`m${k}`))
        expect(s.result).toMatchObject({ kind: 'one', mod: `m${k}` })
      }
    }
    const mods: HalvingMod[] = [{ id: 'lib' }, { id: 'a', requires: ['lib'] }, { id: 'b' }, { id: 'c', requires: ['lib'] }]
    const { s } = quick(mods, on => on.has('c'))
    expect(s.result).toEqual({ kind: 'one', mod: 'c', needs: ['lib'] })
  })

  it("doesn't blame one mod for two that clash: it says so instead", () => {
    const { s } = quick(many(8), on => on.has('m1') && on.has('m6'))
    expect(s.result).toMatchObject({ kind: 'many', quickMiss: true })
    // the thorough check finds the pair
    expect(solve(many(8), on => on.has('m1') && on.has('m6')).s.result).toMatchObject({ kind: 'pair' })
  })

  it('counts the starts left with the final check', () => {
    const s = answer(startHalving(many(8), 'quick'), false)
    expect(testsLeft(s)).toBe(4)
  })
})
