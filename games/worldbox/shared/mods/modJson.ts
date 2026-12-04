// mod.json as NeoModLoader reads it (api/ModDeclare.cs). NML uses Newtonsoft, which accepts
// comments and trailing commas, so we parse leniently too.

export type NmlModType = 'NEOMOD' | 'COMPILED_NEOMOD' | 'BEPINEX' | 'RESOURCE_PACK'
const MOD_TYPES: NmlModType[] = ['NEOMOD', 'COMPILED_NEOMOD', 'BEPINEX', 'RESOURCE_PACK']

export interface ModDeclaration {
  name: string
  author: string
  version: string
  description: string
  /** Normalized id NML keys everything by (records, CompiledMods/<UID>.dll) */
  uid: string
  /** GUID as written in mod.json, if any */
  guid?: string
  repoUrl?: string
  iconPath?: string
  dependencies: string[]
  optionalDependencies: string[]
  incompatibleWith: string[]
  modType: NmlModType
  targetGameBuild?: number
  steamId?: string
  tags: string[]
}

/** NML's ModDependencyUtils.ParseDepenNameToPreprocessSymbol */
export function toNmlUid(name: string): string {
  let out = ''
  for (const ch of name) {
    // C# iterates UTF-16 code units; anything above U+0100 is kept (upper-cased)
    for (const unit of ch.length > 1 ? ch.split('') : [ch]) {
      const code = unit.charCodeAt(0)
      const letterOrDigit = /[\p{L}\p{Nd}]/u.test(unit)
      out += !letterOrDigit && code <= 256 ? '_' : unit.toUpperCase()
    }
  }
  return out
}

/** Remove // and /* *\/ comments and trailing commas outside strings, and a BOM. */
export function stripLenientJson(text: string): string {
  let s = text.charCodeAt(0) === 0xfeff ? text.slice(1) : text
  let out = ''
  let i = 0
  while (i < s.length) {
    const c = s[i]
    if (c === '"') {
      let j = i + 1
      while (j < s.length && s[j] !== '"') j += s[j] === '\\' ? 2 : 1
      out += s.slice(i, j + 1)
      i = j + 1
      continue
    }
    if (c === '/' && s[i + 1] === '/') {
      while (i < s.length && s[i] !== '\n') i++
      continue
    }
    if (c === '/' && s[i + 1] === '*') {
      const end = s.indexOf('*/', i + 2)
      i = end === -1 ? s.length : end + 2
      continue
    }
    if (c === ',') {
      let j = i + 1
      while (j < s.length && /\s/.test(s[j])) j++
      if (s[j] === '}' || s[j] === ']') { i++; continue }
    }
    out += c
    i++
  }
  s = out
  return s
}

export function parseLenientJson(text: string): unknown {
  return JSON.parse(stripLenientJson(text))
}

function str(v: unknown): string | undefined {
  return typeof v === 'string' ? v : typeof v === 'number' ? String(v) : undefined
}

function strList(v: unknown): string[] {
  return Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string').map(toNmlUid) : []
}

/** Parse mod.json text. Throws on invalid JSON. Key lookup is case-insensitive like Newtonsoft. */
export function parseModJson(text: string): ModDeclaration {
  const raw = parseLenientJson(text)
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new Error('mod.json is not an object')
  const obj = raw as Record<string, unknown>
  const lower = new Map(Object.keys(obj).map(k => [k.toLowerCase(), obj[k]]))
  const get = (k: string) => lower.get(k.toLowerCase())

  const name = str(get('name')) ?? ''
  const author = str(get('author')) ?? ''
  const guid = str(get('GUID'))
  const typeRaw = get('ModType')
  let modType: NmlModType = 'NEOMOD'
  if (typeof typeRaw === 'number' && MOD_TYPES[typeRaw]) modType = MOD_TYPES[typeRaw]
  else if (typeof typeRaw === 'string' && MOD_TYPES.includes(typeRaw.toUpperCase() as NmlModType)) modType = typeRaw.toUpperCase() as NmlModType
  const tgb = get('targetGameBuild')
  const steamId = get('steam_id')
  return {
    name,
    author,
    version: str(get('version')) ?? '',
    description: str(get('description')) ?? '',
    uid: toNmlUid(guid || `${author}.${name}`),
    guid: guid || undefined,
    repoUrl: str(get('RepoUrl')) || undefined,
    iconPath: str(get('iconPath')) || undefined,
    dependencies: strList(get('Dependencies')),
    optionalDependencies: strList(get('OptionalDependencies')),
    incompatibleWith: strList(get('IncompatibleWith')),
    modType,
    targetGameBuild: typeof tgb === 'number' ? tgb : undefined,
    steamId: steamId !== undefined && steamId !== 0 && steamId !== '0' ? String(steamId) : undefined,
    tags: Array.isArray(get('tags')) ? (get('tags') as unknown[]).filter((x): x is string => typeof x === 'string') : [],
  }
}

/** Compare dotted versions numerically ("0.10.0" > "0.9.1"). Non-numeric parts compare as text. */
export function compareVersions(a: string, b: string): number {
  const pa = a.trim().replace(/^v/i, '').split(/[.\-+]/)
  const pb = b.trim().replace(/^v/i, '').split(/[.\-+]/)
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const x = pa[i] ?? '0'
    const y = pb[i] ?? '0'
    const nx = /^\d+$/.test(x) ? Number(x) : NaN
    const ny = /^\d+$/.test(y) ? Number(y) : NaN
    if (!isNaN(nx) && !isNaN(ny)) {
      if (nx !== ny) return nx < ny ? -1 : 1
    } else if (x !== y) return x < y ? -1 : 1
  }
  return 0
}
