// What the Terraria server prints, as events. The same strings for vanilla and tModLoader
// (both print their console to stdout; tModLoader also writes tModLoader-Logs/server.log with
// a "[time] [thread/LEVEL] [source]: " prefix). The words come from the game's own en-US text
// (checked in 1.4.6.2 and tModLoader v2026.10.3.1, 2026-12-03):
//
//   CLI.ServerStarted        "Server started"                      -> ready
//   CLI.ListeningOnPort      "Listening on port {0}"
//   LegacyMultiplayer.19     "{0} has joined."                     -> player joined
//   LegacyMultiplayer.20     "{0} has left."                       -> player left
//   Net.ClientConnecting     "{0} is connecting..."                (an address, not a player yet)
//   CLI.ClientWasBooted      "{0} was booted: {1}"
//   Net.ServerSavingOnExit   "Saving before exit..."
//   LegacyWorldGen.50        "Backing up world file"               -> a save started
//   CLI.ChooseWorld, CLI.SetInitialPort, CLI.SetInitialMaxPlayers, CLI.EnterServerPassword,
//   CLI.AutomaticPortForward the interactive questions: the app always answers them on the
//                            command line, so one of these means something is wrong
//
// Console lines can start with the prompt ": " (the server writes ": " before it reads a
// command, and the next line is glued to it). Chat lines look like "<Name> text", so a
// player typing "Bob has joined." in chat isn't a join. Pure.

import type { ServerEvent } from '../../../shared/games/types'

export const READY_PATTERN = /(^|\]: |: )Server started\s*$/

/** Lines that mean it's dead even if the process hangs on. */
export const CRASH_PATTERNS: RegExp[] = [
  /^Server crash: /,
  /Unhandled Exception: /,
  /Please send crashlog\.txt to support@terraria\.org/,
  /Couldn't find a valid ICU package/,
]

const TML_PREFIX = /^\[\d{2}:\d{2}:\d{2}(?:\.\d+)?\] \[[^\]]*\] \[[^\]]*\]: /

/** The line without tModLoader's log prefix and the console prompt. */
export function cleanLine(line: string): string {
  let s = line.replace(/\r$/, '').replace(TML_PREFIX, '')
  while (s.startsWith(': ')) s = s.slice(2)
  return s.trim()
}

const QUESTIONS: Array<[RegExp, string]> = [
  [/^Choose World:/, 'The server is asking which world to load: the world file it was given is missing.'],
  [/^Server port \(press enter for 7777\):/, 'The server is asking for a port.'],
  [/^Max players \(press enter for 16\):/, 'The server is asking for the number of players.'],
  [/^Server password \(press enter for none\):/, 'The server is asking for a password.'],
  [/^Automatically forward port\? \(y\/n\):/, 'The server is asking about port forwarding.'],
  [/^Choose size:|^Choose difficulty:|^Choose world evil:|^Enter world name:/, 'The server is in its world-creation menu.'],
]

export type TerrariaEvent = ServerEvent | { kind: 'listening'; port: number } | { kind: 'version'; version: string } | { kind: 'connecting'; address: string } | { kind: 'booted'; who: string; reason: string } | { kind: 'world-generated'; summary: string } | { kind: 'mods-loaded'; mods: string[] }

const NAME = /^([^<>\s][^<>]{0,39}?) has (joined|left)\.$/

export function parseLine(raw: string): TerrariaEvent[] {
  const s = cleanLine(raw)
  if (!s) return []
  if (/^Server started$/.test(s)) return [{ kind: 'ready' }, { kind: 'joinable' }]
  const port = s.match(/^Listening on port (\d{1,5})$/)
  if (port) return [{ kind: 'listening', port: Number(port[1]) }]
  const v = s.match(/^Terraria Server v(\d+\.\d+\.\d+(?:\.\d+)?)$/)
  if (v) return [{ kind: 'version', version: v[1] }]
  const p = s.match(NAME)
  if (p) return [{ kind: p[2] === 'joined' ? 'player-joined' : 'player-left', name: p[1] }]
  const c = s.match(/^(\S+) is connecting\.\.\.$/)
  if (c) return [{ kind: 'connecting', address: c[1] }]
  const b = s.match(/^(.{1,64}?) was booted: (.{0,200})$/)
  if (b) return [{ kind: 'booted', who: b[1], reason: b[2] }]
  // vanilla prints "Backing up world file" for each save, tModLoader "Saving modded world data"
  if (/^Saving before exit\.\.\.$/.test(s) || /^Backing up world file$/.test(s) || /^Saving modded world data$/.test(s)) return [{ kind: 'saved' }]
  const g = s.match(/^Generation of (.+) completed in (.+)$/)
  if (g) return [{ kind: 'world-generated', summary: g[1] }]
  for (const [re, message] of QUESTIONS) if (re.test(s)) return [{ kind: 'problem', message, fatal: true }]
  if (/^Server crash: /.test(s) || /^Unhandled Exception: /.test(s)) return [{ kind: 'problem', message: s.slice(0, 300), fatal: true }]
  // .NET (tModLoader) on Linux without libicu: it stops before anything else
  if (/Couldn't find a valid ICU package/.test(s)) return [{ kind: 'problem', message: 'tModLoader stopped: this computer is missing the ICU library (libicu) that .NET needs. Install it with your package manager, then start again.', fatal: true }]
  const dll = s.match(/^System\.DllNotFoundException: Unable to load DLL '([^']+)'/)
  if (dll) return [{ kind: 'problem', message: `The server is missing a part (${dll[1]}).`, fatal: true }]
  const xna = s.match(/Could not load file or assembly 'Microsoft\.Xna\.Framework/)
  if (xna) return [{ kind: 'problem', message: 'The server needs Microsoft XNA Framework 4.0, which isn\'t installed.', fatal: true }]
  if (/^System\.IO\.IOException: .*(being used by another process|address already in use)/i.test(s) || /Only one usage of each socket address/i.test(s) || /AddressAlreadyInUse/i.test(s)) {
    return [{ kind: 'problem', message: 'Another program is already using the port.', fatal: true }]
  }
  if (/^Console input not connected, ignoring\.\.\.$/.test(s)) return [{ kind: 'problem', message: "The app can't type into the server's console any more, so it can't ask it to save." }]
  return []
}

/** Keeps what the log said about one run: who's on, the version, the port, problems. */
export class TerrariaLogTracker {
  ready = false
  version?: string
  port?: number
  players = new Map<string, { name: string; since: number }>()
  problems: string[] = []
  saves = 0
  lastConnecting?: string

  feed(line: string, now = Date.now()): ServerEvent[] {
    const out: ServerEvent[] = []
    for (const e of parseLine(line)) {
      switch (e.kind) {
        case 'ready': this.ready = true; out.push(e); break
        case 'joinable': out.push(e); break
        case 'version': this.version = e.version; break
        case 'listening': this.port = e.port; break
        case 'connecting': this.lastConnecting = e.address; break
        case 'player-joined':
          if (!this.players.has(e.name)) { this.players.set(e.name, { name: e.name, since: now }); out.push(e) }
          break
        case 'player-left':
          if (this.players.delete(e.name)) out.push(e)
          break
        case 'saved': this.saves++; out.push(e); break
        case 'problem': this.problems.push(e.message); this.problems = this.problems.slice(-20); out.push(e); break
        default: break
      }
    }
    return out
  }

  /** Everyone counts as gone (the server stopped). */
  allLeft(): ServerEvent[] {
    const out: ServerEvent[] = [...this.players.values()].map(p => ({ kind: 'player-left' as const, name: p.name }))
    this.players.clear()
    return out
  }
}

/** "playing" answers: "No players connected.", "1 player connected.", "3 players connected." */
export function playingCount(line: string): number | null {
  const s = cleanLine(line)
  if (/^No players connected\.$/.test(s)) return 0
  if (/^1 player connected\.$/.test(s)) return 1
  const m = s.match(/^(\d+) players connected\.$/)
  return m ? Number(m[1]) : null
}

/**
 * World generation prints a line for every 0.1% ("12.3% - Generating world terrain - 45.6%"):
 * thousands for one world. Keep a line only when the step changes or the total passes another
 * 10%; null means it isn't a progress line at all.
 */
export function keepProgressLine(line: string, last: { stage?: string; tenth?: number }): boolean | null {
  const m = cleanLine(line).match(/^(\d{1,3}(?:\.\d)?)% - (.*?) - \d{1,3}(?:\.\d)?%$/)
  if (!m) return null
  const tenth = Math.floor(Number(m[1]) / 10)
  const keep = m[2] !== last.stage || tenth !== last.tenth
  last.stage = m[2]
  last.tenth = tenth
  return keep
}
