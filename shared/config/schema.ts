// The config schema a game describes its config files with, and the pure engine that turns a
// schema plus the values read from a file into a form, checks what the user typed, and works
// out what to write back. No Node, Electron or DOM: the window renders the form from this,
// the main process reads and writes the file with the codecs in ./formats.

export type ConfigFormat = 'ini' | 'kv' | 'json' | 'xml' | 'lua' | 'args' | 'yaml'

// json: a value the form has no input for (a list, a table, a colour), as one piece of JSON:
// shown as it is, changed as JSON text under Advanced
export type FieldType = 'bool' | 'int' | 'float' | 'string' | 'password' | 'enum' | 'list' | 'json'

// Which side of the game a setting matters to: share codes only carry 'client' and 'both'
export type ConfigSide = 'client' | 'server' | 'both'

export interface FieldOption {
  value: string
  label: string
}

export interface ConfigField {
  // the key as written in the file
  key: string
  label: string
  help?: string
  type: FieldType
  // numbers
  min?: number
  max?: number
  step?: number
  // enum
  options?: FieldOption[]
  // list: what separates the items in the file (PZ: ';' in Mods=, ',' elsewhere)
  separator?: string
  // what the game uses when the key isn't in the file
  default?: string | number | boolean | string[]
  side?: ConfigSide
  // groups fields under a heading in the form
  category?: string
  // hidden unless the user opens "Advanced"
  advanced?: boolean
  // never shown in plain text and never put in a share code
  secret?: boolean
  // the app manages it (ports, mod lists): shown, but edited elsewhere
  readOnly?: boolean
}

export interface ConfigSchema {
  fields: ConfigField[]
  // category order for the form; categories not listed come after, alphabetically
  categories?: string[]
}

// Values as the form holds them: what the file had, coerced to the field's type
export type ConfigValue = string | number | boolean | string[]
export type ConfigValues = Record<string, ConfigValue>

// ── Reading a file's raw strings into typed values ──────────────────────────

const TRUE = new Set(['true', '1', 'yes', 'on'])
const FALSE = new Set(['false', '0', 'no', 'off'])

// A string from the file as the field's type. undefined when it doesn't fit (the form then
// shows the field's default and flags the line)
export function parseValue(field: ConfigField, raw: string): ConfigValue | undefined {
  const s = raw.trim()
  switch (field.type) {
    case 'bool': {
      const l = s.toLowerCase()
      if (TRUE.has(l)) return true
      if (FALSE.has(l)) return false
      return undefined
    }
    case 'int': {
      if (!/^[-+]?\d+$/.test(s)) return undefined
      return Number(s)
    }
    case 'float': {
      if (!/^[-+]?(\d+\.?\d*|\.\d+)([eE][-+]?\d+)?$/.test(s)) return undefined
      return Number(s)
    }
    case 'enum':
      return field.options?.some(o => o.value === s) ? s : undefined
    case 'list':
      return s === '' ? [] : s.split(field.separator ?? ',').map(x => x.trim()).filter(Boolean)
    case 'string':
    case 'password':
      return raw
    case 'json':
      // one line, keys and spacing as JSON.stringify writes them, so the same value written
      // differently isn't a change
      try { return JSON.stringify(JSON.parse(s)) } catch { return undefined }
  }
}

// A typed value as the string the file gets. Bools follow the casing the game uses
// (true/false), numbers without exponent where possible
export function formatValue(field: ConfigField, value: ConfigValue): string {
  switch (field.type) {
    case 'bool': return value ? 'true' : 'false'
    case 'int': return String(Math.trunc(Number(value)))
    case 'float': {
      const n = Number(value)
      return Number.isInteger(n) ? `${n}.0` : String(n)
    }
    case 'list': return (Array.isArray(value) ? value : String(value).split(field.separator ?? ',')).join(field.separator ?? ',')
    default: return String(value)
  }
}

// ── Checking what the user typed ────────────────────────────────────────────

// What's wrong with a value for this field, null when it's fine. The message is for people
export function validateValue(field: ConfigField, value: unknown): string | null {
  switch (field.type) {
    case 'bool':
      return typeof value === 'boolean' ? null : 'Pick on or off.'
    case 'int':
    case 'float': {
      const n = typeof value === 'number' ? value : typeof value === 'string' && value.trim() !== '' ? Number(value) : NaN
      if (!Number.isFinite(n)) return 'Enter a number.'
      if (field.type === 'int' && !Number.isInteger(n)) return 'Enter a whole number.'
      if (field.min !== undefined && n < field.min) return `The lowest is ${field.min}.`
      if (field.max !== undefined && n > field.max) return `The highest is ${field.max}.`
      return null
    }
    case 'enum':
      return typeof value === 'string' && field.options?.some(o => o.value === value) ? null : 'Pick one of the options.'
    case 'list':
      return Array.isArray(value) && value.every(v => typeof v === 'string') ? null : 'Enter a list.'
    case 'string':
    case 'password':
      if (typeof value !== 'string') return 'Enter some text.'
      // a line break would end the setting and start another one in most config formats
      if (/[\r\n]/.test(value)) return "This can't have a line break in it."
      return null
    case 'json':
      if (typeof value !== 'string' || !value.trim()) return 'Enter a JSON value.'
      try { JSON.parse(value); return null } catch { return "That isn't valid JSON." }
  }
}

// Every problem in a set of values, by key
export function validateAll(schema: ConfigSchema, values: ConfigValues): Record<string, string> {
  const out: Record<string, string> = {}
  for (const f of schema.fields) {
    if (f.readOnly || !(f.key in values)) continue
    const problem = validateValue(f, values[f.key])
    if (problem) out[f.key] = problem
  }
  return out
}

// ── The form ────────────────────────────────────────────────────────────────

export interface FormField {
  field: ConfigField
  value: ConfigValue
  // the file has it (false = the default is shown)
  present: boolean
  // the file has it, but not in a form the field understands (left as it is unless edited)
  invalidRaw?: string
}

export interface FormSection {
  category: string
  fields: FormField[]
}

export interface ConfigForm {
  sections: FormSection[]
  // keys in the file the schema doesn't know: kept as they are, shown in the raw editor
  unknownKeys: string[]
}

function defaultFor(field: ConfigField): ConfigValue {
  if (field.default !== undefined) return field.default
  switch (field.type) {
    case 'bool': return false
    case 'int':
    case 'float': return field.min ?? 0
    case 'enum': return field.options?.[0]?.value ?? ''
    case 'list': return []
    case 'json': return 'null'
    default: return ''
  }
}

// Build the form from the schema and the raw strings read from the file
export function buildForm(schema: ConfigSchema, raw: Record<string, string>, opts: { advanced?: boolean; query?: string } = {}): ConfigForm {
  const q = opts.query?.trim().toLowerCase()
  const byCategory = new Map<string, FormField[]>()
  for (const field of schema.fields) {
    if (field.advanced && !opts.advanced) continue
    if (q && !`${field.key} ${field.label} ${field.help || ''}`.toLowerCase().includes(q)) continue
    const has = Object.prototype.hasOwnProperty.call(raw, field.key)
    const parsed = has ? parseValue(field, raw[field.key]) : undefined
    const ff: FormField = {
      field,
      value: parsed ?? defaultFor(field),
      present: has,
      ...(has && parsed === undefined ? { invalidRaw: raw[field.key] } : {}),
    }
    const cat = field.category || 'General'
    byCategory.set(cat, [...(byCategory.get(cat) || []), ff])
  }
  const order = schema.categories || []
  const cats = [...byCategory.keys()].sort((a, b) => {
    const ia = order.indexOf(a)
    const ib = order.indexOf(b)
    if (ia !== -1 || ib !== -1) return (ia === -1 ? Infinity : ia) - (ib === -1 ? Infinity : ib)
    return a.localeCompare(b)
  })
  const known = new Set(schema.fields.map(f => f.key))
  return {
    sections: cats.map(category => ({ category, fields: byCategory.get(category)! })),
    unknownKeys: Object.keys(raw).filter(k => !known.has(k)),
  }
}

// What to write back: the raw strings for the keys the user changed. Untouched keys aren't
// in it, so a save only rewrites the lines that changed (the codecs keep everything else,
// comments and unknown keys included)
export function changedValues(schema: ConfigSchema, raw: Record<string, string>, edited: ConfigValues): Record<string, string> {
  const out: Record<string, string> = {}
  for (const field of schema.fields) {
    if (field.readOnly || !(field.key in edited)) continue
    const next = formatValue(field, edited[field.key])
    const had = raw[field.key]
    if (had === undefined) {
      out[field.key] = next
      continue
    }
    // the same value written differently (True vs true, 5 vs 5.0) isn't a change
    const before = parseValue(field, had)
    const same = before !== undefined && JSON.stringify(before) === JSON.stringify(parseValue(field, next))
    if (!same) out[field.key] = next
  }
  return out
}

// The subset of values that can go in a share code: client-relevant, never secrets
export function shareableValues(schema: ConfigSchema, values: ConfigValues): ConfigValues {
  const out: ConfigValues = {}
  for (const f of schema.fields) {
    if (f.secret || f.type === 'password') continue
    if (f.side !== 'client' && f.side !== 'both') continue
    if (f.key in values) out[f.key] = values[f.key]
  }
  return out
}

// A schema has to make sense before a form is built from it (the tests check every game's)
export function schemaProblems(schema: ConfigSchema): string[] {
  const problems: string[] = []
  const seen = new Set<string>()
  for (const f of schema.fields) {
    if (!f.key) problems.push('a field has no key')
    if (seen.has(f.key)) problems.push(`${f.key} is in the schema twice`)
    seen.add(f.key)
    if (!f.label) problems.push(`${f.key} has no label`)
    if (f.type === 'enum' && !f.options?.length) problems.push(`${f.key} is an enum without options`)
    if ((f.type === 'int' || f.type === 'float') && f.min !== undefined && f.max !== undefined && f.min > f.max) problems.push(`${f.key} has min above max`)
    if (f.default !== undefined) {
      const bad = validateValue(f, f.default)
      if (bad) problems.push(`${f.key}'s default doesn't fit: ${bad}`)
    }
  }
  return problems
}
