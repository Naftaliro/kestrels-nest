// key=value files (Project Zomboid's server .ini, most games' plain config files), read and
// written line by line so a save keeps comments, blank lines, key order and the file's line
// endings. Keys under a [Section] header are read as "Section.key"; keys before any header
// keep their bare name. Comments start with # or ; at the start of a line.

export interface IniEntry {
  // "Section.key" or "key"
  key: string
  value: string
  // index of the line it's on
  line: number
}

export interface ParsedIni {
  entries: IniEntry[]
  // the last value of every key (a key that's in the file twice: the game reads the last one)
  values: Record<string, string>
}

const eolOf = (text: string) => (/\r\n/.test(text) ? '\r\n' : '\n')
const SECTION = /^\s*\[([^\]]+)\]\s*$/
const COMMENT = /^\s*[#;]/
const PAIR = /^([^=]+?)\s*=(.*)$/

function lines(text: string): string[] {
  // a UTF-8 BOM in front would end up in the first key
  return text.replace(/^\uFEFF/, '').split(/\r?\n/)
}

export function parseIni(text: string): ParsedIni {
  const entries: IniEntry[] = []
  const values: Record<string, string> = {}
  let section = ''
  lines(text).forEach((raw, i) => {
    if (!raw.trim() || COMMENT.test(raw)) return
    const s = raw.match(SECTION)
    if (s) { section = s[1].trim(); return }
    const m = raw.match(PAIR)
    if (!m) return
    const name = m[1].trim()
    if (!name) return
    const key = section ? `${section}.${name}` : name
    const value = m[2].replace(/^ /, '')
    entries.push({ key, value, line: i })
    values[key] = value
  })
  return { entries, values }
}

// The file with these keys set. Lines of keys that are there get the new value in place (the
// last one, if a key is in twice); keys that aren't get added at the end of their section, or
// the end of the file. A value can't hold a line break (the schema engine checks that first)
export function updateIni(text: string, changes: Record<string, string>): string {
  const eol = eolOf(text)
  const out = lines(text)
  const hadTrailingNewline = /\r?\n$/.test(text)
  if (hadTrailingNewline) out.pop()
  const { entries } = parseIni(text)
  const last = new Map<string, IniEntry>()
  for (const e of entries) last.set(e.key, e)

  const missing: Array<[string, string]> = []
  for (const [key, value] of Object.entries(changes)) {
    if (/[\r\n]/.test(value)) throw new Error(`${key}: a value can't have a line break in it`)
    const e = last.get(key)
    if (!e) { missing.push([key, value]); continue }
    const m = out[e.line].match(PAIR)!
    out[e.line] = `${m[1]}=${value}`
  }

  // new keys: bare ones at the end, sectioned ones at the end of their section (or a new one)
  for (const [key, value] of missing) {
    const dot = key.indexOf('.')
    const sectioned = dot > 0 && out.some(l => (l.match(SECTION)?.[1].trim()) === key.slice(0, dot))
    if (!sectioned) {
      // a file that uses sections gets a new one for it, a flat file the key as it is
      if (dot > 0 && out.some(l => SECTION.test(l))) out.push('', `[${key.slice(0, dot)}]`, `${key.slice(dot + 1)}=${value}`)
      else out.push(`${key}=${value}`)
      continue
    }
    const section = key.slice(0, dot)
    const name = key.slice(dot + 1)
    const start = out.findIndex(l => (l.match(SECTION)?.[1].trim()) === section)
    let end = out.findIndex((l, i) => i > start && SECTION.test(l))
    if (end === -1) end = out.length
    // before the blank lines that end the section
    while (end - 1 > start && !out[end - 1].trim()) end--
    out.splice(end, 0, `${name}=${value}`)
  }
  return out.join(eol) + (hadTrailingNewline ? eol : '')
}
