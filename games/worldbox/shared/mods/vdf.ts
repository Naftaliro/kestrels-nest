// Valve KeyValues (text VDF) parser, enough for libraryfolders.vdf, appmanifest_*.acf and
// localconfig.vdf. Keys are case-insensitive in Steam, so lookups go through vdfGet.

export type VdfValue = string | VdfObject
export interface VdfObject { [key: string]: VdfValue }

export class VdfParseError extends Error {}

export function parseVdf(text: string): VdfObject {
  let i = 0
  const n = text.length
  if (text.charCodeAt(0) === 0xfeff) i = 1

  function skip(): void {
    while (i < n) {
      const c = text[i]
      if (c === ' ' || c === '\t' || c === '\r' || c === '\n') { i++; continue }
      if (c === '/' && text[i + 1] === '/') {
        while (i < n && text[i] !== '\n') i++
        continue
      }
      break
    }
  }

  function token(): string | null {
    skip()
    if (i >= n) return null
    const c = text[i]
    if (c === '{' || c === '}') { i++; return c }
    if (c === '"') {
      i++
      let out = ''
      while (i < n && text[i] !== '"') {
        if (text[i] === '\\' && i + 1 < n) {
          const e = text[i + 1]
          out += e === 'n' ? '\n' : e === 't' ? '\t' : e === 'r' ? '\r' : e
          i += 2
          continue
        }
        out += text[i++]
      }
      if (i >= n) throw new VdfParseError('Unterminated string')
      i++
      return '\u0000' + out // marker: quoted string (so a literal "{" is not a brace)
    }
    let out = ''
    while (i < n && !/[\s{}"]/.test(text[i])) out += text[i++]
    return '\u0000' + out
  }

  function skipConditional(): void {
    // Optional platform conditional after a value, e.g. "key" "value" [$WIN32]
    skip()
    if (text[i] === '[') {
      while (i < n && text[i] !== ']') i++
      i++
    }
  }

  function parseObject(top: boolean): VdfObject {
    const obj: VdfObject = {}
    for (;;) {
      const t = token()
      if (t === null) {
        if (top) return obj
        throw new VdfParseError('Unexpected end of file')
      }
      if (t === '}') {
        if (top) throw new VdfParseError('Unexpected }')
        return obj
      }
      if (t === '{') throw new VdfParseError('Unexpected {')
      const key = t.slice(1)
      skipConditional()
      const v = token()
      if (v === null) throw new VdfParseError(`Missing value for ${key}`)
      if (v === '}') throw new VdfParseError(`Missing value for ${key}`)
      if (v === '{') obj[key] = parseObject(false)
      else { obj[key] = v.slice(1); skipConditional() }
    }
  }

  return parseObject(true)
}

/** Case-insensitive path lookup: vdfGet(root, 'AppState', 'buildid') */
export function vdfGet(obj: VdfValue | undefined, ...path: string[]): VdfValue | undefined {
  let cur: VdfValue | undefined = obj
  for (const p of path) {
    if (!cur || typeof cur === 'string') return undefined
    const lower = p.toLowerCase()
    const k: string | undefined = Object.keys(cur).find(key => key.toLowerCase() === lower)
    cur = k === undefined ? undefined : cur[k]
  }
  return cur
}

export function vdfString(obj: VdfValue | undefined, ...path: string[]): string | undefined {
  const v = vdfGet(obj, ...path)
  return typeof v === 'string' ? v : undefined
}

export function vdfObject(obj: VdfValue | undefined, ...path: string[]): VdfObject | undefined {
  const v = vdfGet(obj, ...path)
  return v && typeof v === 'object' ? v : undefined
}

/** Library folders from libraryfolders.vdf (new format with "path" objects, and the old flat format). */
export function libraryPathsFromVdf(text: string): string[] {
  const root = vdfObject(parseVdf(text), 'libraryfolders') ?? vdfObject(parseVdf(text), 'LibraryFolders')
  if (!root) return []
  const out: string[] = []
  for (const [key, val] of Object.entries(root)) {
    if (!/^\d+$/.test(key)) continue
    if (typeof val === 'string') out.push(val)
    else {
      const p = vdfString(val, 'path')
      if (p) out.push(p)
    }
  }
  return out
}

/** Library folders that Steam says contain an app (new format only lists apps per library). */
export function librariesWithApp(text: string, appId: string): string[] {
  const root = vdfObject(parseVdf(text), 'libraryfolders')
  if (!root) return []
  const out: string[] = []
  for (const [key, val] of Object.entries(root)) {
    if (!/^\d+$/.test(key) || typeof val === 'string') continue
    const apps = vdfObject(val, 'apps')
    const p = vdfString(val, 'path')
    if (p && apps && vdfGet(apps, appId) !== undefined) out.push(p)
  }
  return out
}

export interface AppManifest {
  appId: string
  name?: string
  installDir: string
  buildId?: string
  targetBuildId?: string
  stateFlags?: number
  lastUpdated?: number
  /** Steam branch (betakey) the user picked, if any */
  betaKey?: string
}

export function parseAppManifest(text: string): AppManifest | null {
  const st = vdfObject(parseVdf(text), 'AppState')
  if (!st) return null
  const installDir = vdfString(st, 'installdir')
  const appId = vdfString(st, 'appid')
  if (!installDir || !appId) return null
  const num = (s?: string) => (s && /^\d+$/.test(s) ? Number(s) : undefined)
  const betaKey = vdfString(st, 'UserConfig', 'BetaKey') ?? vdfString(st, 'MountedConfig', 'BetaKey')
  return {
    appId,
    name: vdfString(st, 'name'),
    installDir,
    buildId: vdfString(st, 'buildid'),
    targetBuildId: vdfString(st, 'TargetBuildID'),
    stateFlags: num(vdfString(st, 'StateFlags')),
    lastUpdated: num(vdfString(st, 'LastUpdated')),
    betaKey: betaKey || undefined,
  }
}
