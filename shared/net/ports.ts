// Which of a server's ports may be opened to the outside. A port marked localOnly (an admin
// API on plain http: Palworld's REST port) is never opened by the firewall or UPnP helpers,
// whatever a game's firewall entries say.

import type { PortSpec } from '../games/types'

export interface PortEntry { program: string; ports: number[] }

/** The ports a helper may open: public ones, never local-only ones. */
export function portsToOpen(ports: PortSpec[]): PortSpec[] {
  return ports.filter(p => !p.localOnly && p.public !== false)
}

/** Firewall entries with every local-only port taken out (entries left empty are dropped). */
export function withoutLocalOnly(entries: PortEntry[], localOnly: number[]): { entries: PortEntry[]; removed: number[] } {
  const ban = new Set(localOnly)
  const removed = new Set<number>()
  const out: PortEntry[] = []
  for (const e of entries) {
    const ports = e.ports.filter(p => { if (ban.has(p)) { removed.add(p); return false } return true })
    if (ports.length) out.push({ program: e.program, ports })
  }
  return { entries: out, removed: [...removed].sort((a, b) => a - b) }
}

/** The local-only port numbers in a list of port specs. */
export function localOnlyPorts(ports: PortSpec[] | undefined): number[] {
  return (ports || []).filter(p => p.localOnly).map(p => p.port)
}
