// Reading what a Don't Starve Together shard prints. Lines look like "[00:00:24]: Sim paused";
// every pattern here was seen on the real server (build 27075230, 2026-12-04) or is in its
// program's own text. docs/DST.md lists them.

import type { ServerEvent } from '../../../shared/games/types'

// a shard is loaded: the surface says "Telling Client our new session identifier" (and "Sim
// paused" when nobody's on and pausing is on); the caves say "secondary shard LUA is now ready"
// once they're linked to the surface
export const MASTER_READY = /Telling Client our new session identifier|(^|: )Sim paused\s*$/
export const CAVES_READY = /\[Shard\] secondary shard LUA is now ready!|(^|: )Sim paused\s*$/
// the server gives up but keeps its process open (seen with no token or a bad one): treat as a
// crash so it's closed instead of waiting forever
export const CRASH_PATTERNS = [/!!!! Your Server Will Not Start !!!!/]

export function stripStamp(line: string): string {
  return line.replace(/^\[\d{2}:\d{2}:\d{2}\]:\s?/, '').replace(/\s+$/, '')
}

export interface ShardLogState {
  ready: boolean
  // the caves are linked to the surface (seen on either side)
  linked: boolean
  session?: string
  // KU_ / OU_ ids by player name, from "Client authenticated"
  ids: Record<string, string>
  problems: string[]
  // the last time it saved (ms, from the clock of whoever reads it)
  lastSaveAt?: number
  // mods it says it loaded
  modsLoaded: string[]
}

export const newShardState = (): ShardLogState => ({ ready: false, linked: false, ids: {}, problems: [], modsLoaded: [] })

const TOKEN_HELP: Record<string, string> = {
  E_INVALID_TOKEN: "Klei didn't accept the server token. Copy it again from your Klei account page (Servers) and paste it in; nothing else may be on the line.",
  E_EXPIRED_TOKEN: 'The server token has expired, or has an extra character at the end. Make a new one on your Klei account page and paste it in.',
}

// One line of one shard -> the events it means. `shard` decides who reports players and saves
// (the surface: the caves print the same announcements)
export function parseShardLine(raw: string, shard: 'master' | 'caves', st: ShardLogState, now = Date.now()): ServerEvent[] {
  const line = stripStamp(raw)
  const out: ServerEvent[] = []
  if (!st.ready && (shard === 'master' ? MASTER_READY : CAVES_READY).test(line)) { st.ready = true; out.push({ kind: 'ready' }) }
  let m: RegExpExecArray | null
  if ((m = /^Begin Session: ([0-9A-F]+)/.exec(line))) st.session = m[1]
  if (/\[Shard\] Secondary .* ready!|\[Shard\] secondary shard LUA is now ready!/.test(line)) st.linked = true
  if ((m = /^Client authenticated: \(((?:KU|OU)_[A-Za-z0-9_-]+)\) (.+)$/.exec(line))) st.ids[m[2]] = m[1]
  if (shard === 'master') {
    if ((m = /^\[Join Announcement\] (.+)$/.exec(line))) out.push({ kind: 'player-joined', name: m[1], ...(st.ids[m[1]] ? { id: st.ids[m[1]] } : {}) })
    if ((m = /^\[Leave Announcement\] (.+)$/.exec(line))) out.push({ kind: 'player-left', name: m[1], ...(st.ids[m[1]] ? { id: st.ids[m[1]] } : {}) })
    if (/^Serializing world: session\//.test(line)) { st.lastSaveAt = now; out.push({ kind: 'saved' }) }
  }
  if ((m = /Account Failed \(\d+\): "(E_[A-Z_]+)"/.exec(line))) {
    const msg = TOKEN_HELP[m[1]] || `Klei's servers refused the server (${m[1]}).`
    st.problems.push(msg)
    out.push({ kind: 'problem', message: msg })
  }
  if (/Your Server Will Not Start/.test(line) && !st.problems.length) {
    const msg = 'The server stopped itself before starting (usually a missing or wrong server token).'
    st.problems.push(msg)
    out.push({ kind: 'problem', message: msg, fatal: true })
  }
  if ((m = /^\[Shard\] Game mode mismatch\. (.+)$/.exec(line))) {
    const msg = `The caves and the surface have different game modes (${m[1]}). Set the game mode in the server settings again.`
    st.problems.push(msg)
    out.push({ kind: 'problem', message: msg })
  }
  if (/^LUA ERROR|^\[string ".*"\]:\d+:|MOD ERROR/.test(line)) {
    const msg = line.slice(0, 300)
    if (!st.problems.includes(msg)) { st.problems.push(msg); out.push({ kind: 'problem', message: msg }) }
  }
  if ((m = /^Mod: (workshop-\d+) \((.*)\)\s+Loading modmain\.lua/.exec(line)) && !st.modsLoaded.includes(m[1])) st.modsLoaded.push(m[1])
  if (st.problems.length > 20) st.problems.splice(0, st.problems.length - 20)
  return out
}
