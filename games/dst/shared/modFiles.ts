// The two Lua files that make a Don't Starve Together server use Workshop mods:
//
//   <server>/mods/dedicated_server_mods_setup.lua   ServerModSetup("<id>") per mod and
//                                                   ServerModCollectionSetup("<id>") per
//                                                   collection: what the server downloads at
//                                                   start (into ugc_mods/<cluster>/<shard>)
//   <cluster>/<shard>/modoverrides.lua              which mods are on, with their options:
//                                                   return { ["workshop-<id>"] = { enabled =
//                                                   true, configuration_options = {...} } }
//
// Both are read with the safe Lua reader and written whole by the app. A modoverrides.lua the
// app can't fully read (something made in code) is never overwritten without asking.

import { isTable, readLua, tableGet, writeLua, luaString, luaKey, firstUnknown, LuaReadError, type LuaValue, type LuaTable } from './luaData'

export const WORKSHOP_ID = /^\d{4,20}$/

export const modKeyOf = (workshopId: string) => `workshop-${workshopId}`
export const workshopIdOfKey = (key: string): string | null => /^workshop-(\d{4,20})$/.exec(key)?.[1] ?? null

export interface ModOverride {
  // "workshop-<id>" (or a local mod's folder name)
  key: string
  enabled: boolean
  // option name -> value (plain Lua data)
  options: Record<string, LuaValue>
}

export interface ReadOverrides {
  mods: ModOverride[]
  // why the app can't safely rewrite the file (it has something made in code), null when it can
  problem: string | null
}

export function readModOverrides(src: string): ReadOverrides {
  if (!src.trim()) return { mods: [], problem: null }
  let r
  try { r = readLua(src) } catch (e) { return { mods: [], problem: `The mod settings file can't be read: ${e instanceof LuaReadError ? e.message : String(e)}` } }
  const ret = r.returned
  if (ret === undefined || ret === null) return { mods: [], problem: r.skipped.length ? 'The mod settings file doesn\'t give a list of mods.' : null }
  if (!isTable(ret)) return { mods: [], problem: 'The mod settings file is made in code.' }
  const mods: ModOverride[] = []
  for (const e of ret.entries) {
    if (typeof e.key !== 'string' || !isTable(e.value)) continue
    const en = tableGet(e.value, 'enabled')
    const opts = tableGet(e.value, 'configuration_options')
    const options: Record<string, LuaValue> = {}
    if (isTable(opts)) for (const o of opts.entries) if (typeof o.key === 'string') options[o.key] = o.value
    mods.push({ key: e.key, enabled: en === true, options })
  }
  const unk = firstUnknown(ret)
  return { mods, problem: unk ? `The mod settings file has something made in code (${unk}).` : r.skipped.length ? `The mod settings file has code the app doesn't read (${r.skipped[0]}).` : null }
}

export function writeModOverrides(mods: ModOverride[]): string {
  const lines = ['-- Written by Kestrel\'s Nest. Which mods this world uses and their options.', 'return {']
  for (const m of mods) {
    const opts: LuaTable = { kind: 'table', entries: Object.entries(m.options).map(([key, value]) => ({ key, value })) }
    lines.push(`\t${luaKey(m.key)} = {`)
    lines.push(`\t\tenabled = ${m.enabled ? 'true' : 'false'},`)
    lines.push(`\t\tconfiguration_options = ${writeLua(opts, 2)},`)
    lines.push('\t},')
  }
  lines.push('}', '')
  return lines.join('\n')
}

export interface ModSetup {
  mods: string[]
  collections: string[]
}

export function readModsSetup(src: string): ModSetup {
  const out: ModSetup = { mods: [], collections: [] }
  let r
  try { r = readLua(src) } catch { return readSetupLoosely(src) }
  for (const c of r.calls) {
    const id = typeof c.args[0] === 'string' || typeof c.args[0] === 'number' ? String(c.args[0]) : ''
    if (!WORKSHOP_ID.test(id)) continue
    if (c.name === 'ServerModSetup' && !out.mods.includes(id)) out.mods.push(id)
    if (c.name === 'ServerModCollectionSetup' && !out.collections.includes(id)) out.collections.push(id)
  }
  return out
}

// a file the reader refuses (a typo of the user's): the calls by pattern, comments left out
function readSetupLoosely(src: string): ModSetup {
  const out: ModSetup = { mods: [], collections: [] }
  for (const line of src.split(/\r?\n/)) {
    if (/^\s*--/.test(line)) continue
    const m = /^\s*(ServerModSetup|ServerModCollectionSetup)\s*\(\s*["']?(\d{4,20})["']?\s*\)/.exec(line)
    if (!m) continue
    const list = m[1] === 'ServerModSetup' ? out.mods : out.collections
    if (!list.includes(m[2])) list.push(m[2])
  }
  return out
}

const SETUP_HEADER = [
  '-- Written by Kestrel\'s Nest: the Workshop mods its Don\'t Starve Together servers use.',
  '-- The server downloads (and updates) each of these when it starts. Which mods a world',
  '-- actually turns on, and their options, are in that world\'s modoverrides.lua.',
  '-- Lines added here by hand are kept.',
]

// The file with exactly these mods and collections, keeping anything else a person wrote
export function writeModsSetup(previous: string, setup: ModSetup): string {
  const kept = previous.split(/\r?\n/).filter(l => {
    if (/^\s*(ServerModSetup|ServerModCollectionSetup)\s*\(/.test(l)) return false
    if (SETUP_HEADER.includes(l)) return false
    return true
  })
  // Klei's own instructions (all comments) are dropped once the app manages the file
  const own = kept.every(l => !l.trim() || /^\s*--/.test(l)) ? [] : kept
  while (own.length && !own[own.length - 1].trim()) own.pop()
  while (own.length && !own[0].trim()) own.shift()
  const calls = [
    ...setup.mods.filter(id => WORKSHOP_ID.test(id)).map(id => `ServerModSetup(${luaString(id)})`),
    ...setup.collections.filter(id => WORKSHOP_ID.test(id)).map(id => `ServerModCollectionSetup(${luaString(id)})`),
  ]
  return [...SETUP_HEADER, ...(own.length ? ['', ...own] : []), '', ...calls, ''].join('\n')
}
