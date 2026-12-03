import { describe, it, expect } from 'vitest'
import { applyEdit, adminKeyOf, isServerId, launchProfile, newServer, normalizeServer, portClash, serverPorts, STORED_DEFAULTS } from './storedServer'
import { portsToOpen } from '../../../shared/net/ports'

const NOW = new Date('2026-12-03T10:00:00Z')

describe('stored Palworld servers', () => {
  it('starts with the friendly defaults: 8 players, console friends off, game backups untouched', () => {
    const s = newServer('s-abc123', 'C:\\srv', {}, NOW)
    expect(s).toMatchObject({ port: 8211, restPort: 8212, players: 8, consoleFriends: false, shutdownWaitS: 10, createdAt: NOW.toISOString() })
    expect(s.snapshots).toEqual(STORED_DEFAULTS.snapshots)
    expect(JSON.stringify(s)).not.toMatch(/password/i)
  })

  it('cleans what comes from disk or the window', () => {
    const s = normalizeServer({ id: 's-abc123', name: '  "Big" world ', port: 80, players: 99, restPort: 'x', extraArgs: ['-a', 3, ''], shutdownWaitS: 900 } as never)
    expect(s.name).toBe('Big world')
    expect(s.port).toBe(8211)
    expect(s.players).toBe(8)
    expect(s.restPort).toBe(8212)
    expect(s.extraArgs).toEqual(['-a'])
    expect(s.shutdownWaitS).toBe(10)
  })

  it('edits only the fields the window may change', () => {
    const s = newServer('s-abc123', 'C:\\srv', { publicIp: '1.2.3.4' }, NOW)
    const e = applyEdit(s, { players: 12, installDir: 'C:\\Windows', id: 's-other1', createdAt: 'x', publicIp: '' })
    expect(e.players).toBe(12)
    expect(e.installDir).toBe('C:\\srv')
    expect(e.id).toBe('s-abc123')
    expect(e.createdAt).toBe(NOW.toISOString())
    expect(e.publicIp).toBeUndefined()
    expect(applyEdit(s, null)).toBe(s)
  })

  it('knows server ids and where the admin password is kept', () => {
    expect(isServerId('s-abc123')).toBe(true)
    expect(isServerId('../x')).toBe(false)
    expect(adminKeyOf('s-abc123')).toBe('server/s-abc123/admin')
  })

  it('turns console friends into a community server', () => {
    const s = newServer('s-abc123', 'C:\\srv', { consoleFriends: true, noModsOnce: true }, NOW)
    expect(launchProfile(s)).toMatchObject({ community: true, noMods: true, players: 8, port: 8211 })
    expect(launchProfile({ ...s, consoleFriends: false, noModsOnce: undefined })).toMatchObject({ community: false })
    expect(launchProfile({ ...s, noModsOnce: undefined }).noMods).toBeUndefined()
  })

  it('never lists the admin API as a port to open', () => {
    const off = serverPorts({ port: 8211, restPort: 8212, consoleFriends: false })
    expect(portsToOpen(off).map(p => p.port)).toEqual([8211])
    const on = serverPorts({ port: 8211, restPort: 8212, consoleFriends: true })
    expect(portsToOpen(on).map(p => p.port)).toEqual([8211, 27015])
    expect(on.find(p => p.port === 8212)?.localOnly).toBe(true)
  })

  it('spots another server on the same ports or folder', () => {
    const a = newServer('s-aaaaaa', 'C:\\a', {}, NOW)
    const b = newServer('s-bbbbbb', 'C:\\b', { port: 8221, restPort: 8222 }, NOW)
    expect(portClash(a, [b])).toBeNull()
    expect(portClash(a, [a])).toBeNull()
    expect(portClash(a, [{ ...b, port: 8211 }])).toMatch(/game port 8211/)
    expect(portClash(a, [{ ...b, restPort: 8212 }])).toMatch(/admin API port 8212/)
    expect(portClash(a, [{ ...b, installDir: 'C:\\a' }])).toMatch(/same server folder/)
  })
})
