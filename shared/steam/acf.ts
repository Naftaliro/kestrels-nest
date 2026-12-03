// Steam's own text files: appmanifest_<appid>.acf (what's installed where, which build and
// branch) and libraryfolders.vdf (every library folder, on every drive). Both are Valve's
// KeyValues text format. Only reading, and only what the app needs. No Node in here.

import { parseVdf, type VdfObject } from './vdf'

export interface AppManifest {
  appId: string
  name?: string
  // the folder under steamapps/common
  installDir?: string
  buildId?: string
  // the Steam branch it's on ('public' when none is set)
  branch: string
  // StateFlags 4 = fully installed
  fullyInstalled: boolean
}

// "key" "value" pairs and "key" { ... } blocks, as nested objects. Keys are lowercased
// (Steam isn't consistent about case: BetaKey, betakey)
export type KeyValues = { [key: string]: string | KeyValues }


export function parseKeyValues(text: string): KeyValues {
  // one parser for every Steam file (shared/steam/vdf.ts); a broken file reads as empty
  let parsed: VdfObject
  try { parsed = parseVdf(text) } catch { return {} }
  const lower = (o: VdfObject): KeyValues => Object.fromEntries(Object.entries(o).map(([k, v]) => [k.toLowerCase(), typeof v === 'string' ? v : lower(v)]))
  return lower(parsed)
}

const str = (v: string | KeyValues | undefined) => (typeof v === 'string' ? v : undefined)
const obj = (v: string | KeyValues | undefined) => (v && typeof v === 'object' ? v : undefined)

export function parseAcf(text: string): AppManifest | null {
  const kv = obj(parseKeyValues(text).appstate)
  if (!kv || !str(kv.appid)) return null
  const branch = str(obj(kv.userconfig)?.betakey) || str(obj(kv.mountedconfig)?.betakey) || 'public'
  const flags = Number(str(kv.stateflags) || 0)
  return {
    appId: str(kv.appid)!,
    name: str(kv.name),
    installDir: str(kv.installdir),
    buildId: str(kv.buildid),
    branch,
    fullyInstalled: (flags & 4) === 4,
  }
}

// Every library folder in libraryfolders.vdf (both the old "1" "D:\\Games" layout and the
// newer "1" { "path" "D:\\Games" ... } one), with the app ids each one has when it says
export function parseLibraryFolders(text: string): Array<{ path: string; appIds: string[] }> {
  const root = parseKeyValues(text)
  const lib = obj(root.libraryfolders) || obj(root.libraryfolders)
  if (!lib) return []
  const out: Array<{ path: string; appIds: string[] }> = []
  for (const [key, v] of Object.entries(lib)) {
    if (!/^\d+$/.test(key)) continue
    if (typeof v === 'string') out.push({ path: v, appIds: [] })
    else if (str(v.path)) out.push({ path: str(v.path)!, appIds: Object.keys(obj(v.apps) || {}) })
  }
  return out
}
