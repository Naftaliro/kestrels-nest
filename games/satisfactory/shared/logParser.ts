// Reading the dedicated server's log. The server writes Display/Warning/Error lines to stdout
// (-log) and everything, with timestamps, to FactoryGame/Saved/Logs/FactoryGame.log; the core
// tails both, so every line can arrive twice and the tracker only counts each thing once.
// Lines from a real 1.2.5 server (docs/SATISFACTORY.md section 3):
//
//   LogServer: Display: Server API listening on 127.0.0.1:7777          the API is up (ready)
//   LogServer: Warning: SHA256:hJ2CVWxk...=                             its certificate's fingerprint
//   LogGlobalStatus: UEngine::LoadMap Load map complete /Game/FactoryGame/Map/GameLevel01/Persistent_Level
//                                                                       the world is up (log file only): joinable
//   LogServer: Display: Server startup time elapsed and saving/level loading is done ...  (stdout too; also
//                                                                       printed for the entry map, and not
//                                                                       after a world made through the API)
//   LogServer: Display: Shutting down the server as per Remote Request from Admin at (127.0.0.1)
//   LogNet: Join succeeded: <player>                                    (log file only; UE's own line)
//
// "Ready" here means the app can talk to it: a brand-new server has no world yet (the app
// makes one through the API), so the world being loaded is asked from the API, not the log.
// Pure.

import type { ServerEvent } from '../../../shared/games/types'

export const READY_PATTERN = /LogServer: Display: Server API listening on/
const FINGERPRINT = /LogServer: Warning: SHA256:([A-Za-z0-9+/=]{40,64})\s*$/
const LISTENING = /Server API listening on '?([0-9.:\[\]a-fA-F]+):(\d+)'?/
const WORLD_LOADED = /saving\/level loading is done/
const WORLD_MAP_LOADED = /Load map complete \/Game\/FactoryGame\/Map\/GameLevel01\/Persistent_Level/
// the real map (a server without a world yet sits on a small entry map, and says "loading is done" for that too)
const WORLD_MAP = /\/Game\/FactoryGame\/Map\/GameLevel01\/Persistent_Level/
const JOIN = /LogNet: Join succeeded: (.+?)\s*$/
const REMOTE_SHUTDOWN = /Shutting down the server as per Remote Request/
const PROBLEMS: Array<{ re: RegExp; message: string; fatal?: boolean }> = [
  { re: /Fatal error|Unhandled Exception|appError called/i, message: 'The server crashed. The log says why (Details).', fatal: true },
  { re: /Failed to (bind|listen).*(port|socket)|address already in use|Could not create socket for bind address/i, message: 'A port the server needs is taken by another program (or another server). Pick other ports on the Server tab.' },
  { re: /LogSatisfactoryModLoader: Error|SML.*(failed|error).*mod/i, message: 'A mod failed to load. The log shows which one.' },
]

/** "[2026.12.04-14.56.51:293][  0]LogNet: ..." -> "LogNet: ..." (the log file's prefix). */
export function stripLogPrefix(line: string): string {
  return line.replace(/^﻿/, '').replace(/^\[[\d.:-]+\]\[\s*\d+\]/, '')
}

export class SatisfactoryLogTracker {
  apiUp = false
  worldLoaded = false
  inWorld = false
  fingerprint: string | null = null
  listening: { address: string; port: number } | null = null
  remoteShutdown = false
  /** names from join lines, oldest first (the API only gives a count: see trimPlayers) */
  players: string[] = []
  problems: string[] = []

  feed(raw: string): ServerEvent[] {
    const line = stripLogPrefix(raw)
    const out: ServerEvent[] = []
    const fp = line.match(FINGERPRINT)
    if (fp) this.fingerprint = fp[1]
    if (READY_PATTERN.test(line)) {
      const m = line.match(LISTENING)
      if (m) this.listening = { address: m[1], port: Number(m[2]) }
      if (!this.apiUp) { this.apiUp = true; out.push({ kind: 'ready' }) }
    }
    if (WORLD_MAP.test(line)) this.inWorld = true
    if ((WORLD_MAP_LOADED.test(line) || (WORLD_LOADED.test(line) && this.inWorld)) && !this.worldLoaded) { this.worldLoaded = true; out.push({ kind: 'joinable' }) }
    if (REMOTE_SHUTDOWN.test(line)) this.remoteShutdown = true
    const j = line.match(JOIN)
    if (j) {
      const name = j[1].slice(0, 64)
      // the core's player poller reports joins (the API has the count): names only here
      if (!this.players.includes(name)) this.players.push(name)
    }
    for (const p of PROBLEMS) {
      if (p.re.test(line) && !this.problems.includes(p.message)) {
        this.problems.push(p.message)
        out.push({ kind: 'problem', message: p.message, ...(p.fatal ? { fatal: true } : {}) })
      }
    }
    return out
  }

  /** The API says how many are on; names that can't all still be there go (oldest first). */
  trimPlayers(count: number): string[] {
    const n = Math.max(0, Math.floor(count))
    const gone = this.players.length > n ? this.players.splice(0, this.players.length - n) : []
    return gone
  }
}
