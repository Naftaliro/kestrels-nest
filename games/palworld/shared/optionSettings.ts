// PalWorldSettings.ini: every setting sits in ONE line,
//
//   [/Script/Pal.PalGameWorldSettings]
//   OptionSettings=(Difficulty=None,ExpRate=1.000000,ServerName="My server",CrossplayPlatforms=(Steam,Xbox,PS5,Mac),DenyTechnologyList=,...)
//
// which is an Unreal struct literal: Key=Value pairs split by commas, values are bare words
// (True, None, 1.000000), "quoted strings", nested (tuples) or empty. This module reads it
// and writes it back without touching anything it wasn't asked to change: the rest of the
// line, unknown keys, key order, other lines and the file's line endings stay byte for byte.
//
// Checked against the real DefaultPalWorldSettings.ini of server build 25247047
// (v1.0.5.102999) and the file the server itself writes (docs/PALWORLD.md section 3).

import { OPTION_SETTINGS_KEY, SETTINGS_SECTION } from './constants'

export interface OptionEntry {
  key: string
  /** The value exactly as written (quotes and parentheses included). */
  raw: string
}

export interface ParsedOptionSettings {
  /** Index of the OptionSettings= line, -1 when the file has none. */
  line: number
  entries: OptionEntry[]
  /** Last raw value of every key. */
  raw: Record<string, string>
  /** Things that look wrong (shown next to the raw editor; never fatal). */
  problems: string[]
}

export type DecodedValue =
  | { kind: 'empty' }
  | { kind: 'bool'; value: boolean }
  | { kind: 'number'; value: number }
  | { kind: 'string'; value: string }
  | { kind: 'tuple'; items: DecodedValue[] }
  | { kind: 'word'; value: string }

const eolOf = (text: string) => (/\r\n/.test(text) ? '\r\n' : '\n')

function splitLines(text: string): string[] {
  return text.split(/\r?\n/)
}

/**
 * Splits `a=1,b="x,y",c=(p,q)` at the commas that are not inside quotes or parentheses.
 * Returns the exact substrings (whitespace kept), so joining them with ',' gives the input back.
 */
export function splitTopLevel(body: string): string[] {
  const parts: string[] = []
  let depth = 0
  let quoted = false
  let start = 0
  for (let i = 0; i < body.length; i++) {
    const c = body[i]
    if (quoted) {
      if (c === '\\') i++
      else if (c === '"') quoted = false
      continue
    }
    if (c === '"') quoted = true
    else if (c === '(') depth++
    else if (c === ')') depth = Math.max(0, depth - 1)
    else if (c === ',' && depth === 0) {
      parts.push(body.slice(start, i))
      start = i + 1
    }
  }
  parts.push(body.slice(start))
  return parts
}

/** Where the top-level parentheses of `(...)` close, -1 when they don't. */
function matchingParen(s: string, open: number): number {
  let depth = 0
  let quoted = false
  for (let i = open; i < s.length; i++) {
    const c = s[i]
    if (quoted) {
      if (c === '\\') i++
      else if (c === '"') quoted = false
      continue
    }
    if (c === '"') quoted = true
    else if (c === '(') depth++
    else if (c === ')' && --depth === 0) return i
  }
  return -1
}

interface LineParts {
  /** Everything up to and including the opening parenthesis. */
  head: string
  body: string
  /** The closing parenthesis and anything after it. */
  tail: string
}

const OPTION_LINE = new RegExp(`^(\\s*${OPTION_SETTINGS_KEY}\\s*=\\s*)(.*)$`, 'i')

function splitOptionLine(line: string): LineParts | null {
  const m = line.match(OPTION_LINE)
  if (!m) return null
  const rest = m[2]
  const open = rest.indexOf('(')
  if (open !== 0) return null
  const close = matchingParen(rest, 0)
  if (close < 0) return { head: m[1] + '(', body: rest.slice(1), tail: '' }
  return { head: m[1] + '(', body: rest.slice(1, close), tail: rest.slice(close) }
}

function findOptionLine(lines: string[]): number {
  // The setting belongs to the [/Script/Pal.PalGameWorldSettings] section. Some hand-made
  // files have no header (the server ignores those), so fall back to any OptionSettings line.
  let inSection = false
  let fallback = -1
  for (let i = 0; i < lines.length; i++) {
    const t = lines[i].trim()
    if (/^\[.*\]$/.test(t)) {
      inSection = t.toLowerCase() === SETTINGS_SECTION.toLowerCase()
      continue
    }
    if (OPTION_LINE.test(lines[i])) {
      if (inSection) return i
      if (fallback < 0) fallback = i
    }
  }
  return fallback
}

function entryOf(part: string): OptionEntry | null {
  const eq = part.indexOf('=')
  if (eq < 0) return null
  const key = part.slice(0, eq).trim()
  if (!key) return null
  return { key, raw: part.slice(eq + 1).trim() }
}

export function parseOptionSettings(text: string): ParsedOptionSettings {
  const clean = text.replace(/^﻿/, '')
  const lines = splitLines(clean)
  const problems: string[] = []
  const line = findOptionLine(lines)
  if (line < 0) return { line, entries: [], raw: {}, problems: clean.trim() ? ['The file has no OptionSettings line, so the server uses its defaults.'] : [] }
  if (!lines.slice(0, line).some(l => l.trim().toLowerCase() === SETTINGS_SECTION.toLowerCase())) {
    problems.push(`OptionSettings is not under ${SETTINGS_SECTION}; the server ignores it there.`)
  }
  const parts = splitOptionLine(lines[line])
  if (!parts) return { line, entries: [], raw: {}, problems: [...problems, 'OptionSettings must start with "(".'] }
  if (!parts.tail.startsWith(')')) problems.push('OptionSettings is missing its closing ")".')
  const entries: OptionEntry[] = []
  const raw: Record<string, string> = {}
  if (parts.body.trim()) {
    for (const piece of splitTopLevel(parts.body)) {
      const e = entryOf(piece)
      if (!e) {
        problems.push(`Can't read "${piece.trim().slice(0, 40)}".`)
        continue
      }
      if (e.key in raw) problems.push(`${e.key} is in the file twice; the server uses one of them.`)
      entries.push(e)
      raw[e.key] = e.raw
    }
  }
  if (lines.slice(line + 1).some(l => OPTION_LINE.test(l))) problems.push('There is more than one OptionSettings line; only the first is used here.')
  return { line, entries, raw, problems }
}

/**
 * The file with these values set (raw text, already encoded: `"name"`, `True`, `(Steam,Xbox)`).
 * `null` removes a key. Unchanged pieces stay exactly as they were; new keys go at the end.
 * A file with no OptionSettings line gets the section and the line added.
 */
export function updateOptionSettings(text: string, changes: Record<string, string | null>): string {
  const bom = text.startsWith('﻿') ? '﻿' : ''
  const clean = bom ? text.slice(1) : text
  const eol = eolOf(clean)
  const lines = splitLines(clean)
  const keys = Object.keys(changes)
  for (const k of keys) {
    if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(k)) throw new Error(`Not a setting name: ${k}`)
    const v = changes[k]
    if (v !== null && /[\r\n]/.test(v)) throw new Error(`${k} can't contain a line break`)
  }
  const line = findOptionLine(lines)
  if (line < 0) {
    const pieces = keys.filter(k => changes[k] !== null).map(k => `${k}=${changes[k]}`)
    const block = [SETTINGS_SECTION, `${OPTION_SETTINGS_KEY}=(${pieces.join(',')})`]
    const trimmedEnd = clean.replace(/(\r?\n)+$/, '')
    const out = trimmedEnd ? `${trimmedEnd}${eol}${block.join(eol)}${eol}` : `${block.join(eol)}${eol}`
    return bom + out
  }
  const parts = splitOptionLine(lines[line])
  if (!parts) throw new Error('OptionSettings must start with "(" to be edited')
  const pieces = parts.body.trim() ? splitTopLevel(parts.body) : []
  const done = new Set<string>()
  const out: string[] = []
  for (const piece of pieces) {
    const e = entryOf(piece)
    if (!e || !(e.key in changes)) {
      out.push(piece)
      continue
    }
    const v = changes[e.key]
    done.add(e.key)
    if (v === null) continue
    const eq = piece.indexOf('=')
    // keep any spacing the file had around the value
    const lead = piece.slice(eq + 1).match(/^\s*/)![0]
    const trail = piece.match(/\s*$/)![0]
    out.push(`${piece.slice(0, eq + 1)}${lead}${v}${trail}`)
  }
  for (const k of keys) {
    if (done.has(k) || changes[k] === null) continue
    out.push(`${k}=${changes[k]}`)
  }
  const tail = parts.tail.startsWith(')') ? parts.tail : ')' + parts.tail
  lines[line] = `${parts.head}${out.join(',')}${tail}`
  return bom + lines.join(eol)
}

// ── Values ──────────────────────────────────────────────────────────────────

export function unquote(raw: string): string {
  const s = raw.trim()
  if (s.length < 2 || !s.startsWith('"') || !s.endsWith('"')) return s
  return s.slice(1, -1).replace(/\\(.)/g, '$1')
}

/** A string as the file stores it. Quotes and backslashes are escaped the way Unreal reads them. */
export function quote(s: string): string {
  return `"${s.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`
}

const NUMBER = /^[-+]?(\d+\.?\d*|\.\d+)([eE][-+]?\d+)?$/

export function decodeValue(raw: string): DecodedValue {
  const s = raw.trim()
  if (s === '') return { kind: 'empty' }
  if (s.startsWith('"')) return { kind: 'string', value: unquote(s) }
  if (s.startsWith('(')) {
    const close = matchingParen(s, 0)
    const inner = s.slice(1, close < 0 ? s.length : close)
    return { kind: 'tuple', items: inner.trim() ? splitTopLevel(inner).map(decodeValue) : [] }
  }
  if (/^true$/i.test(s)) return { kind: 'bool', value: true }
  if (/^false$/i.test(s)) return { kind: 'bool', value: false }
  if (NUMBER.test(s)) return { kind: 'number', value: Number(s) }
  return { kind: 'word', value: s }
}

/** The items of a tuple value, each unquoted: `("A","B")` and `(A,B)` both give ['A','B']. */
export function tupleItems(raw: string): string[] {
  const d = decodeValue(raw)
  if (d.kind === 'empty') return []
  if (d.kind !== 'tuple') return [plainOf(d)]
  return d.items.map(plainOf)
}

function plainOf(d: DecodedValue): string {
  switch (d.kind) {
    case 'empty': return ''
    case 'bool': return d.value ? 'True' : 'False'
    case 'number': return String(d.value)
    case 'string':
    case 'word': return d.value
    case 'tuple': return `(${d.items.map(plainOf).join(',')})`
  }
}

/** Floats the way the server writes them (1.000000). */
export function formatFloat(n: number): string {
  return Number.isFinite(n) ? n.toFixed(6) : String(n)
}
