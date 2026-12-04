// Suite mod settings: each mod saves a Newtonsoft JSON file (e.g. corescale_config.json) in its
// data folder, <persistentDataPath>/mods_config/<UID>/ (up to 1.1: inside its Mods/<Folder>; see
// suiteData.ts). The field list, types and defaults come from the mod's C# config class, so the
// editor reads them from the bundled Code/*.cs instead of hard-coding.
//
// Newtonsoft writes floats with a decimal point (180.0) and enums/KeyCodes as numbers. We keep
// that: a float stays a float literal and unknown keys are written back untouched.

import { randomBytes } from 'crypto'
import { promises as fs } from 'fs'
import path from 'path'
import { parseLenientJson } from './modJson'
import { dataWritePath, resolveDataFile, type DataFileWhere, type DataLocationArg } from './suiteData'

export type ConfigFieldType = 'bool' | 'int' | 'float' | 'string' | 'enum' | 'keycode' | 'map' | 'list' | 'unknown'

export interface ConfigField {
  name: string
  type: ConfigFieldType
  /** C# type as written */
  csType: string
  default?: unknown
  /** Comment from the line above (section) or after the field */
  description?: string
  section?: string
  /** For enum fields: name -> value */
  enumValues?: { name: string; value: number }[]
  /** Allowed string values, when the trailing comment lists them ("A", "B") */
  choices?: string[]
  min?: number
  max?: number
}

export interface ConfigSchema {
  className: string
  fileName: string
  fields: ConfigField[]
}

// Unity KeyCode values used for hotkeys (Newtonsoft writes the number)
export const UNITY_KEYCODES: Record<string, number> = (() => {
  const k: Record<string, number> = {
    None: 0, Backspace: 8, Tab: 9, Return: 13, Pause: 19, Escape: 27, Space: 32, Quote: 39, Comma: 44,
    Minus: 45, Period: 46, Slash: 47, Semicolon: 59, Equals: 61, LeftBracket: 91, Backslash: 92,
    RightBracket: 93, BackQuote: 96, Delete: 127, KeypadPeriod: 266, KeypadDivide: 267,
    KeypadMultiply: 268, KeypadMinus: 269, KeypadPlus: 270, KeypadEnter: 271, UpArrow: 273,
    DownArrow: 274, RightArrow: 275, LeftArrow: 276, Insert: 277, Home: 278, End: 279, PageUp: 280,
    PageDown: 281, Numlock: 300, CapsLock: 301, ScrollLock: 302, RightShift: 303, LeftShift: 304,
    RightControl: 305, LeftControl: 306, RightAlt: 307, LeftAlt: 308, Mouse0: 323, Mouse1: 324, Mouse2: 325,
  }
  for (let i = 0; i <= 9; i++) { k[`Alpha${i}`] = 48 + i; k[`Keypad${i}`] = 256 + i }
  for (let i = 0; i < 26; i++) k[String.fromCharCode(65 + i)] = 97 + i
  for (let i = 1; i <= 15; i++) k[`F${i}`] = 281 + i
  return k
})()

export function keyCodeName(value: number): string | undefined {
  return Object.entries(UNITY_KEYCODES).find(([, v]) => v === value)?.[0]
}

function stripCsComments(src: string): string {
  return src.replace(/\/\*[\s\S]*?\*\//g, '')
}

/** Enums declared in the source: name -> members */
export function parseCsEnums(src: string): Record<string, { name: string; value: number }[]> {
  const out: Record<string, { name: string; value: number }[]> = {}
  const re = /\benum\s+(\w+)\s*(?::\s*\w+\s*)?\{([^}]*)\}/g
  for (const m of stripCsComments(src).matchAll(re)) {
    let next = 0
    const members: { name: string; value: number }[] = []
    for (const part of m[2].replace(/\/\/[^\n]*/g, '').split(',')) {
      const mm = part.trim().match(/^(\w+)\s*(?:=\s*(-?\d+))?$/)
      if (!mm) continue
      const value = mm[2] !== undefined ? Number(mm[2]) : next
      members.push({ name: mm[1], value })
      next = value + 1
    }
    out[m[1]] = members
  }
  return out
}

function findClassBody(src: string, className: string): string | null {
  const m = new RegExp(`\\bclass\\s+${className}\\b[^{]*\\{`).exec(src)
  if (!m) return null
  let depth = 1
  let i = m.index + m[0].length
  const start = i
  while (i < src.length && depth > 0) {
    if (src[i] === '{') depth++
    else if (src[i] === '}') depth--
    i++
  }
  return src.slice(start, i - 1)
}

/** Only the class's own top-level lines (skip method bodies). */
function topLevelLines(body: string): string[] {
  const lines: string[] = []
  let depth = 0
  for (const line of body.split(/\r?\n/)) {
    if (depth === 0) lines.push(line)
    for (const c of line) {
      if (c === '{') depth++
      else if (c === '}') depth--
    }
  }
  return lines
}

function parseDefault(raw: string, type: ConfigFieldType, enumValues?: { name: string; value: number }[]): unknown {
  const v = raw.trim()
  if (type === 'bool') return v === 'true'
  if (type === 'int' || type === 'float') {
    const n = Number(v.replace(/[fFdDmM]$/, ''))
    return Number.isFinite(n) ? n : undefined
  }
  if (type === 'string') {
    const m = v.match(/^@?"((?:[^"\\]|\\.)*)"$/)
    return m ? m[1].replace(/\\"/g, '"').replace(/\\\\/g, '\\') : undefined
  }
  if (type === 'keycode') {
    const m = v.match(/KeyCode\.(\w+)/)
    return m ? UNITY_KEYCODES[m[1]] : undefined
  }
  if (type === 'enum') {
    const m = v.match(/\.(\w+)$/)
    return m ? enumValues?.find(e => e.name === m[1])?.value : undefined
  }
  if (type === 'map') return {}
  if (type === 'list') return []
  return undefined
}

function hintsFromComment(comment: string | undefined): Pick<ConfigField, 'min' | 'max' | 'choices'> {
  if (!comment) return {}
  const out: Pick<ConfigField, 'min' | 'max' | 'choices'> = {}
  const range = comment.match(/range\s+(-?\d+(?:\.\d+)?)\s*(?:\.\.|-|to)\s*(-?\d+(?:\.\d+)?)/i)
  if (range) { out.min = Number(range[1]); out.max = Number(range[2]) }
  const quoted = [...comment.matchAll(/"([^"]+)"/g)].map(m => m[1])
  if (quoted.length >= 2) out.choices = quoted
  return out
}

/**
 * Read the config class out of C# source. `allSources` is every Code/*.cs of the mod (for enums
 * declared in other files). Returns null if the class isn't there.
 */
export function parseConfigClass(src: string, className: string, fileName: string, allSources: string[] = [src]): ConfigSchema | null {
  const clean = stripCsComments(src)
  const body = findClassBody(clean, className)
  if (body === null) return null
  const enums: Record<string, { name: string; value: number }[]> = {}
  for (const s of allSources) Object.assign(enums, parseCsEnums(s))

  const fields: ConfigField[] = []
  let section: string | undefined
  let pendingComment: string | undefined
  const fieldRe = /^\s*public\s+(?!static\b|const\b|readonly\b|override\b|void\b|class\b|enum\b)([\w<>,\s.[\]]+?)\s+(\w+)\s*(?:=\s*(.+?))?;\s*(?:\/\/\s*(.*))?$/
  for (const line of topLevelLines(body)) {
    const t = line.trim()
    if (!t) { pendingComment = undefined; continue }
    const cm = t.match(/^\/\/\s*(.*)$/)
    if (cm) { section = cm[1]; pendingComment = cm[1]; continue }
    const m = line.match(fieldRe)
    if (!m) { pendingComment = undefined; continue }
    const csType = m[1].replace(/\s+/g, ' ').trim()
    if (csType.includes('(')) continue
    let type: ConfigFieldType
    let enumValues: { name: string; value: number }[] | undefined
    if (csType === 'bool') type = 'bool'
    else if (['int', 'long', 'short', 'byte', 'uint'].includes(csType)) type = 'int'
    else if (['float', 'double', 'decimal'].includes(csType)) type = 'float'
    else if (csType === 'string') type = 'string'
    else if (csType === 'KeyCode') type = 'keycode'
    else if (/^(Dictionary|IDictionary)</.test(csType)) type = 'map'
    else if (/^(List|IList|HashSet)<|\[\]$/.test(csType)) type = 'list'
    else if (enums[csType]) { type = 'enum'; enumValues = enums[csType] }
    else type = 'unknown'
    const trailing = m[4]?.trim()
    const field: ConfigField = {
      name: m[2],
      type,
      csType,
      default: m[3] !== undefined ? parseDefault(m[3], type, enumValues) : (type === 'bool' ? false : type === 'int' || type === 'float' ? 0 : undefined),
      description: trailing || undefined,
      section,
      enumValues,
      ...hintsFromComment(trailing),
    }
    if (!trailing && pendingComment && pendingComment !== section) field.description = pendingComment
    fields.push(field)
    pendingComment = undefined
  }
  return { className, fileName, fields }
}

/**
 * Find `SuiteData.ReadPath(<x>, "something_config.json")` (or the 1.1 form,
 * `Path.Combine(<x>, "something_config.json")`) and the class it lives in.
 */
export function findConfigDeclarations(src: string): { className: string; fileName: string }[] {
  const out: { className: string; fileName: string }[] = []
  const clean = stripCsComments(src)
  for (const m of clean.matchAll(/(?:Path\.Combine|SuiteData\.(?:ReadPath|WritePath))\(\s*\w+\s*,\s*"([^"]+_config\.json)"\s*\)/g)) {
    // the class whose body contains this position
    const before = clean.slice(0, m.index)
    const classes = [...before.matchAll(/\bclass\s+(\w+)/g)]
    for (let i = classes.length - 1; i >= 0; i--) {
      const name = classes[i][1]
      const body = findClassBody(clean, name)
      if (body !== null && clean.indexOf(body) <= m.index! && clean.indexOf(body) + body.length >= m.index!) {
        if (!out.some(o => o.fileName === m[1])) out.push({ className: name, fileName: m[1] })
        break
      }
    }
  }
  return out
}

async function listCsFiles(dir: string): Promise<string[]> {
  const out: string[] = []
  let entries: import('fs').Dirent[]
  try { entries = await fs.readdir(dir, { withFileTypes: true }) } catch { return out }
  for (const e of entries) {
    const p = path.join(dir, e.name)
    if (e.isDirectory()) out.push(...await listCsFiles(p))
    else if (e.name.endsWith('.cs')) out.push(p)
  }
  return out
}

/** Schemas for every *_config.json a mod's code writes (from its Code/ folder). */
export async function readConfigSchemas(modSourceDir: string): Promise<ConfigSchema[]> {
  const files = await listCsFiles(path.join(modSourceDir, 'Code'))
  const sources = await Promise.all(files.map(f => fs.readFile(f, 'utf8')))
  const out: ConfigSchema[] = []
  for (const src of sources) {
    for (const decl of findConfigDeclarations(src)) {
      const schema = parseConfigClass(src, decl.className, decl.fileName, sources)
      if (schema && !out.some(s => s.fileName === schema.fileName)) out.push(schema)
    }
  }
  return out
}

// ---------- JSON with number-kind preservation ----------

export interface ConfigDocument {
  values: Record<string, unknown>
  /** top-level keys whose number was written as a float literal (has . or e) */
  floatKeys: Set<string>
}

/** Parse config JSON and remember which top-level numbers were floats. */
export function parseConfigJson(text: string): ConfigDocument {
  const values = parseLenientJson(text) as Record<string, unknown>
  if (!values || typeof values !== 'object' || Array.isArray(values)) throw new Error('Config is not a JSON object')
  const floatKeys = new Set<string>()
  // Top-level "key": <number> pairs; nested objects are irrelevant for float detection
  for (const m of text.matchAll(/"((?:[^"\\]|\\.)*)"\s*:\s*(-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?)/g)) {
    if (/[.eE]/.test(m[2])) floatKeys.add(JSON.parse(`"${m[1]}"`))
  }
  return { values, floatKeys }
}

function formatFloat(n: number): string {
  if (!Number.isFinite(n)) throw new Error('Not a finite number')
  if (Number.isInteger(n) && Math.abs(n) < 1e15) return `${n}.0`
  return String(n)
}

/** Serialize like Newtonsoft Formatting.Indented; float fields keep a decimal point. */
export function serializeConfigJson(values: Record<string, unknown>, floatKeys: Iterable<string>): string {
  const floats = new Set(floatKeys)
  // a marker no text value can contain (a fixed one could be typed into a text setting, and
  // its quotes would then be stripped out of the file)
  const tag = `__float_${randomBytes(8).toString('hex')}:`
  const marked: Record<string, unknown> = {}
  for (const [k, v] of Object.entries(values)) {
    marked[k] = typeof v === 'number' && floats.has(k) ? `${tag}${formatFloat(v)}` : v
  }
  return JSON.stringify(marked, null, 2).replace(new RegExp(`"${tag}([-+.0-9eE]+)"`, 'g'), '$1')
}

export interface ConfigValidation {
  ok: boolean
  errors: Record<string, string>
  /** values coerced to the schema's types */
  values: Record<string, unknown>
}

/** Check and coerce edited values against the schema. Unknown keys pass through. */
export function validateConfig(schema: ConfigSchema, values: Record<string, unknown>): ConfigValidation {
  const errors: Record<string, string> = {}
  const out: Record<string, unknown> = { ...values }
  for (const f of schema.fields) {
    if (!(f.name in values)) continue
    const v = values[f.name]
    switch (f.type) {
      case 'bool':
        if (typeof v !== 'boolean') errors[f.name] = 'Must be on or off'
        break
      case 'int':
      case 'keycode':
      case 'enum': {
        const n = typeof v === 'string' && v.trim() !== '' ? Number(v) : v
        if (typeof n !== 'number' || !Number.isInteger(n)) { errors[f.name] = 'Must be a whole number'; break }
        if (f.type === 'enum' && f.enumValues && !f.enumValues.some(e => e.value === n)) { errors[f.name] = 'Not one of the choices'; break }
        if (f.min !== undefined && n < f.min) { errors[f.name] = `At least ${f.min}`; break }
        if (f.max !== undefined && n > f.max) { errors[f.name] = `At most ${f.max}`; break }
        out[f.name] = n
        break
      }
      case 'float': {
        const n = typeof v === 'string' && v.trim() !== '' ? Number(v) : v
        if (typeof n !== 'number' || !Number.isFinite(n)) { errors[f.name] = 'Must be a number'; break }
        if (f.min !== undefined && n < f.min) { errors[f.name] = `At least ${f.min}`; break }
        if (f.max !== undefined && n > f.max) { errors[f.name] = `At most ${f.max}`; break }
        out[f.name] = n
        break
      }
      case 'string':
        if (typeof v !== 'string') { errors[f.name] = 'Must be text'; break }
        if (f.choices && !f.choices.includes(v)) errors[f.name] = `One of: ${f.choices.join(', ')}`
        break
      case 'map':
        if (!v || typeof v !== 'object' || Array.isArray(v)) errors[f.name] = 'Must be a set of entries'
        break
      case 'list':
        if (!Array.isArray(v)) errors[f.name] = 'Must be a list'
        break
    }
  }
  return { ok: Object.keys(errors).length === 0, errors, values: out }
}

export interface ModConfigFile {
  schema: ConfigSchema
  /** the file the current values come from (the data folder's path when there's none yet) */
  path: string
  /** 'mod-folder': still the 1.1 copy the mod hasn't moved yet (or a default it ships) */
  where: DataFileWhere
  exists: boolean
  /** Current values: the file merged over the schema defaults */
  values: Record<string, unknown>
  /** File could not be parsed (the mod would fall back to defaults and overwrite it) */
  parseError?: string
}

/** `loc`: the mod's data location, or a plain folder that holds everything (1.1 layout). */
export async function readModConfig(loc: DataLocationArg, schema: ConfigSchema): Promise<ModConfigFile> {
  const { path: p, where } = await resolveDataFile(loc, schema.fileName)
  const defaults: Record<string, unknown> = {}
  for (const f of schema.fields) if (f.default !== undefined) defaults[f.name] = f.default
  let text: string
  try { text = await fs.readFile(p, 'utf8') } catch { return { schema, path: p, where: 'none', exists: false, values: defaults } }
  try {
    const doc = parseConfigJson(text)
    return { schema, path: p, where, exists: true, values: { ...defaults, ...doc.values } }
  } catch (e) {
    return { schema, path: p, where, exists: true, values: defaults, parseError: (e as Error).message }
  }
}

/**
 * Save edited values into the data folder. Starts from the current file (the data folder's copy,
 * else the mod folder's old one), keeps keys we don't know about and the file's key order, and
 * writes float fields (per schema or per the existing file) with a decimal point.
 */
export async function writeModConfig(loc: DataLocationArg, schema: ConfigSchema, edited: Record<string, unknown>): Promise<ConfigValidation> {
  const check = validateConfig(schema, edited)
  if (!check.ok) return check
  const current = (await resolveDataFile(loc, schema.fileName)).path
  const p = await dataWritePath(loc, schema.fileName)
  let base: Record<string, unknown> = {}
  const floatKeys = new Set(schema.fields.filter(f => f.type === 'float').map(f => f.name))
  try {
    const doc = parseConfigJson(await fs.readFile(current, 'utf8'))
    base = doc.values
    for (const k of doc.floatKeys) if (!schema.fields.some(f => f.name === k && f.type !== 'float')) floatKeys.add(k)
  } catch { /* new or broken file: start from scratch */ }
  const merged: Record<string, unknown> = { ...base }
  for (const f of schema.fields) {
    if (f.name in check.values) merged[f.name] = check.values[f.name]
    else if (!(f.name in merged) && f.default !== undefined) merged[f.name] = f.default
  }
  for (const [k, v] of Object.entries(check.values)) if (!(k in merged)) merged[k] = v
  const tmp = `${p}.tmp-${process.pid}-${Date.now()}`
  await fs.writeFile(tmp, serializeConfigJson(merged, floatKeys), 'utf8')
  await fs.rename(tmp, p)
  return { ...check, values: merged }
}
