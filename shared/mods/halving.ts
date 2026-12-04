// "Find the broken mod": guided halving. Turn off half the mods, start the game, ask "still
// broken?", keep the half that's guilty, repeat. Pure logic (the wizard in core/main/mods
// runs it on a temporary copy of the profile; this file never touches anything).
//
// Rules:
// - A mod never runs without what it requires: every test turns on the mod's requirements
//   too (the "closure"), so a missing library is never mistaken for the culprit.
// - Halves are split in dependency order (libraries first), so the first half carries its
//   own requirements.
// - Both halves fine means two mods only break together: then one half stays on while the
//   other is halved (finds one of the pair), then the other way round (finds its partner).
// - Step 0 runs with every mod off: still broken there means it isn't a mod at all.
// - Quick mode (optional; thorough is the default): when the first half works, the second
//   half is taken as guilty without starting the game with it, so each round is one start.
//   That's only right when one mod is to blame: two mods that clash look like "one of these".
//   So a quick run that skipped a test ends with one more start, just the mod it found (and
//   what it needs): broken = found it; works = it takes more than one mod ("try the thorough
//   check"), never a wrong answer.
//
// Invariant: turning on closure(keep + suspects) reproduces the problem.

export interface HalvingMod {
  id: string
  name?: string
  requires?: string[]
}

export type HalvingResult =
  | { kind: 'one'; mod: string; needs: string[] }
  | { kind: 'pair'; mods: [string, string]; needs: string[] }
  // quickMiss: a quick check couldn't pin it on one mod (most likely two that clash)
  | { kind: 'many'; mods: string[]; quickMiss?: boolean }
  | { kind: 'not-mods' }

export interface HalvingState {
  // the mods that were on when it started, in order
  all: string[]
  requires: Record<string, string[]>
  suspects: string[]
  // stay on in every test: requirements a half can't run without, or the half that's kept on
  // while looking for the other mod of a pair
  keep: string[]
  phase: 'vanilla' | 'single' | 'pairA' | 'pairB' | 'confirm'
  // 'quick': fewer starts, no pair search (see above). Missing = thorough
  mode?: HalvingMode
  // quick mode took a half as guilty without testing it, so the end needs a check
  assumed?: boolean
  // the split being tested; stage says which half is on right now
  split: { a: string[]; b: string[]; stage: 'a' | 'b' } | null
  // pair search: what keep was before it, the other half, and the first mod found
  pair?: { baseKeep: string[]; other: string[]; found?: string }
  tests: number
  result?: HalvingResult
}

export interface HalvingTest {
  // every mod that's on in this test (requirements included)
  enabled: string[]
  // the suspects among them
  testing: string[]
  // plain words for the wizard
  label: string
}

export type HalvingMode = 'thorough' | 'quick'

const uniq = (xs: string[]) => [...new Set(xs)]

// x and everything it needs, as far as the mods in `all` go (unknown requirements: the game
// says it's missing either way, so they're left out)
export function closure(ids: string[], requires: Record<string, string[]>, all: string[]): string[] {
  const known = new Set(all)
  const out = new Set<string>()
  const visit = (id: string) => {
    if (out.has(id) || !known.has(id)) return
    out.add(id)
    for (const r of requires[id] || []) visit(r)
  }
  ids.forEach(visit)
  // in the original order
  return all.filter(id => out.has(id))
}

// requirements before the mods that need them, otherwise as listed (a loop: as listed)
export function dependencyOrder(ids: string[], requires: Record<string, string[]>): string[] {
  const inSet = new Set(ids)
  const out: string[] = []
  const done = new Set<string>()
  const visiting = new Set<string>()
  const visit = (id: string) => {
    if (done.has(id) || visiting.has(id)) return
    visiting.add(id)
    for (const r of requires[id] || []) if (inSet.has(r)) visit(r)
    visiting.delete(id)
    done.add(id)
    out.push(id)
  }
  ids.forEach(visit)
  return out
}

function nextSplit(s: HalvingState): HalvingState {
  if (s.result) return { ...s, split: null }
  const ordered = dependencyOrder(s.suspects, s.requires)
  const half = Math.ceil(ordered.length / 2)
  return { ...s, split: { a: ordered.slice(0, half), b: ordered.slice(half), stage: 'a' } }
}

export function startHalving(mods: HalvingMod[], mode: HalvingMode = 'thorough'): HalvingState {
  const all = uniq(mods.map(m => m.id))
  const requires: Record<string, string[]> = {}
  for (const m of mods) requires[m.id] = uniq((m.requires || []).filter(r => r !== m.id))
  const base: HalvingState = { all, requires, suspects: all, keep: [], phase: 'vanilla', split: null, tests: 0, ...(mode === 'quick' ? { mode } : {}) }
  if (!all.length) return { ...base, result: { kind: 'not-mods' } }
  return base
}

export function currentTest(s: HalvingState): HalvingTest | null {
  if (s.result) return null
  if (s.phase === 'vanilla') return { enabled: [], testing: [], label: 'Every mod off' }
  if (s.phase === 'confirm') {
    const enabled = closure([...s.keep, ...s.suspects], s.requires, s.all)
    return { enabled, testing: s.suspects, label: 'Only the mod it found (to make sure)' }
  }
  if (!s.split) return null
  const half = s.split.stage === 'a' ? s.split.a : s.split.b
  const enabled = closure([...s.keep, ...half], s.requires, s.all)
  const testing = enabled.filter(id => s.suspects.includes(id))
  return { enabled, testing, label: `${testing.length} of the ${s.suspects.length} suspects on` }
}

// When a half can't run without (some of) the other half, the first half's members it needs
// are carried along (they were shown fine alone) and the second half becomes the suspects
function carryOrTest(s: HalvingState, split: NonNullable<HalvingState['split']>): HalvingState {
  const testB = closure([...s.keep, ...split.b], s.requires, s.all).filter(id => s.suspects.includes(id))
  if (testB.length === s.suspects.length) {
    const carried = split.a.filter(id => testB.includes(id))
    return settle({ ...s, suspects: split.b, keep: uniq([...s.keep, ...carried]) })
  }
  return { ...s, split: { ...split, stage: 'b' } }
}

// after the suspects changed: done, on to the pair's second mod, or the next split
function settle(s: HalvingState): HalvingState {
  if (s.suspects.length === 0) return { ...s, split: null, result: { kind: 'many', mods: s.all } }
  if (s.suspects.length > 1) return nextSplit(s)
  const mod = s.suspects[0]
  // quick mode guessed on the way: one start with just this mod to be sure
  if (s.phase === 'single' && s.assumed) return { ...s, phase: 'confirm', split: null }
  if (s.phase === 'single') {
    const needs = closure([...s.keep, mod], s.requires, s.all).filter(id => id !== mod)
    return { ...s, split: null, result: { kind: 'one', mod, needs } }
  }
  if (s.phase === 'pairA' && s.pair) {
    const pair = { ...s.pair, found: mod }
    const keep = uniq([...pair.baseKeep, mod])
    const next: HalvingState = { ...s, phase: 'pairB', pair, keep, suspects: pair.other }
    return settle(next)
  }
  if (s.phase === 'pairB' && s.pair?.found) {
    const mods: [string, string] = [s.pair.found, mod]
    const needs = closure([...s.pair.baseKeep, ...mods], s.requires, s.all).filter(id => !mods.includes(id))
    return { ...s, split: null, result: { kind: 'pair', mods, needs } }
  }
  return { ...s, split: null, result: { kind: 'many', mods: s.suspects } }
}

// The user's answer to the current test: is it still broken with this set on?
export function answer(s: HalvingState, broken: boolean): HalvingState {
  if (s.result) return s
  const tests = s.tests + 1
  if (s.phase === 'vanilla') {
    if (broken) return { ...s, tests, split: null, result: { kind: 'not-mods' } }
    return settle({ ...s, tests, phase: 'single' })
  }
  if (s.phase === 'confirm') {
    const mod = s.suspects[0]
    if (broken) {
      const needs = closure([...s.keep, mod], s.requires, s.all).filter(id => id !== mod)
      return { ...s, tests, result: { kind: 'one', mod, needs } }
    }
    return { ...s, tests, result: { kind: 'many', mods: s.all, quickMiss: true } }
  }
  if (!s.split) return s
  const test = currentTest(s)!
  const now = { ...s, tests }
  if (broken) {
    const suspects = test.testing
    // requirements pulled every suspect in, so this told nothing new: stop with what's left
    if (suspects.length >= s.suspects.length) {
      return { ...now, split: null, result: { kind: 'many', mods: uniq([...(s.pair?.found ? [s.pair.found] : []), ...s.suspects]) } }
    }
    return settle({ ...now, suspects })
  }
  if (s.split.stage === 'a' && s.mode === 'quick' && s.phase === 'single') {
    // quick: the first half works, so the second is taken as guilty without a start of its own
    // (what it needs from the first half stays on: those were just shown fine)
    const { a, b } = s.split
    const needB = closure([...s.keep, ...b], s.requires, s.all)
    return settle({ ...now, suspects: b, keep: uniq([...s.keep, ...a.filter(id => needB.includes(id))]), assumed: true })
  }
  if (s.split.stage === 'a') return carryOrTest(now, s.split)
  // both halves fine on their own: it takes a mod from each
  if (s.phase === 'single') {
    const { a, b } = s.split
    return settle({ ...now, phase: 'pairA', pair: { baseKeep: s.keep, other: b }, keep: uniq([...s.keep, ...b]), suspects: a })
  }
  // three or more mods only break together: stop here with what's left
  return { ...now, split: null, result: { kind: 'many', mods: uniq([...(s.pair?.found ? [s.pair.found] : []), ...s.suspects]) } }
}

// how many more tests, roughly (for "about 4 more starts")
export function testsLeft(s: HalvingState): number {
  if (s.result) return 0
  const n = s.suspects.length
  const levels = n <= 1 ? 0 : Math.ceil(Math.log2(n))
  if (s.phase === 'confirm') return 1
  // quick: one start a round, and (most of the time) the final check
  const confirm = s.mode === 'quick' && n > 1 ? 1 : 0
  return (s.phase === 'vanilla' ? 1 : 0) + levels + confirm + (s.phase === 'pairA' ? Math.ceil(Math.log2(Math.max(2, s.pair?.other.length || 2))) : 0)
}
