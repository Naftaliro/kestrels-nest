// Just enough semver for ficsit.app: versions like 3.12.1 or 1.0.0-beta.2, and the ranges mods
// put on their dependencies and on the game ("^3.11.3", ">=1.2.0 <2.0.0", "~1.4", "1.x",
// "^1.0.0 || ^2.0.0", ">=520140" for the game's build number, which counts as 520140.0.0).
// Prereleases only match a range that names a prerelease of the same x.y.z, like npm. Pure.

export interface SemVer { major: number; minor: number; patch: number; pre: string[] }

export function parseVersion(s: string): SemVer | null {
  const m = /^\s*v?(\d+)(?:\.(\d+))?(?:\.(\d+))?(?:-([0-9A-Za-z.-]+))?(?:\+[0-9A-Za-z.-]+)?\s*$/.exec(s || '')
  if (!m) return null
  return { major: +m[1], minor: +(m[2] ?? 0), patch: +(m[3] ?? 0), pre: m[4] ? m[4].split('.') : [] }
}

export function compareVersions(a: SemVer, b: SemVer): number {
  for (const k of ['major', 'minor', 'patch'] as const) if (a[k] !== b[k]) return a[k] < b[k] ? -1 : 1
  if (!a.pre.length || !b.pre.length) return a.pre.length ? -1 : b.pre.length ? 1 : 0
  for (let i = 0; i < Math.max(a.pre.length, b.pre.length); i++) {
    const x = a.pre[i]
    const y = b.pre[i]
    if (x === undefined) return -1
    if (y === undefined) return 1
    const nx = /^\d+$/.test(x)
    const ny = /^\d+$/.test(y)
    if (nx && ny && +x !== +y) return +x < +y ? -1 : 1
    if (nx !== ny) return nx ? -1 : 1
    if (x !== y) return x < y ? -1 : 1
  }
  return 0
}

export const cmp = (a: string, b: string) => {
  const x = parseVersion(a)
  const y = parseVersion(b)
  if (!x || !y) return x ? 1 : y ? -1 : 0
  return compareVersions(x, y)
}

type Comparator = { op: '<' | '<=' | '>' | '>=' | '='; v: SemVer }

// "1", "1.2", "1.x", "1.2.*" -> the lowest version and which part is a wildcard
function partial(s: string): { v: SemVer; given: number } | null {
  const m = /^\s*v?(\d+|[xX*])(?:\.(\d+|[xX*]))?(?:\.(\d+|[xX*]))?(?:-([0-9A-Za-z.-]+))?\s*$/.exec(s)
  if (!m) return null
  const parts = [m[1], m[2], m[3]]
  let given = 0
  for (const p of parts) { if (p === undefined || /[xX*]/.test(p)) break; given++ }
  const n = (i: number) => (i < given ? +parts[i]! : 0)
  return { v: { major: n(0), minor: n(1), patch: n(2), pre: m[4] && given === 3 ? m[4].split('.') : [] }, given }
}

const v3 = (major: number, minor: number, patch: number): SemVer => ({ major, minor, patch, pre: [] })

function expand(token: string): Comparator[] | null {
  const t = token.trim()
  if (!t || t === '*' || /^[xX]$/.test(t)) return []
  const m = /^(\^|~|>=|<=|>|<|=)?\s*(.+)$/.exec(t)
  if (!m) return null
  const op = m[1] || ''
  const p = partial(m[2])
  if (!p) return null
  const { v, given } = p
  switch (op) {
    case '^': {
      if (given === 0) return []
      const upper = v.major > 0 || given === 1 ? v3(v.major + 1, 0, 0) : v.minor > 0 || given === 2 ? v3(0, v.minor + 1, 0) : v3(0, 0, v.patch + 1)
      return [{ op: '>=', v }, { op: '<', v: { ...upper, pre: ['0'] } }]
    }
    case '~': {
      if (given === 0) return []
      const upper = given === 1 ? v3(v.major + 1, 0, 0) : v3(v.major, v.minor + 1, 0)
      return [{ op: '>=', v }, { op: '<', v: { ...upper, pre: ['0'] } }]
    }
    case '>': return given === 3 ? [{ op: '>', v }] : [{ op: '>=', v: given === 2 ? v3(v.major, v.minor + 1, 0) : v3(v.major + 1, 0, 0) }]
    case '<=': return given === 3 ? [{ op: '<=', v }] : [{ op: '<', v: { ...(given === 2 ? v3(v.major, v.minor + 1, 0) : v3(v.major + 1, 0, 0)), pre: ['0'] } }]
    case '>=': case '<': return [{ op, v }]
    default: {
      if (given === 3) return [{ op: '=', v }]
      if (given === 0) return []
      return [{ op: '>=', v }, { op: '<', v: { ...(given === 2 ? v3(v.major, v.minor + 1, 0) : v3(v.major + 1, 0, 0)), pre: ['0'] } }]
    }
  }
}

/** A range as sets of comparators (OR of ANDs). null when it can't be read. */
export function parseRange(range: string): Comparator[][] | null {
  const out: Comparator[][] = []
  for (const alt of (range || '').split('||')) {
    // "1.2.3 - 2.0.0"
    const hy = /^\s*(\S+)\s+-\s+(\S+)\s*$/.exec(alt)
    if (hy) {
      const a = partial(hy[1])
      const b = partial(hy[2])
      if (!a || !b) return null
      out.push([{ op: '>=', v: a.v }, b.given === 3 ? { op: '<=', v: b.v } : { op: '<', v: { ...(b.given === 2 ? v3(b.v.major, b.v.minor + 1, 0) : v3(b.v.major + 1, 0, 0)), pre: ['0'] } }])
      continue
    }
    // ">= 1.2" written with a space
    const tokens = alt.replace(/(>=|<=|>|<|=|\^|~)\s+/g, '$1').trim().split(/[\s,]+/).filter(Boolean)
    const set: Comparator[] = []
    for (const t of tokens) {
      const c = expand(t)
      if (!c) return null
      set.push(...c)
    }
    out.push(set)
  }
  return out.length ? out : [[]]
}

function test(c: Comparator, v: SemVer): boolean {
  const d = compareVersions(v, c.v)
  switch (c.op) {
    case '<': return d < 0
    case '<=': return d <= 0
    case '>': return d > 0
    case '>=': return d >= 0
    case '=': return d === 0
  }
}

export function satisfies(version: string, range: string): boolean {
  const v = parseVersion(version)
  const sets = parseRange(range)
  if (!v || !sets) return false
  return sets.some(set => {
    if (!set.every(c => test(c, v))) return false
    if (!v.pre.length) return true
    // a prerelease only matches when the range names a prerelease of the same version
    return set.some(c => c.v.pre.length && c.v.major === v.major && c.v.minor === v.minor && c.v.patch === v.patch)
  })
}
