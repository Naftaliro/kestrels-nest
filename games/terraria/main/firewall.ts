// Terraria's firewall entries for the core's per-game rule: each installed server's program
// with its TCP port (Terraria takes players over TCP, 7777 by default). Servers sharing a
// program share one entry.

import type { CoreContext } from '../../../shared/games/types'
import { entryFromPorts, type PortEntry } from '../../../shared/net/ports'
import { serverPorts, type StoredServer } from '../shared/storedServer'

export function terrariaFirewallEntries(
  ctx: CoreContext, servers: StoredServer[], programOf: (s: StoredServer) => string, installed: (s: StoredServer) => boolean,
): PortEntry[] {
  if (ctx.os === 'darwin') return []
  const byProgram = new Map<string, PortEntry>()
  for (const s of servers) {
    if (!installed(s)) continue
    let program: string
    try { program = programOf(s) } catch { continue }
    if (!program) continue
    const e = entryFromPorts(program, serverPorts(s))
    const key = ctx.os === 'win32' ? program.toLowerCase() : program
    const have = byProgram.get(key)
    if (!have) { byProgram.set(key, e); continue }
    have.ports = [...new Set([...have.ports, ...e.ports])]
    const tcp = [...new Set([...(have.tcpPorts || []), ...(e.tcpPorts || [])])]
    if (tcp.length) have.tcpPorts = tcp
  }
  return [...byProgram.values()]
}
