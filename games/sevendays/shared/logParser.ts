// Reading the server's log (-logfile). Lines that matter, from the real V3.4.0 server
// (fixtures/server-v3.4.0-windows.txt) unless marked otherwise:
//   "2026-12-04T08:58:43 0.000 INF Version: V 3.4.0 (b10) Compatibility Version: V 3.4.0, Build: WindowsPlayer 64 Bit"
//   "... INF [MODS]     Loaded Mod: KNTestModlet (1.0.0)"
//   "... INF StartGame done"                             the world is loaded: ready
//   "... INF [Steamworks.NET] GameServer.LogOn successful, SteamID=..., public IP=..."  on Steam: joinable
//   "World saved"                                        answer to saveworld
//   "... INF SaveAndCleanupWorld"                        shutting down, saving
// Player lines (community-posted V1/V2 logs; not seen here, no client was connected):
//   "... INF GMSG: Player 'Bob' joined the game"
//   "... INF GMSG: Player 'Bob' left the game"
// Pure.

import type { ServerEvent } from '../../../shared/games/types'

export const READY_PATTERN = /\bINF StartGame done\b/
const JOINABLE = /GameServer\.LogOn successful/
const VERSION = /\bINF Version: (V [\d.]+(?: \(b\d+\))?)/
const MOD_LOADED = /\[MODS\]\s+Loaded Mod: (\S+)(?: \(([^)]*)\))?/
const MOD_FAILED = /\[MODS\].*(?:Failed|could not|legacy format|ERR)/i
const JOINED = /INF GMSG: Player '(.+)' joined the game/
const LEFT = /INF GMSG: Player '(.+)' left the game/
const SAVED = /^World saved\s*$|INF SaveAndCleanupWorld/
// "2026-12-04T08:58:43 0.000 ERR ..." / "EXC ..."; Unity's own "ERROR: Shader ..." lines on a
// server without graphics are noise and never count
const PROBLEM = /^\d{4}-\d\d-\d\dT[\d:]+ [\d.]+ (ERR|EXC) (.*)$/
// errors every V3.4.0 server logs that change nothing (seen on every run here)
const NOISE = [/DeviceId access credentials already exist/, /E_XBL_NOT_INITIALIZED/, /Uninitialize Xbox Live/]

/** Lines that mean the server can't start at all, in plain words. */
const FATAL: Array<[RegExp, string]> = [
  [/Address already in use|Only one usage of each socket address.*(?:26\d\d\d|Telnet|Webserver)|Could not start.*(?:server|listener)/i, 'A port this server needs is already taken by another program (another server?). Change the ports on the Server tab, Advanced.'],
  [/Parsing server configfile.*failed|Error parsing configfile|XmlException.*serverconfig/i, "The server couldn't read its settings file. Open the Configs tab and use Raw file to check it, or undo the last change."],
  [/EOS.*(?:sanction|banned)/i, 'The game\'s online service refused this server.'],
]

export class SevenDaysLogTracker {
  ready = false
  joinable = false
  version?: string
  mods: Array<{ name: string; version?: string }> = []
  modProblems: string[] = []
  problems: string[] = []
  players = new Set<string>()

  feed(raw: string): ServerEvent[] {
    const line = raw.replace(/\r$/, '')
    const out: ServerEvent[] = []
    const v = VERSION.exec(line)
    if (v && !this.version) this.version = v[1]
    const mod = MOD_LOADED.exec(line)
    if (mod) this.mods.push({ name: mod[1], ...(mod[2] ? { version: mod[2] } : {}) })
    else if (MOD_FAILED.test(line)) this.modProblems.push(line.replace(/^.*\[MODS\]\s*/, '').slice(0, 300))
    if (READY_PATTERN.test(line) && !this.ready) { this.ready = true; out.push({ kind: 'ready' }) }
    if (JOINABLE.test(line) && !this.joinable) { this.joinable = true; out.push({ kind: 'joinable' }) }
    const j = JOINED.exec(line)
    if (j) { this.players.add(j[1]); out.push({ kind: 'player-joined', name: j[1] }) }
    const l = LEFT.exec(line)
    if (l) { this.players.delete(l[1]); out.push({ kind: 'player-left', name: l[1] }) }
    if (SAVED.test(line)) out.push({ kind: 'saved' })
    const fatal = FATAL.find(([re]) => re.test(line))
    if (fatal) { this.problems.push(fatal[1]); out.push({ kind: 'problem', message: fatal[1], fatal: !this.ready }) }
    else {
      const p = PROBLEM.exec(line)
      if (p && !NOISE.some(n => n.test(p[2]))) {
        const msg = p[2].slice(0, 300)
        this.problems.push(msg)
        if (this.problems.length > 50) this.problems.shift()
        out.push({ kind: 'problem', message: msg })
      }
    }
    return out
  }
}
