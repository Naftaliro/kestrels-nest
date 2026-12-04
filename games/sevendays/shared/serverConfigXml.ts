// serverconfig.xml as the config editor sees it: a flat list of
//   <property name="ServerName" value="My Game Host"/>   <!-- what it does -->
// lines inside <ServerSettings>. Reading skips anything inside <!-- comments --> (the shipped
// file has commented-out properties like UserDataFolder); writing changes only the value
// attribute of the properties it's given, keeps every comment, tab and line ending, and adds a
// property the file doesn't have (or has only in a comment) as a new line before
// </ServerSettings>. Pure.

import type { ConfigCodec } from '../../../shared/config/formats'

const PROP = /<property\s+name\s*=\s*"([^"]*)"\s+value\s*=\s*"([^"]*)"\s*\/?>/g

export function xmlUnescape(s: string): string {
  return s.replace(/&(lt|gt|quot|apos|amp|#(\d+)|#x([0-9a-f]+));/gi, (m, name: string, dec?: string, hex?: string) => {
    if (dec) return String.fromCodePoint(Number(dec))
    if (hex) return String.fromCodePoint(parseInt(hex, 16))
    return ({ lt: '<', gt: '>', quot: '"', apos: "'", amp: '&' } as Record<string, string>)[name.toLowerCase()] ?? m
  })
}

export function xmlEscape(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
}

/** [start, end) of every comment, so properties inside them are skipped. */
function commentRanges(text: string): Array<[number, number]> {
  const out: Array<[number, number]> = []
  let i = 0
  for (;;) {
    const a = text.indexOf('<!--', i)
    if (a < 0) break
    const b = text.indexOf('-->', a + 4)
    const end = b < 0 ? text.length : b + 3
    out.push([a, end])
    i = end
  }
  return out
}

interface PropMatch { name: string; value: string; index: number; length: number; valueStart: number; valueLength: number }

/** Every live (not commented-out) property, in file order. */
export function propertyMatches(text: string): PropMatch[] {
  const comments = commentRanges(text)
  const inComment = (i: number) => comments.some(([a, b]) => i >= a && i < b)
  const out: PropMatch[] = []
  for (const m of text.matchAll(PROP)) {
    const index = m.index ?? 0
    if (inComment(index)) continue
    const whole = m[0]
    const valueAttr = whole.search(/value\s*=\s*"/)
    const valueStart = index + whole.indexOf('"', valueAttr) + 1
    out.push({ name: m[1], value: m[2], index, length: whole.length, valueStart, valueLength: m[2].length })
  }
  return out
}

/** name -> value (unescaped). A property listed twice: the game uses the last one, so do we. */
export function readServerConfig(text: string): Record<string, string> {
  const out: Record<string, string> = {}
  for (const p of propertyMatches(text)) out[p.name] = xmlUnescape(p.value)
  return out
}

/** The file with these values changed (every copy of a property), new ones added at the end. */
export function writeServerConfig(text: string, changes: Record<string, string>): string {
  const names = Object.keys(changes).filter(n => /^[A-Za-z0-9_.-]{1,80}$/.test(n))
  if (!names.length) return text
  const found = new Set<string>()
  let out = ''
  let at = 0
  for (const p of propertyMatches(text)) {
    if (!(p.name in changes) || !names.includes(p.name)) continue
    found.add(p.name)
    out += text.slice(at, p.valueStart) + xmlEscape(changes[p.name])
    at = p.valueStart + p.valueLength
  }
  out += text.slice(at)
  const missing = names.filter(n => !found.has(n))
  if (!missing.length) return out
  const eol = /\r\n/.test(text) ? '\r\n' : '\n'
  const indent = (/\n([ \t]+)<property/.exec(text)?.[1]) ?? '\t'
  const lines = missing.map(n => `${indent}<property name="${n}" value="${xmlEscape(changes[n])}"/>`).join(eol)
  const close = out.lastIndexOf('</ServerSettings>')
  if (close < 0) {
    // not the file we expect: start a proper one around what's there
    return `<?xml version="1.0"?>${eol}<ServerSettings>${eol}${lines}${eol}</ServerSettings>${eol}`
  }
  const lineStart = out.lastIndexOf('\n', close) + 1
  const before = out.slice(0, lineStart)
  return `${before}${before.endsWith('\n') || !before ? '' : eol}${lines}${eol}${out.slice(lineStart)}`
}

export const SERVER_CONFIG_CODEC: ConfigCodec = { read: readServerConfig, write: writeServerConfig }

/** A minimal file for when there's nothing to start from. */
export function emptyServerConfig(): string {
  return '<?xml version="1.0"?>\n<ServerSettings>\n</ServerSettings>\n'
}
