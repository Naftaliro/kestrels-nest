// Unreal Engine's ini files (Engine.ini, Game.ini) for the core's config editor. Section names
// have dots in them ("[/Script/Engine.GameSession]"), so a setting's key is "<section>::<key>"
// (the core's generic ini codec splits at the first dot). Lines the editor doesn't change are
// kept as they are (the server's ";METADATA=..." first line, array lines like "+Paths=...",
// comments, line endings). A file that doesn't exist yet reads as empty and gets the sections it
// needs. Pure.

import type { ConfigCodec } from '../../../shared/config/formats'

export const SEP = '::'
export const ueKey = (section: string, key: string) => `${section}${SEP}${key}`

const SECTION = /^\s*\[([^\]]+)\]\s*$/
const PAIR = /^\s*([A-Za-z0-9_.]+)\s*=(.*)$/

export function readUeIni(text: string): Record<string, string> {
  const out: Record<string, string> = {}
  let section = ''
  for (const raw of text.replace(/^﻿/, '').split(/\r?\n/)) {
    if (/^\s*[;#]/.test(raw)) continue
    const s = raw.match(SECTION)
    if (s) { section = s[1].trim(); continue }
    const m = raw.match(PAIR)
    if (m && section) out[ueKey(section, m[1])] = m[2].trim()
  }
  return out
}

export function writeUeIni(text: string, changes: Record<string, string>): string {
  const eol = /\r\n/.test(text) ? '\r\n' : '\n'
  const lines = text.replace(/^﻿/, '').split(/\r?\n/)
  const trailing = lines.length > 0 && lines[lines.length - 1] === ''
  if (trailing) lines.pop()
  // where each key is now (the last line wins, like the engine)
  const at = new Map<string, number>()
  const sectionEnd = new Map<string, number>()
  let section = ''
  lines.forEach((raw, i) => {
    const s = raw.match(SECTION)
    if (s) { section = s[1].trim(); sectionEnd.set(section, i); return }
    if (!section) return
    if (raw.trim()) sectionEnd.set(section, i)
    const m = raw.match(PAIR)
    if (m) at.set(ueKey(section, m[1]), i)
  })
  const add = new Map<string, string[]>()
  for (const [k, v] of Object.entries(changes)) {
    if (/[\r\n]/.test(v)) throw new Error(`${k}: a value can't have a line break in it`)
    const i = at.get(k)
    const [sec, name] = splitKey(k)
    if (!sec || !name) throw new Error(`${k} isn't a setting this editor knows`)
    if (i !== undefined) { lines[i] = `${name}=${v}`; continue }
    add.set(sec, [...(add.get(sec) || []), `${name}=${v}`])
  }
  // new keys go at the end of their section (from the bottom up, so the line numbers hold)
  const existing = [...add.entries()].filter(([sec]) => sectionEnd.has(sec)).sort((a, b) => sectionEnd.get(b[0])! - sectionEnd.get(a[0])!)
  for (const [sec, items] of existing) lines.splice(sectionEnd.get(sec)! + 1, 0, ...items)
  for (const [sec, items] of add) {
    if (sectionEnd.has(sec)) continue
    if (lines.length && lines[lines.length - 1].trim()) lines.push('')
    lines.push(`[${sec}]`, ...items)
  }
  return lines.join(eol) + (trailing || !text ? eol : '')
}

export function splitKey(k: string): [string, string] {
  const i = k.lastIndexOf(SEP)
  return i > 0 ? [k.slice(0, i), k.slice(i + SEP.length)] : ['', '']
}

export const UE_INI_CODEC: ConfigCodec = { read: readUeIni, write: writeUeIni }
