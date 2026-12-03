import { describe, it, expect } from 'vitest'
import { portsToOpen, withoutLocalOnly, localOnlyPorts } from './ports'
import type { PortSpec } from '../games/types'

const PAL: PortSpec[] = [
  { port: 8211, protocol: 'udp', purpose: 'game', public: true },
  { port: 27015, protocol: 'udp', purpose: 'query', public: true },
  { port: 8212, protocol: 'tcp', purpose: 'REST', localOnly: true },
]

describe('ports the helpers may open', () => {
  it('never opens a local-only port', () => {
    expect(portsToOpen(PAL).map(p => p.port)).toEqual([8211, 27015])
    expect(portsToOpen([{ port: 1, protocol: 'tcp', purpose: 'x', public: true, localOnly: true }])).toEqual([])
    expect(localOnlyPorts(PAL)).toEqual([8212])
    expect(localOnlyPorts(undefined)).toEqual([])
  })

  it('takes local-only ports out of firewall entries, even when a game lists them', () => {
    const r = withoutLocalOnly([{ program: 'a.exe', ports: [8211, 8212] }, { program: 'b.exe', ports: [8212] }], [8212])
    expect(r).toEqual({ entries: [{ program: 'a.exe', ports: [8211] }], removed: [8212] })
    expect(withoutLocalOnly([{ program: 'a.exe', ports: [8211] }], [])).toEqual({ entries: [{ program: 'a.exe', ports: [8211] }], removed: [] })
  })
})
