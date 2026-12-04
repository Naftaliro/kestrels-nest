// Which of a server's ports may be opened to the outside. A port marked localOnly (an admin
// API on plain http: Palworld's REST port) is never opened by the firewall or UPnP helpers,
// whatever a game's firewall entries say.

import type { PortSpec } from '../games/types'

// ports: UDP; tcpPorts: TCP (a game that takes players over TCP, like Terraria)
export interface PortEntry { program: string; ports: number[]; tcpPorts?: number[] }

/** The ports a helper may open: public ones, never local-only ones. */
export function portsToOpen(ports: PortSpec[]): PortSpec[] {
  return ports.filter(p => !p.localOnly && p.public !== false)
}

/** Firewall entries with every local-only port taken out (entries left empty are dropped). */
export function withoutLocalOnly(entries: PortEntry[], localOnly: number[]): { entries: PortEntry[]; removed: number[] } {
  const ban = new Set(localOnly)
  const removed = new Set<number>()
  const out: PortEntry[] = []
  const keep = (list: number[]) => list.filter(p => { if (ban.has(p)) { removed.add(p); return false } return true })
  for (const e of entries) {
    const ports = keep(e.ports || [])
    const tcpPorts = keep(e.tcpPorts || [])
    if (ports.length || tcpPorts.length) out.push({ program: e.program, ports, ...(tcpPorts.length ? { tcpPorts } : {}) })
  }
  return { entries: out, removed: [...removed].sort((a, b) => a - b) }
}

/** Firewall entries for a program from its port specs: public UDP and TCP ports, never local-only ones. */
export function entryFromPorts(program: string, ports: PortSpec[]): PortEntry {
  const open = portsToOpen(ports)
  const tcp = open.filter(p => p.protocol === 'tcp').map(p => p.port)
  return { program, ports: open.filter(p => p.protocol === 'udp').map(p => p.port), ...(tcp.length ? { tcpPorts: tcp } : {}) }
}

/** The local-only port numbers in a list of port specs. */
export function localOnlyPorts(ports: PortSpec[] | undefined): number[] {
  return (ports || []).filter(p => p.localOnly).map(p => p.port)
}
