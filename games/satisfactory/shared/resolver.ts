// Picking versions for a set of mods: every mod's dependencies (SML included), each version's
// range on the game build, and the targets it has to run on. Rules from ficsit.app's own
// resolver (satisfactorymodding/ficsit-resolver, source.go):
//   - a version "fits the targets" when it has every required target; a mod that isn't
//     required_on_remote (server-only or client-only) fits when it has all client targets OR all
//     server targets asked for
//   - non-optional dependencies must be there and match; optional ones only constrain the
//     version when that mod is in the set anyway
//   - newest first, releases before prereleases; versions already installed are kept when they
//     still fit (so adding one mod doesn't update everything)
// Backtracking search, capped. Pure: versions come from a callback.

import type { ModTargetName } from './constants'
import type { ModVersion } from './ficsit'
import { cmp, parseVersion, satisfies } from './semver'

export interface Wanted { reference: string; range?: string }

export type Resolution =
  | { ok: true; mods: Record<string, ModVersion> }
  | { ok: false; problem: string }

const CLIENT: ModTargetName[] = ['Windows']
const SERVER: ModTargetName[] = ['WindowsServer', 'LinuxServer']

export function fitsTargets(v: Pick<ModVersion, 'targets' | 'requiredOnRemote'>, required: ModTargetName[]): boolean {
  if (!required.length) return true
  const has = new Set(v.targets.map(t => t.name))
  const client = required.filter(t => CLIENT.includes(t))
  const server = required.filter(t => SERVER.includes(t))
  const allClient = client.every(t => has.has(t))
  const allServer = server.every(t => has.has(t))
  if (v.requiredOnRemote) return allClient && allServer
  return (client.length > 0 && allClient) || (server.length > 0 && allServer)
}

export function fitsGame(v: Pick<ModVersion, 'gameVersion'>, gameBuild: number | null): boolean {
  if (gameBuild === null) return true
  // an empty range matches nothing (ficsit-resolver does the same)
  if (!v.gameVersion.trim()) return false
  return satisfies(String(gameBuild), v.gameVersion)
}

function order(versions: ModVersion[], preferred?: string): ModVersion[] {
  const isRelease = (v: ModVersion) => (!v.stability || v.stability === 'release') && !parseVersion(v.version)?.pre.length
  return [...versions].sort((a, b) => {
    if (preferred) {
      if (a.version === preferred && b.version !== preferred) return -1
      if (b.version === preferred && a.version !== preferred) return 1
    }
    if (isRelease(a) !== isRelease(b)) return isRelease(a) ? -1 : 1
    return cmp(b.version, a.version)
  })
}

export async function resolveMods(o: {
  wanted: Wanted[]
  versionsOf: (reference: string) => Promise<ModVersion[] | null>
  gameBuild: number | null
  targets: ModTargetName[]
  /** installed versions to keep when they fit */
  preferred?: Record<string, string>
  maxSteps?: number
}): Promise<Resolution> {
  const cache = new Map<string, ModVersion[] | null>()
  const versionsOf = async (ref: string) => {
    if (!cache.has(ref)) cache.set(ref, await o.versionsOf(ref))
    return cache.get(ref)!
  }
  let steps = 0
  const max = o.maxSteps ?? 20_000
  const why: string[] = []

  type State = { chosen: Map<string, ModVersion>; ranges: Map<string, Array<{ range: string; by: string }>>; optional: Map<string, Array<{ range: string; by: string }>>; todo: string[] }

  const addRange = (m: Map<string, Array<{ range: string; by: string }>>, ref: string, range: string, by: string) => {
    m.set(ref, [...(m.get(ref) || []), { range, by }])
  }

  async function solve(s: State): Promise<Map<string, ModVersion> | null> {
    if (++steps > max) return null
    const ref = s.todo.find(r => !s.chosen.has(r))
    if (!ref) return s.chosen
    const all = await versionsOf(ref)
    if (!all || !all.length) { why.push(`"${ref}" isn't on ficsit.app (or has no versions).`); return null }
    const ranges = [...(s.ranges.get(ref) || []), ...(s.optional.get(ref) || [])]
    const candidates = order(all, o.preferred?.[ref]).filter(v => ranges.every(r => satisfies(v.version, r.range)))
    if (!candidates.length) {
      why.push(`No version of ${ref} matches what's asked (${ranges.map(r => `${r.by} needs ${r.range}`).join(', ')}).`)
      return null
    }
    let fitGame = 0
    for (const v of candidates) {
      if (!fitsGame(v, o.gameBuild)) continue
      fitGame++
      if (!fitsTargets(v, o.targets)) continue
      const next: State = { chosen: new Map(s.chosen), ranges: new Map(s.ranges), optional: new Map(s.optional), todo: [...s.todo] }
      next.chosen.set(ref, v)
      let clash = false
      for (const d of v.dependencies) {
        const target = d.optional ? next.optional : next.ranges
        addRange(target, d.modReference, d.condition, `${ref} ${v.version}`)
        const have = next.chosen.get(d.modReference)
        if (have && !satisfies(have.version, d.condition)) { clash = true; break }
        if (!d.optional && !next.todo.includes(d.modReference)) next.todo.push(d.modReference)
      }
      if (clash) continue
      const done = await solve(next)
      if (done) return done
      if (steps > max) return null
    }
    if (!fitGame) why.push(`${ref} has no version for this game version yet (the game was updated; the mod's author has to catch up).`)
    else why.push(`${ref} has no version that runs on ${o.targets.includes('Windows') ? 'both the game and ' : ''}the server.`)
    return null
  }

  const start: State = { chosen: new Map(), ranges: new Map(), optional: new Map(), todo: [] }
  for (const w of o.wanted) {
    if (!start.todo.includes(w.reference)) start.todo.push(w.reference)
    addRange(start.ranges, w.reference, w.range || '*', 'you')
  }
  const out = await solve(start)
  if (!out) return { ok: false, problem: steps > max ? 'These mods have too many version combinations to sort out. Remove a few and try again.' : (why[why.length - 1] || "These mods can't be installed together.") }
  return { ok: true, mods: Object.fromEntries(out) }
}

/** What changes going from the installed versions to a resolution. */
export function planChanges(installed: Record<string, string>, next: Record<string, { version: string }>): { add: string[]; update: Array<{ reference: string; from: string; to: string }>; remove: string[]; keep: string[] } {
  const add: string[] = []
  const update: Array<{ reference: string; from: string; to: string }> = []
  const keep: string[] = []
  for (const [ref, v] of Object.entries(next)) {
    const had = installed[ref]
    if (!had) add.push(ref)
    else if (had !== v.version) update.push({ reference: ref, from: had, to: v.version })
    else keep.push(ref)
  }
  const remove = Object.keys(installed).filter(r => !(r in next))
  return { add: add.sort(), update, remove: remove.sort(), keep: keep.sort() }
}
