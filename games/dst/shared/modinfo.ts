// What a Don't Starve Together mod says about itself in its modinfo.lua, read with the safe
// Lua reader (luaData.ts): never run. Name, author, version, who needs it (the server only,
// every player, or players only) and its options (configuration_options), each as a list of
// choices the server accepts. A mod that builds its options in code (a loop, a function) gets
// optionsProblem instead of a guess, and its options are edited as raw values.

import { arrayOf, firstUnknown, isTable, isUnknown, readLua, tableGet, LuaReadError, type LuaScalar, type LuaTable, type LuaValue } from './luaData'

export type ModSideDst = 'server' | 'all' | 'client'

export interface ModChoice {
  label: string
  value: LuaScalar
  hover?: string
}

export interface ModOption {
  name: string
  label: string
  hover?: string
  // what the mod uses when nothing's set (undefined: the mod didn't say, or it's not plain data)
  default?: LuaScalar
  choices: ModChoice[]
  // a heading between options (DST mods use an option with one empty choice for that)
  heading?: boolean
}

export interface ModInfo {
  name?: string
  description?: string
  author?: string
  version?: string
  // made for DST at all
  dstCompatible?: boolean
  // server: only the server runs it; all: every player downloads it on joining; client: a
  // player's own mod (not for servers)
  side: ModSideDst
  // the options (empty: none)
  options: ModOption[]
  // why the options couldn't all be read (built in code), for "edit as raw values"
  optionsProblem?: string
  // anything else the reader skipped, for the details view
  notes: string[]
}

// what modinfo.lua may read from the game: unknown unless known here
const ENV: Record<string, LuaValue> = {}

const str = (v: LuaValue | undefined): string | undefined => (typeof v === 'string' ? v : typeof v === 'number' ? String(v) : undefined)
const bool = (v: LuaValue | undefined): boolean | undefined => (typeof v === 'boolean' ? v : undefined)
const scalar = (v: LuaValue | undefined): v is LuaScalar => v === null || typeof v === 'string' || typeof v === 'number' || typeof v === 'boolean'

export function sideFrom(allClients: boolean | undefined, clientOnly: boolean | undefined): ModSideDst {
  if (clientOnly) return 'client'
  if (allClients) return 'all'
  return 'server'
}

export function readModInfo(src: string): ModInfo {
  let chunk
  try {
    chunk = readLua(src, { env: ENV })
  } catch (e) {
    return { side: 'server', options: [], optionsProblem: `The mod's info file can't be read: ${e instanceof LuaReadError ? e.message : String(e)}`, notes: [] }
  }
  const g = chunk.globals
  const info: ModInfo = {
    side: sideFrom(bool(g.all_clients_require_mod), bool(g.client_only_mod)),
    options: [],
    notes: [...chunk.skipped],
  }
  const set = <K extends keyof ModInfo>(k: K, v: ModInfo[K] | undefined) => { if (v !== undefined) info[k] = v }
  set('name', str(g.name)?.trim())
  set('description', str(g.description))
  set('author', str(g.author))
  set('version', str(g.version))
  set('dstCompatible', bool(g.dst_compatible))
  const raw = g.configuration_options
  if (raw === undefined || raw === null) return info
  if (!isTable(raw)) { info.optionsProblem = `The mod makes its options in code (${isUnknown(raw) ? raw.why : 'not a list'}).`; return info }
  const { options, problem } = readOptions(raw)
  info.options = options
  if (problem) info.optionsProblem = problem
  return info
}

function readOptions(t: LuaTable): { options: ModOption[]; problem?: string } {
  const options: ModOption[] = []
  const problems: string[] = []
  const items = arrayOf(t)
  if (items.length !== t.entries.length) problems.push('Some options aren\'t in a plain list.')
  items.forEach((o, i) => {
    if (!isTable(o)) { problems.push(`Option ${i + 1} is made in code.`); return }
    const name = str(tableGet(o, 'name'))
    const label = str(tableGet(o, 'label')) ?? name
    const hover = str(tableGet(o, 'hover'))
    const rawChoices = tableGet(o, 'options')
    const choices: ModChoice[] = []
    let choicesOk = isTable(rawChoices)
    if (isTable(rawChoices)) {
      for (const c of arrayOf(rawChoices)) {
        if (!isTable(c)) { choicesOk = false; continue }
        const data = tableGet(c, 'data')
        const desc = str(tableGet(c, 'description'))
        if (!scalar(data)) { choicesOk = false; continue }
        const h = str(tableGet(c, 'hover'))
        choices.push({ label: desc ?? String(data), value: data, ...(h ? { hover: h } : {}) })
      }
    }
    const def = tableGet(o, 'default')
    // a heading: an option without a name, or with one empty choice (how DST mods title a group)
    const heading = !name || !name.trim() || (choices.length === 1 && !choices[0].label.trim())
    if (!name && !label) { problems.push(`Option ${i + 1} has no name.`); return }
    if (!choicesOk && !heading) problems.push(`The choices of "${label}" are made in code${isUnknown(rawChoices) ? ` (${rawChoices.why})` : ''}.`)
    options.push({
      name: name ?? '',
      label: (label ?? name ?? '').trim() || (name ?? ''),
      ...(hover ? { hover } : {}),
      ...(scalar(def) ? { default: def } : {}),
      choices,
      ...(heading ? { heading: true } : {}),
    })
  })
  const unk = problems.length ? null : firstUnknown(t)
  if (unk) problems.push(`Part of the options is made in code (${unk}).`)
  return { options, ...(problems.length ? { problem: problems.join(' ') } : {}) }
}

// Is this value one of the option's choices (a value from modoverrides.lua, or typed in)?
export function choiceIndex(o: ModOption, v: LuaScalar | undefined): number {
  return o.choices.findIndex(c => c.value === v)
}
