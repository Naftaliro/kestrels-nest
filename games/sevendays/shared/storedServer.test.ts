import { describe, it, expect } from 'vitest'
import { normalizeServer, newServer, applyEdit, serverPorts, portClash, freePorts, installFolderFor, isServerId, isBranchName, telnetKeyOf, cleanName, STORED_DEFAULTS } from './storedServer'

const base = (o: Record<string, unknown> = {}) => newServer('s-abc123', '/srv/game', '/srv/s-abc123', o as never, new Date('2026-12-04T00:00:00Z'))

describe('a stored 7 Days server', () => {
  it('fills defaults: telnet and the web dashboard local, remote admin off', () => {
    const s = base()
    expect(s).toMatchObject({ branch: 'public', port: 26900, telnetPort: 8081, webPort: 8080, remoteAdmin: false, webDashboard: false, shutdownWaitS: 10, createdAt: '2026-12-04T00:00:00.000Z' })
    expect(s.snapshots).toEqual(STORED_DEFAULTS.snapshots)
  })
  it('cleans what it reads: bad ports, branches and names', () => {
    const s = normalizeServer({ id: 's-abc123', port: 80, branch: 'v2.6 -validate', name: 'My "server" <b>', shutdownWaitS: 999, sandboxSeen: { code: 'abc', options: [] } } as never)
    expect(s.port).toBe(26900)
    expect(s.branch).toBe('public')
    expect(s.name).toBe('My server b')
    expect(s.shutdownWaitS).toBe(10)
    expect(s.sandboxSeen).toBeUndefined()
    expect(cleanName('   ')).toBe('My 7 Days server')
  })
  it('lets the window change only its own fields', () => {
    const s = applyEdit(base(), { name: 'New', installDir: 'C:\\Windows', dataDir: '/etc', remoteAdmin: true, port: 27000 })
    expect(s).toMatchObject({ name: 'New', installDir: '/srv/game', dataDir: '/srv/s-abc123', remoteAdmin: true, port: 27000 })
  })
  it('keeps the admin console and dashboard out of the ports to open', () => {
    const p = serverPorts({ ...base(), webDashboard: true })
    expect(p.filter(x => x.public).map(x => `${x.protocol}${x.port}`)).toEqual(['tcp26900', 'udp26900', 'udp26901', 'udp26902', 'udp26903'])
    expect(p.filter(x => x.localOnly).map(x => x.port)).toEqual([8081, 8080])
    expect(serverPorts(base()).some(x => x.port === 8080)).toBe(false)
  })
  it('finds clashes with other servers and picks free ports for a new one', () => {
    const a = base()
    const b = { ...base(), id: 's-def456', name: 'B', dataDir: '/srv/b' }
    expect(portClash(b, [a])).toMatch(/uses port 26900/)
    const free = freePorts([a])
    expect(free).toEqual({ port: 26910, telnetPort: 8091, webPort: 8090 })
    expect(portClash({ ...b, ...free }, [a])).toBeNull()
    expect(portClash({ ...b, ...free, dataDir: '/srv/s-abc123' }, [a])).toMatch(/same folder/)
    expect(portClash({ ...a, telnetPort: 26901 }, [])).toMatch(/same/)
  })
  it('shares one program folder per branch and checks ids', () => {
    expect(installFolderFor('public')).toBe('game')
    expect(installFolderFor('latest_experimental')).toBe('game-latest_experimental')
    expect(isServerId('s-abc123')).toBe(true)
    expect(isServerId('../x')).toBe(false)
    expect(isBranchName('v2.6')).toBe(true)
    expect(isBranchName('a b')).toBe(false)
    expect(telnetKeyOf('s-abc123')).toBe('server/s-abc123/telnet')
  })
})
