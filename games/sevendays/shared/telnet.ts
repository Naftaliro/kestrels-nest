// The server's telnet console, the pure half: turning the byte stream into lines, knowing
// where the login is, and reading the answers of the few commands the app uses. The socket
// lives in main/telnet.ts.
//
// How the console behaves (checked on the real server, docs/SEVENDAYS.md section 3):
//   - with an empty TelnetPassword the server only listens on 127.0.0.1 and lets you straight
//     in; with a password it listens on every interface and asks "Please enter password:"
//   - every session also gets the server's log lines, mixed in with command answers
//   - `lp` lists players ("0. id=171, Name, pos=(...), ..., pltfmid=Steam_..., ip=..., ping=12"),
//     ending with "Total of N in the game"
//   - `saveworld` saves; `shutdown` saves and quits (the session then closes)

export interface TelnetPlayer {
  entityId: number
  name: string
  platformId?: string
  crossId?: string
  level?: number
  ping?: number
  ip?: string
}

/** Removes telnet negotiation (IAC ...) from a chunk; returns the text left. */
export function stripTelnet(bytes: Uint8Array): string {
  const out: number[] = []
  for (let i = 0; i < bytes.length; i++) {
    const b = bytes[i]
    if (b !== 255) { out.push(b); continue }
    const cmd = bytes[i + 1]
    if (cmd === 255) { out.push(255); i++; continue }
    // WILL/WONT/DO/DONT carry one option byte; SB ... SE runs to IAC SE
    if (cmd >= 251 && cmd <= 254) { i += 2; continue }
    if (cmd === 250) { const se = bytes.indexOf(240, i + 2); i = se < 0 ? bytes.length : se; continue }
    i++
  }
  return new TextDecoder('utf-8').decode(Uint8Array.from(out))
}

/** Splits a growing buffer into whole lines; returns them and what's left over. */
export function takeLines(buffer: string): { lines: string[]; rest: string } {
  const parts = buffer.split(/\r?\n/)
  const rest = parts.pop() ?? ''
  return { lines: parts.map(l => l.replace(/\r/g, '')), rest }
}

export type LoginState = 'password' | 'in' | 'refused' | 'waiting'

/** What the console's last words mean for logging in. `rest` is the unfinished line (prompts have no newline). */
export function loginState(lines: string[], rest: string): LoginState {
  const all = [...lines, rest]
  if (all.some(l => /password incorrect|wrong password|too many failed|blocked/i.test(l))) return 'refused'
  if (all.some(l => /logon successful|press 'help' to get a list|\*\*\* connected with 7dtd/i.test(l))) return 'in'
  if (all.some(l => /enter password/i.test(l))) return 'password'
  return 'waiting'
}

const PLAYER_LINE = /^\s*\d+\.\s+id=(\d+),\s+(.+?),\s+pos=\(/

function field(line: string, key: string): string | undefined {
  const m = new RegExp(`(?:^|,\\s*)${key}=([^,]*)`).exec(line)
  return m ? m[1].trim() : undefined
}

/** The players in an `lp` answer (log lines mixed in are ignored). */
export function parseListPlayers(lines: string[]): TelnetPlayer[] {
  const out: TelnetPlayer[] = []
  for (const l of lines) {
    const m = PLAYER_LINE.exec(l)
    if (!m) continue
    const level = Number(field(l, 'level'))
    const ping = Number(field(l, 'ping'))
    const pid = field(l, 'pltfmid')
    const cid = field(l, 'crossid')
    const ip = field(l, 'ip')
    out.push({
      entityId: Number(m[1]), name: m[2],
      ...(pid ? { platformId: pid } : {}), ...(cid ? { crossId: cid } : {}),
      ...(Number.isFinite(level) && field(l, 'level') !== undefined ? { level } : {}),
      ...(Number.isFinite(ping) && field(l, 'ping') !== undefined ? { ping } : {}),
      ...(ip ? { ip } : {}),
    })
  }
  return out
}

/** The line that ends an `lp` answer. */
export const LIST_PLAYERS_END = /^Total of (\d+) in the game/

/** A line that ends a `saveworld` answer (the save itself is logged by the world). */
export const SAVED_LINE = /World saved|Saving (all|world) done|INF Saved world/i

/** Text for `say`: the console takes one quoted argument, so quotes and line breaks go. */
export function sayArg(message: string): string {
  return `"${message.replace(/["\r\n]/g, ' ').trim().slice(0, 200)}"`
}

/** A player id the console's kick/ban commands accept (entity id, platform id or name without odd characters). */
export function playerArg(id: string): string | null {
  const v = id.trim()
  if (/^\d{1,10}$/.test(v)) return v
  if (/^(Steam|EOS|XBL|PSN)_[A-Za-z0-9]{6,40}$/.test(v)) return v
  return null
}

/** Command lines the app sends, so nothing typed by a person ever reaches the console raw. */
export const COMMANDS = {
  listPlayers: 'lp',
  save: 'saveworld',
  shutdown: 'shutdown',
  version: 'version',
  say: (m: string) => `say ${sayArg(m)}`,
  kick: (id: string, reason: string) => `kick ${id} ${sayArg(reason)}`,
  ban: (id: string, reason: string) => `ban add ${id} 10 years ${sayArg(reason)}`,
  unban: (id: string) => `ban remove ${id}`,
} as const
