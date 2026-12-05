// What "Report a problem" quotes from memory: the app's own recent log lines (everything the
// main process writes with console.*) and each server's recent output. Kept in memory only,
// a few hundred lines each, never written anywhere; the report scrubs them before anyone sees
// them (shared/report/scrub.ts). No Electron in here.

import { format } from 'util'

const APP_MAX = 400
const SERVER_MAX = 200
const LINE_MAX = 600

export class LineRing {
  private lines: string[] = []
  constructor(private readonly max: number) {}
  push(line: string) {
    for (const l of String(line).split(/\r?\n/)) {
      if (!l.trim()) continue
      this.lines.push(l.length > LINE_MAX ? `${l.slice(0, LINE_MAX)}…` : l)
    }
    if (this.lines.length > this.max) this.lines.splice(0, this.lines.length - this.max)
  }
  last(n: number): string[] {
    return n > 0 ? this.lines.slice(-n) : []
  }
}

const appLog = new LineRing(APP_MAX)
let captured = false

const stamp = () => new Date().toISOString().slice(11, 19)

// Copies console.log/info/warn/error/debug into the ring (they still print as before)
export function captureConsole(con: Pick<Console, 'log' | 'info' | 'warn' | 'error' | 'debug'> = console): void {
  if (captured) return
  captured = true
  for (const level of ['log', 'info', 'warn', 'error', 'debug'] as const) {
    const original = con[level].bind(con)
    con[level] = (...args: unknown[]) => {
      try { appLog.push(`${stamp()} ${level === 'log' ? 'info' : level} ${format(...args)}`) } catch { /* never in the way of logging */ }
      original(...args)
    }
  }
}

export function rememberAppLine(line: string): void {
  appLog.push(`${stamp()} ${line}`)
}

export function recentAppLog(n: number): string[] {
  return appLog.last(n)
}

// ── servers ─────────────────────────────────────────────────────────────────

const servers = new Map<string, LineRing>()
const key = (gameId: string, profileId: string) => `${gameId}\u0000${profileId}`

export function rememberServerLine(gameId: string, profileId: string, line: string): void {
  let r = servers.get(key(gameId, profileId))
  if (!r) servers.set(key(gameId, profileId), (r = new LineRing(SERVER_MAX)))
  r.push(line)
}

export function recentServerLines(gameId: string, profileId: string, n: number): string[] {
  return servers.get(key(gameId, profileId))?.last(n) || []
}
