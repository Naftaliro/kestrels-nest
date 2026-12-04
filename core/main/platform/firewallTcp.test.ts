// The per-game firewall rule opens UDP and TCP ports as each game's servers need them (a TCP
// game like Terraria needs its TCP port), still never a local-only port.
import { describe, it, expect } from 'vitest'
import { firewallScript, firewallState, type FirewallRuleInfo } from './winScripts'
import { entryFromPorts, withoutLocalOnly } from '../../../shared/net/ports'

const exe = 'C:\\Servers\\game\\Server.exe'
const rule = (o: Partial<FirewallRuleInfo>): FirewallRuleInfo => ({ name: 'GameHub: Game', enabled: 'True', direction: 'Inbound', action: 'Allow', protocol: 'UDP', ports: [], program: exe, ...o })

describe('firewall rules by protocol', () => {
  it('writes a UDP rule and a TCP rule for the same program, under one rule name', () => {
    const lines = firewallScript([{ program: exe, ports: [2456, 2457], tcpPorts: [7777] }], 'GameHub: Game').split('\r\n')
    const adds = lines.filter(l => l.includes('add rule'))
    expect(adds).toHaveLength(2)
    expect(adds[0]).toContain('protocol=UDP localport=2456,2457')
    expect(adds[1]).toContain('protocol=TCP localport=7777')
    expect(adds.every(l => l.includes(`program="${exe}"`) && l.includes('name="GameHub: Game"'))).toBe(true)
  })

  it('a TCP-only game gets only a TCP rule; UDP-only entries are as before', () => {
    const tcpOnly = firewallScript([{ program: exe, ports: [], tcpPorts: [7777, 7778] }], 'R').split('\r\n').filter(l => l.includes('add rule'))
    expect(tcpOnly).toEqual([expect.stringContaining('protocol=TCP localport=7777,7778')])
    const udpOnly = firewallScript([{ program: exe, ports: [16261] }], 'R').split('\r\n').filter(l => l.includes('add rule'))
    expect(udpOnly).toEqual([expect.stringContaining('protocol=UDP localport=16261')])
  })

  it('is up to date only when every UDP and TCP port is open with the right protocol', () => {
    const needed = [{ program: exe, ports: [2456], tcpPorts: [7777] }]
    expect(firewallState(needed, [rule({ ports: ['2456'] })], 'GameHub: Game').upToDate).toBe(false)
    expect(firewallState(needed, [rule({ ports: ['2456'] }), rule({ protocol: 'UDP', ports: ['7777'] })], 'GameHub: Game').upToDate).toBe(false)
    expect(firewallState(needed, [rule({ ports: ['2456'] }), rule({ protocol: 'TCP', ports: ['7777'] })], 'GameHub: Game').upToDate).toBe(true)
  })

  it('never opens a local-only port, whatever the protocol', () => {
    const r = withoutLocalOnly([{ program: exe, ports: [8211], tcpPorts: [8212, 7777] }], [8212])
    expect(r).toEqual({ entries: [{ program: exe, ports: [8211], tcpPorts: [7777] }], removed: [8212] })
    expect(withoutLocalOnly([{ program: exe, ports: [], tcpPorts: [8212] }], [8212]).entries).toEqual([])
  })

  it('builds an entry from port specs: public UDP and TCP, no local-only or non-public ports', () => {
    expect(entryFromPorts(exe, [
      { port: 7777, protocol: 'tcp', purpose: 'Game' },
      { port: 8211, protocol: 'udp', purpose: 'Game' },
      { port: 8212, protocol: 'tcp', purpose: 'Admin API', localOnly: true },
      { port: 27015, protocol: 'udp', purpose: 'Query', public: false },
    ])).toEqual({ program: exe, ports: [8211], tcpPorts: [7777] })
  })
})
