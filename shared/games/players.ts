// Players from two polls of a server's player list, as join/leave events. For servers whose
// log says nothing (or says it late: Palworld buffers its own log lines until exit), the core
// asks the admin API every few seconds and turns the difference into the same events a log
// line would give (core/main/process/playerPoller.ts).

import type { PlayerInfo, ServerEvent } from './types'

const keyOf = (p: PlayerInfo) => p.id || `name:${p.name}`

export function diffPlayerLists(before: PlayerInfo[], after: PlayerInfo[]): ServerEvent[] {
  const was = new Map(before.map(p => [keyOf(p), p]))
  const now = new Map(after.map(p => [keyOf(p), p]))
  const out: ServerEvent[] = []
  for (const [k, p] of now) if (!was.has(k)) out.push({ kind: 'player-joined', name: p.name, ...(p.id ? { id: p.id } : {}) })
  for (const [k, p] of was) if (!now.has(k)) out.push({ kind: 'player-left', name: p.name, ...(p.id ? { id: p.id } : {}) })
  return out
}
