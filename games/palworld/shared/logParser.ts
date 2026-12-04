// What the server prints, turned into events. Lines below were captured from a real
// v1.0.5.102999 server on Windows started with `-stdout -FullStdOutLogOutput`
// (docs/PALWORLD.md section 6):
//
//   Setting breakpad minidump AppID = 1623730                               (stderr)
//   [2026.12.03-19.07.15:724][  0]LogMemory: Platform Memory Stats for WindowsServer   (engine log, UTC)
//   慇敭瘠牥楳湯椠⁳ㅶ〮㔮ㄮ㈰㤹ਹ[2026.12.03-19.07.16:766][  0]r.NGX...   ("Game version is v1.0.5.102999\n"
//                                                                           printed as UTF-16 into a UTF-8 stream)
//   REST API started on port 8212
//   Running Palworld dedicated server on :8211                              <- ready
//   [2026-12-03 13:07:24] [LOG] REST accessed endpoint /v1/api/save OK      (game log, local time)
//   [2026-12-03 13:07:25] [LOG] steam_76561190000000000(8B68F076000000000000000000000000) banned by REST. t
//   REST API stopped
//
// Timing matters: the engine lines arrive as they happen, but the game's own "[LOG]" lines
// are buffered and can arrive much later (all at once at exit in the test). So the log is
// good for "ready" and for history, while players come from the REST API (restApi.ts).
// Player join/leave/chat formats are from community tools and unverified here (no client).

import type { ServerEvent } from '../../../shared/games/types'

export const READY_PATTERN = /Running Palworld dedicated server on :(\d+)/
export const REST_STARTED_PATTERN = /REST API started on port (\d+)/

/** Lines that mean the server is dying even if the process is still there. */
export const CRASH_PATTERNS: RegExp[] = [
  /LowLevelFatalError/,
  /Fatal error!/,
  /Unhandled Exception: (EXCEPTION_|SIG)/,
  /Signal \d+ caught/,
  /CommonUnixCrashHandler/,
  /=== Critical error: ===/,
]

export type PalLogLine =
  | { kind: 'engine'; time: string; category: string; message: string }
  | { kind: 'game'; time: string; tag: string; message: string }
  | { kind: 'text'; message: string }

const ENGINE = /^\[(\d{4}\.\d{2}\.\d{2}-\d{2}\.\d{2}\.\d{2}:\d{3})\]\[\s*\d+\]([A-Za-z0-9_.]+):\s?(.*)$/
const ENGINE_CVAR = /^\[(\d{4}\.\d{2}\.\d{2}-\d{2}\.\d{2}\.\d{2}:\d{3})\]\[\s*\d+\](.*)$/
const GAME = /^\[(\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2})\] \[([A-Z]+)\] (.*)$/

const isAsciiByte = (b: number) => b === 0x0a || b === 0x0d || b === 0x09 || (b >= 0x20 && b <= 0x7e)

/**
 * Undoes the server's "ASCII printed as UTF-16" glitch at the start of a line. Only a run that
 * decodes to the known version line is replaced, so real CJK text (player names) is never touched.
 * Returns the line split where the decoded text had line breaks.
 */
export function repairLine(line: string): string[] {
  let i = 0
  let decoded = ''
  while (i < line.length) {
    const c = line.charCodeAt(i)
    const lo = c & 0xff
    const hi = c >> 8
    if (c < 0x100 || !isAsciiByte(lo) || !(isAsciiByte(hi) || hi === 0)) break
    decoded += String.fromCharCode(lo) + (hi ? String.fromCharCode(hi) : '')
    i++
  }
  if (i < 4 || !/^Game version is /.test(decoded)) return [line]
  const parts = (decoded + line.slice(i)).split(/\r?\n/)
  return parts.filter(p => p.length > 0)
}

export function classifyLine(line: string): PalLogLine {
  const e = line.match(ENGINE)
  if (e) return { kind: 'engine', time: e[1], category: e[2], message: e[3] }
  const cv = line.match(ENGINE_CVAR)
  if (cv) return { kind: 'engine', time: cv[1], category: '', message: cv[2] }
  const g = line.match(GAME)
  if (g) return { kind: 'game', time: g[1], tag: g[2], message: g[3] }
  // LogFormatType=Json puts one object per line; keep the message part
  if (line.startsWith('{') && line.endsWith('}')) {
    try {
      const o = JSON.parse(line) as Record<string, unknown>
      const message = String(o.message ?? o.Message ?? o.msg ?? '')
      const tag = String(o.category ?? o.type ?? o.level ?? 'LOG').toUpperCase()
      const time = String(o.timestamp ?? o.time ?? '')
      if (message) return { kind: 'game', time, tag, message }
    } catch {
      // not JSON after all
    }
  }
  return { kind: 'text', message: line }
}

// Community-reported game log formats (unverified): join/leave carry the platform user id
const JOINED = /^(.+?) (?:\S+ )?joined the server\. ?\(User id: ([^)]+)\)\s*$/
const LEFT = /^(.+?) left the server\. ?\(User id: ([^)]+)\)\s*$/
// a platform user id (steam_76561198..., xbox_..., ps_...) and a name that isn't a chat line
// ("<Bob> ...") or another log line folded in
const USER_ID = /^[a-z]{2,12}_[0-9A-Za-z]{1,40}$/
const playerLike = (name: string, id: string) => USER_ID.test(id) && !/^[<\[]/.test(name) && !name.includes('(User id:')
const BANNED = /^(\S+?)\(([0-9A-F]{32})\) (banned|unbanned|kicked) by (\w+)\.?\s?(.*)$/

export interface PalLogEvent {
  kind: 'version' | 'rest-started' | 'rest-stopped' | 'rest-call' | 'moderation' | 'chat'
  version?: string
  port?: number
  endpoint?: string
  ok?: boolean
  userId?: string
  playerUid?: string
  action?: 'banned' | 'unbanned' | 'kicked'
  by?: string
  name?: string
  text?: string
}

export interface ParsedLine {
  /** Events the core understands (ready, players, problems). */
  events: ServerEvent[]
  /** Palworld-specific facts for the server screen and diagnostics. */
  details: PalLogEvent[]
}

/** One raw stdout/stderr line (may be several after repair). */
export function parsePalLine(raw: string): ParsedLine {
  const events: ServerEvent[] = []
  const details: PalLogEvent[] = []
  for (const line of repairLine(raw)) {
    const version = line.match(/^Game version is (v[\d.]+)/)
    if (version) details.push({ kind: 'version', version: version[1] })
    const ready = line.match(READY_PATTERN)
    if (ready) {
      events.push({ kind: 'ready' }, { kind: 'joinable' })
      continue
    }
    const rest = line.match(REST_STARTED_PATTERN)
    if (rest) details.push({ kind: 'rest-started', port: Number(rest[1]) })
    if (/^REST API stopped/.test(line)) details.push({ kind: 'rest-stopped' })
    const c = classifyLine(line)
    // game lines carry player text (chat), so only engine and plain lines can mean a crash
    if (c.kind !== 'game' && CRASH_PATTERNS.some(p => p.test(line))) {
      events.push({ kind: 'problem', message: 'The server crashed. The app will show the last lines of its log.', fatal: true })
      continue
    }
    if (c.kind !== 'game') continue
    const m = c.message
    const call = m.match(/^REST accessed endpoint (\S+) (\w+)/)
    if (call) {
      details.push({ kind: 'rest-call', endpoint: call[1], ok: call[2] === 'OK' })
      continue
    }
    // chat is what players type: it never means a join, leave or ban (review L16)
    if (c.tag === 'CHAT') { details.push({ kind: 'chat', text: m }); continue }
    const mod = m.match(BANNED)
    if (mod) {
      details.push({ kind: 'moderation', userId: mod[1], playerUid: mod[2], action: mod[3] as 'banned', by: mod[4], ...(mod[5] ? { text: mod[5] } : {}) })
      continue
    }
    const j = m.match(JOINED)
    if (j && playerLike(j[1], j[2])) {
      events.push({ kind: 'player-joined', name: j[1], id: j[2] })
      continue
    }
    const l = m.match(LEFT)
    if (l && playerLike(l[1], l[2])) {
      events.push({ kind: 'player-left', name: l[1], id: l[2] })
      continue
    }
  }
  return { events, details }
}

/** Keeps what the log said about the running server (fed line by line). */
export class PalLogTracker {
  version?: string
  restPort?: number
  gamePort?: number
  ready = false
  restStopped = false
  readonly lastLines: string[] = []
  readonly problems: string[] = []

  private readonly keepLines: number

  constructor(keepLines = 200) {
    this.keepLines = keepLines
  }

  feed(raw: string): ServerEvent[] {
    this.lastLines.push(raw)
    if (this.lastLines.length > this.keepLines) this.lastLines.shift()
    const { events, details } = parsePalLine(raw)
    const ready = raw.match(READY_PATTERN)
    if (ready) {
      this.ready = true
      this.gamePort = Number(ready[1])
    }
    for (const d of details) {
      if (d.kind === 'version') this.version = d.version
      if (d.kind === 'rest-started') this.restPort = d.port
      if (d.kind === 'rest-stopped') this.restStopped = true
    }
    for (const e of events) if (e.kind === 'problem') this.problems.push(e.message)
    return events
  }
}
