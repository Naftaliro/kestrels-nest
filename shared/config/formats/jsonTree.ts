// JSON config files nobody wrote a schema for (tModLoader's mod settings, and any game whose
// mods keep their settings as a JSON object): the form is worked out from the file itself.
//
//   inferJsonSchema(text)  every setting in the file as a form field: true/false as on/off,
//                          numbers as int or float the way they're written (5 vs 5.0), text as
//                          text. Objects inside become sections ("Spawns › Bosses"). Lists,
//                          dictionaries, null and values a game marks as special (a colour, an
//                          item) become 'json' fields: shown as they are, changed as JSON under
//                          Advanced
//   jsonTreeCodec()        reads and writes the file for the core's editor. A save changes only
//                          the characters of the values that changed: everything else (indent,
//                          line endings, key order, keys the form doesn't show, comments) stays
//                          byte for byte. A file that doesn't parse is never written
//
// Keys are the path to the value, "Section.Sub.Key" (a dot or backslash inside a key is
// escaped with a backslash). Pure: no Node, no DOM.

import type { ConfigField, ConfigSchema } from '../schema'
import type { ConfigCodec } from './index'

// ── A parse that remembers where every value is ─────────────────────────────

export type JsonNode =
  | { type: 'object'; start: number; end: number; entries: JsonEntry[] }
  | { type: 'array'; start: number; end: number; items: JsonNode[] }
  | { type: 'string'; start: number; end: number; value: string }
  | { type: 'number'; start: number; end: number; raw: string }
  | { type: 'bool'; start: number; end: number; value: boolean }
  | { type: 'null'; start: number; end: number }

export interface JsonEntry { key: string; keyStart: number; node: JsonNode }

export class JsonSyntaxError extends Error {
  constructor(message: string, readonly line: number, readonly column: number) {
    super(`${message} (line ${line}, column ${column})`)
  }
}

const NUMBER = /-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?/y

// Strict JSON plus what Json.NET also reads when a game loads the file: // and /* */ comments,
// and a comma after the last item. The root has to be an object
export function parseJsonTree(text: string): JsonNode & { type: 'object' } {
  let i = text.charCodeAt(0) === 0xfeff ? 1 : 0
  const fail = (msg: string, at = i): never => {
    if (at >= text.length && !/empty|never ends/.test(msg)) msg = 'The file ends too soon'
    const before = text.slice(0, at)
    const line = before.split('\n').length
    throw new JsonSyntaxError(msg, line, at - before.lastIndexOf('\n'))
  }
  const skip = () => {
    for (;;) {
      const c = text[i]
      if (c === ' ' || c === '\t' || c === '\n' || c === '\r') i++
      else if (c === '/' && text[i + 1] === '/') { while (i < text.length && text[i] !== '\n') i++ }
      else if (c === '/' && text[i + 1] === '*') {
        const end = text.indexOf('*/', i + 2)
        if (end < 0) fail('A comment never ends')
        i = end + 2
      } else return
    }
  }
  const str = (): { value: string; start: number; end: number } => {
    const start = i
    i++
    while (i < text.length && text[i] !== '"') {
      if (text[i] === '\\') i++
      i++
    }
    if (i >= text.length) fail('A piece of text never ends', start)
    i++
    try { return { value: JSON.parse(text.slice(start, i)) as string, start, end: i } } catch { return fail('Bad text', start) }
  }
  const value = (depth: number): JsonNode => {
    if (depth > 64) fail('Nested too deep')
    skip()
    const start = i
    const c = text[i]
    if (c === '{') {
      i++
      const entries: JsonEntry[] = []
      for (;;) {
        skip()
        if (text[i] === '}') { i++; break }
        if (text[i] !== '"') fail('Expected a "key"')
        const k = str()
        skip()
        if (text[i] !== ':') fail('Expected a colon')
        i++
        entries.push({ key: k.value, keyStart: k.start, node: value(depth + 1) })
        skip()
        if (text[i] === ',') { i++; continue }
        if (text[i] === '}') { i++; break }
        fail('Expected a comma or }')
      }
      return { type: 'object', start, end: i, entries }
    }
    if (c === '[') {
      i++
      const items: JsonNode[] = []
      for (;;) {
        skip()
        if (text[i] === ']') { i++; break }
        items.push(value(depth + 1))
        skip()
        if (text[i] === ',') { i++; continue }
        if (text[i] === ']') { i++; break }
        fail('Expected a comma or ]')
      }
      return { type: 'array', start, end: i, items }
    }
    if (c === '"') { const s = str(); return { type: 'string', ...s } }
    for (const [word, node] of [['true', { type: 'bool', value: true }], ['false', { type: 'bool', value: false }], ['null', { type: 'null' }]] as const) {
      if (text.startsWith(word, i)) { i += word.length; return { ...node, start, end: i } as JsonNode }
    }
    NUMBER.lastIndex = i
    const m = NUMBER.exec(text)
    if (m) { i += m[0].length; return { type: 'number', start, end: i, raw: m[0] } }
    return fail(i >= text.length ? 'The file ends too soon' : `Unexpected "${c}"`)
  }
  skip()
  if (text[i] !== '{') fail(i >= text.length ? 'The file is empty' : 'The file should start with {')
  const root = value(0) as JsonNode & { type: 'object' }
  skip()
  if (i < text.length) fail('Something after the end')
  return root
}

// The plain value of a node (numbers lose how they were written)
export function nodeValue(n: JsonNode): unknown {
  switch (n.type) {
    case 'object': return Object.fromEntries(n.entries.map(e => [e.key, nodeValue(e.node)]))
    case 'array': return n.items.map(nodeValue)
    case 'number': return Number(n.raw)
    case 'null': return null
    default: return n.value
  }
}

// ── Paths ───────────────────────────────────────────────────────────────────

export function pathKey(segments: string[]): string {
  return segments.map(s => s.replace(/\\/g, '\\\\').replace(/\./g, '\\.')).join('.')
}

export function splitPath(key: string): string[] {
  const out: string[] = []
  let cur = ''
  for (let i = 0; i < key.length; i++) {
    if (key[i] === '\\' && i + 1 < key.length) cur += key[++i]
    else if (key[i] === '.') { out.push(cur); cur = '' } else cur += key[i]
  }
  out.push(cur)
  return out
}

// ── What each value is in the form ──────────────────────────────────────────

// A value a game knows to be something the form can't show as one input (tModLoader's
// Color "255, 0, 0, 255", an item {"Mod": ..., "Name": ...}): what it is, in a few words
export type SpecialValue = (value: unknown, key: string) => string | null

export interface JsonTreeOptions {
  special?: SpecialValue
  // the label for a key ("EnemySpawnRate" -> "Enemy spawn rate" by default)
  label?: (key: string) => string
}

type Kind =
  | { type: 'bool' | 'int' | 'float' | 'string' }
  | { type: 'json'; what: string }
  | { type: 'section' }

const IDENT = /^[A-Za-z_][A-Za-z0-9_]*$/

function kindOf(n: JsonNode, key: string, opts: JsonTreeOptions): Kind {
  if (n.type !== 'object' || n.entries.length) {
    const what = opts.special?.(nodeValue(n), key)
    if (what) return { type: 'json', what }
  }
  switch (n.type) {
    case 'bool': return { type: 'bool' }
    case 'number': return { type: /^-?\d+$/.test(n.raw) ? 'int' : 'float' }
    case 'string': return /[\r\n]/.test(n.value) ? { type: 'json', what: 'Text with line breaks.' } : { type: 'string' }
    case 'null': return { type: 'json', what: 'Empty (null).' }
    case 'array': return { type: 'json', what: n.items.length === 1 ? 'A list of 1 item.' : `A list of ${n.items.length} items.` }
    case 'object':
      if (!n.entries.length) return { type: 'json', what: 'Empty.' }
      // keys that aren't names (numbers, "Terraria/GoldBar", spaces) are data: a dictionary
      if (n.entries.some(e => !IDENT.test(e.key))) return { type: 'json', what: n.entries.length === 1 ? 'A table of 1 entry.' : `A table of ${n.entries.length} entries.` }
      return { type: 'section' }
  }
}

// "EnemySpawnRate" -> "Enemy spawn rate", "NPCSpawnMultiplier" -> "NPC spawn multiplier",
// "max_players2" -> "Max players 2"
export function labelFromKey(key: string): string {
  const words = key
    .replace(/[_\-.]+/g, ' ')
    .replace(/([a-z])([A-Z])/g, '$1 $2')
    .replace(/([A-Z]+)([A-Z][a-z])/g, '$1 $2')
    .replace(/([A-Za-z])(\d)/g, '$1 $2')
    .replace(/(\d)([A-Za-z])/g, '$1 $2')
    .trim().split(/\s+/).filter(Boolean)
  if (!words.length) return key
  return words.map((w, i) => {
    if (/^[A-Z0-9]{2,}$/.test(w)) return w
    return i === 0 ? w[0].toUpperCase() + w.slice(1).toLowerCase() : w.toLowerCase()
  }).join(' ')
}

export const JSON_EDIT_HINT = 'Change it as JSON with Advanced on.'

const MAX_FIELDS = 3000

// The form for a JSON file, from the file. Throws JsonSyntaxError when it doesn't parse
export function inferJsonSchema(text: string, opts: JsonTreeOptions = {}): ConfigSchema {
  const root = parseJsonTree(text)
  const label = opts.label || labelFromKey
  const fields: ConfigField[] = []
  const categories: string[] = []
  const walk = (obj: JsonNode & { type: 'object' }, path: string[], category: string) => {
    const seen = new Set<string>()
    // the last copy of a key is the one Json.NET keeps
    const entries = obj.entries.filter((e, i) => !obj.entries.slice(i + 1).some(x => x.key === e.key))
    for (const e of entries) {
      if (fields.length >= MAX_FIELDS || seen.has(e.key)) continue
      seen.add(e.key)
      const p = [...path, e.key]
      const k = kindOf(e.node, e.key, opts)
      if (k.type === 'section') {
        walk(e.node as JsonNode & { type: 'object' }, p, category ? `${category} › ${label(e.key)}` : label(e.key))
        continue
      }
      const cat = category || 'General'
      if (!categories.includes(cat)) categories.push(cat)
      fields.push({
        key: pathKey(p),
        label: label(e.key),
        type: k.type,
        category: cat,
        ...(k.type === 'json' ? { help: `${k.what} ${JSON_EDIT_HINT}` } : {}),
      })
    }
  }
  walk(root, [], '')
  return { fields, categories }
}

// ── Reading and writing ─────────────────────────────────────────────────────

function leaves(root: JsonNode & { type: 'object' }, opts: JsonTreeOptions): Array<{ key: string; node: JsonNode; kind: Kind }> {
  const out: Array<{ key: string; node: JsonNode; kind: Kind }> = []
  const walk = (obj: JsonNode & { type: 'object' }, path: string[]) => {
    for (const e of obj.entries) {
      const k = kindOf(e.node, e.key, opts)
      if (k.type === 'section') walk(e.node as JsonNode & { type: 'object' }, [...path, e.key])
      else out.push({ key: pathKey([...path, e.key]), node: e.node, kind: k })
    }
  }
  walk(root, [])
  return out
}

// what the form's engine gets for a value: bools and numbers as written, text as it is, the
// rest as one line of JSON
function rawOf(node: JsonNode, kind: Kind): string {
  if (kind.type === 'json') return JSON.stringify(nodeValue(node))
  if (node.type === 'number') return node.raw
  if (node.type === 'bool') return node.value ? 'true' : 'false'
  if (node.type === 'string') return node.value
  return JSON.stringify(nodeValue(node))
}

export function readJsonTree(text: string, opts: JsonTreeOptions = {}): Record<string, string> {
  let root
  try { root = parseJsonTree(text) } catch { return {} }
  const out: Record<string, string> = {}
  for (const l of leaves(root, opts)) out[l.key] = rawOf(l.node, l.kind)
  return out
}

interface Style { unit: string; eol: string }

function styleOf(text: string): Style {
  const m = text.match(/\n([ \t]+)["}\]]/)
  return { unit: m ? m[1] : '  ', eol: /\r\n/.test(text) ? '\r\n' : '\n' }
}

// the whitespace a line starts with
function lineIndent(text: string, at: number): string {
  const start = text.lastIndexOf('\n', at - 1) + 1
  return text.slice(start).match(/^[ \t]*/)![0]
}

// a JSON value written the way the file is (its indent and line endings), starting at a line
// indented `base`
function written(value: unknown, base: string, s: Style): string {
  return JSON.stringify(value, null, s.unit).split('\n').join(s.eol + base)
}

const JSON_NUMBER = /^-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?$/

function parseJsonValue(raw: string, key: string): unknown {
  try { return JSON.parse(raw) } catch { throw new Error(`${key} isn't valid JSON.`) }
}

// the new text for a value that's in the file
function replacement(text: string, node: JsonNode, kind: Kind, raw: string, key: string, s: Style): string {
  switch (kind.type) {
    case 'bool':
      if (raw !== 'true' && raw !== 'false') throw new Error(`${key} has to be true or false.`)
      return raw
    case 'int':
    case 'float':
      if (!JSON_NUMBER.test(raw.trim())) throw new Error(`${key} has to be a number.`)
      return raw.trim()
    case 'string':
      return JSON.stringify(raw)
    default:
      return written(parseJsonValue(raw, key), lineIndent(text, node.start), s)
  }
}

// a value for a key the file doesn't have (yet): what the text looks like
function guessed(raw: string): unknown {
  if (raw === 'true' || raw === 'false') return raw === 'true'
  if (JSON_NUMBER.test(raw)) return Number(raw)
  if (/^[[{"]/.test(raw) || raw === 'null') { try { return JSON.parse(raw) } catch { /* plain text */ } }
  return raw
}

function findObject(root: JsonNode & { type: 'object' }, path: string[]): { obj: JsonNode & { type: 'object' }; depth: number } {
  let obj = root
  let depth = 0
  for (const seg of path) {
    const e = [...obj.entries].reverse().find(x => x.key === seg)
    if (!e || e.node.type !== 'object') break
    obj = e.node
    depth++
  }
  return { obj, depth }
}

function applyOne(text: string, key: string, raw: string, opts: JsonTreeOptions): string {
  const root = parseJsonTree(text)
  const s = styleOf(text)
  const path = splitPath(key)
  const { obj, depth } = findObject(root, path.slice(0, -1))
  if (depth === path.length - 1) {
    const last = path[path.length - 1]
    const e = [...obj.entries].reverse().find(x => x.key === last)
    if (e) {
      const kind = kindOf(e.node, last, opts)
      const next = replacement(text, e.node, kind.type === 'section' ? { type: 'json', what: '' } : kind, raw, key, s)
      return text.slice(0, e.node.start) + next + text.slice(e.node.end)
    }
  }
  // not in the file: added at the end of the deepest object that is (nested objects made for
  // the rest of the path), indented like its other keys
  const rest = path.slice(depth)
  let value: unknown = guessed(raw)
  for (let i = rest.length - 1; i > 0; i--) value = { [rest[i]]: value }
  const parentIndent = lineIndent(text, obj.start)
  if (!obj.entries.length) {
    const inner = parentIndent + s.unit
    return `${text.slice(0, obj.start)}{${s.eol}${inner}${JSON.stringify(rest[0])}: ${written(value, inner, s)}${s.eol}${parentIndent}}${text.slice(obj.end)}`
  }
  const lastEntry = obj.entries[obj.entries.length - 1]
  const inner = lineIndent(text, lastEntry.keyStart)
  const sameLine = !text.slice(obj.start, lastEntry.keyStart).includes('\n')
  const sep = sameLine ? ' ' : `${s.eol}${inner}`
  return `${text.slice(0, lastEntry.node.end)},${sep}${JSON.stringify(rest[0])}: ${written(value, inner, s)}${text.slice(lastEntry.node.end)}`
}

export function writeJsonTree(text: string, changes: Record<string, string>, opts: JsonTreeOptions = {}): string {
  try { parseJsonTree(text) } catch (e) {
    throw new Error(`The file isn't valid JSON, so it isn't changed: ${e instanceof Error ? e.message : String(e)}`)
  }
  let out = text
  for (const [k, v] of Object.entries(changes)) out = applyOne(out, k, v, opts)
  return out
}

// Why this text can't be saved (it doesn't parse), null when it can
export function jsonProblem(text: string): string | null {
  try { parseJsonTree(text); return null } catch (e) { return e instanceof Error ? e.message : String(e) }
}

export function jsonTreeCodec(opts: JsonTreeOptions = {}): ConfigCodec {
  return {
    read: t => readJsonTree(t, opts),
    write: (t, changes) => writeJsonTree(t, changes, opts),
    check: t => {
      const p = jsonProblem(t)
      return p ? `That isn't valid JSON: ${p}.` : null
    },
  }
}
