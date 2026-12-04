// Headless mode's small parts: the wire format, rate limits, Host/Origin checks, the device
// store, the certificate and the command line.

import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { mkdtempSync, rmSync, readFileSync, statSync, existsSync, writeFileSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import { createPublicKey, X509Certificate } from 'crypto'
import { toWire, fromWire } from '../../../shared/remote/wire'
import { FailureLimiter } from './rateLimit'
import { allowedHosts, hostProblem, originProblem } from './httpGuard'
import { DeviceStore, normalizeCode, cleanDeviceName, CODE_MAX_FAILURES, DEVICE_IDLE_MS } from './devices'
import { makeSelfSigned, loadOrMakeCert } from './cert'
import { parseHeadless, needsHeadlessRelaunch, DEFAULT_PORT } from './options'

describe('wire format', () => {
  it('round-trips what structured clone keeps', () => {
    const v = { a: undefined, d: new Date('2026-12-04T10:00:00Z'), m: new Map([['k', 1]]), s: new Set([1, 2]), b: new Uint8Array([0, 1, 254, 255, 7]), n: [NaN, Infinity, -Infinity, 1.5], big: 12n, nested: { x: [null, 'y'] } }
    const back = fromWire(JSON.parse(JSON.stringify(toWire(v)))) as typeof v
    expect('a' in back && back.a === undefined).toBe(true)
    expect(back.d).toEqual(v.d)
    expect(back.m.get('k')).toBe(1)
    expect([...back.s]).toEqual([1, 2])
    expect([...back.b]).toEqual([0, 1, 254, 255, 7])
    expect(back.n[0]).toBeNaN()
    expect(back.n.slice(1)).toEqual([Infinity, -Infinity, 1.5])
    expect(back.big).toBe(12n)
    expect(back.nested).toEqual({ x: [null, 'y'] })
  })
  it('keeps an object that uses the tag key as data', () => {
    const v = { $kn: 'date', v: 'not a date' }
    expect(fromWire(JSON.parse(JSON.stringify(toWire(v))))).toEqual(v)
  })
  it('drops prototype keys and refuses cycles', () => {
    const evil = JSON.parse('{"__proto__": {"polluted": true}, "ok": 1}')
    const back = fromWire(evil) as Record<string, unknown>
    expect(back.ok).toBe(1)
    expect(({} as Record<string, unknown>).polluted).toBeUndefined()
    const c: Record<string, unknown> = {}
    c.self = c
    expect(() => toWire(c)).toThrow()
  })
  it('round-trips byte arrays of every length', () => {
    for (let n = 0; n < 10; n++) {
      const b = new Uint8Array(n).map((_, i) => (i * 37) & 255)
      expect([...(fromWire(toWire(b)) as Uint8Array)]).toEqual([...b])
    }
  })
})

describe('failure limiter', () => {
  it('locks after max failures and unlocks after the lock time', () => {
    let t = 0
    const l = new FailureLimiter({ max: 3, windowMs: 1000, lockMs: 5000 }, () => t)
    expect(l.fail('a')).toBe(false)
    expect(l.fail('a')).toBe(false)
    expect(l.blockedFor('a')).toBe(0)
    expect(l.fail('a')).toBe(true)
    expect(l.blockedFor('a')).toBe(5000)
    expect(l.blockedFor('b')).toBe(0)
    t = 5001
    expect(l.blockedFor('a')).toBe(0)
  })
  it('forgets failures outside the window', () => {
    let t = 0
    const l = new FailureLimiter({ max: 2, windowMs: 1000, lockMs: 5000 }, () => t)
    l.fail('a')
    t = 2000
    expect(l.fail('a')).toBe(false)
  })
})

describe('Host and Origin checks', () => {
  const local = allowedHosts({ port: 7979, addresses: ['192.168.1.20', 'fe80::1%eth0'], hostnames: ['box'], lan: false })
  const lan = allowedHosts({ port: 7979, addresses: ['192.168.1.20', 'fe80::1%eth0'], hostnames: ['box', 'box.local'], lan: true })
  it('answers only to its own names', () => {
    expect(hostProblem('127.0.0.1:7979', local)).toBeNull()
    expect(hostProblem('localhost:7979', local)).toBeNull()
    expect(hostProblem('[::1]:7979', local)).toBeNull()
    expect(hostProblem('LOCALHOST:7979', local)).toBeNull()
    expect(hostProblem('192.168.1.20:7979', local)).not.toBeNull()
    expect(hostProblem('192.168.1.20:7979', lan)).toBeNull()
    expect(hostProblem('box.local:7979', lan)).toBeNull()
    expect(hostProblem('[fe80::1]:7979', lan)).toBeNull()
  })
  it('refuses DNS rebinding and odd hosts', () => {
    expect(hostProblem('evil.example:7979', lan)).toMatch(/unknown Host/)
    expect(hostProblem('localhost', local)).not.toBeNull()
    expect(hostProblem('localhost:80', local)).not.toBeNull()
    expect(hostProblem(undefined, local)).not.toBeNull()
    expect(hostProblem('localhost:7979@evil.example', local)).not.toBeNull()
  })
  it('needs the own Origin for anything that changes something', () => {
    const base = { scheme: 'http' as const, host: '127.0.0.1:7979' }
    expect(originProblem({ ...base, method: 'POST', origin: 'http://127.0.0.1:7979', secFetchSite: 'same-origin' })).toBeNull()
    expect(originProblem({ ...base, method: 'POST' })).toMatch(/no Origin/)
    expect(originProblem({ ...base, method: 'POST', origin: 'https://evil.example' })).toMatch(/foreign/)
    expect(originProblem({ ...base, method: 'POST', origin: 'null' })).toMatch(/foreign/)
    expect(originProblem({ ...base, method: 'POST', origin: 'http://localhost:7979' })).toMatch(/foreign/)
    expect(originProblem({ ...base, method: 'POST', origin: 'http://127.0.0.1:7979', secFetchSite: 'cross-site' })).toMatch(/Sec-Fetch/)
    expect(originProblem({ ...base, method: 'GET' })).toBeNull()
    expect(originProblem({ ...base, method: 'GET', origin: 'https://evil.example' })).toMatch(/foreign/)
    expect(originProblem({ ...base, method: 'GET', secFetchSite: 'cross-site' })).toMatch(/Sec-Fetch/)
    expect(originProblem({ scheme: 'https', host: '192.168.1.20:7979', method: 'POST', origin: 'http://192.168.1.20:7979' })).toMatch(/foreign/)
  })
})

describe('device store', () => {
  let dir: string
  let t: number
  let store: DeviceStore
  beforeEach(() => { dir = mkdtempSync(join(tmpdir(), 'kn-dev-')); t = 1_000_000; store = new DeviceStore(dir, () => t) })
  afterEach(() => rmSync(dir, { recursive: true, force: true }))

  it('pairs once with a code and stores only hashes', () => {
    const { code } = store.newPairingCode()
    expect(code).toMatch(/^[A-HJ-NP-Z2-9]{8}$/)
    expect(readFileSync(store.codeFile, 'utf-8')).toContain(`${code.slice(0, 4)}-${code.slice(4)}`)
    const r = store.pair(` ${code.slice(0, 4).toLowerCase()}-${code.slice(4)} `, 'My <phone>', '10.0.0.2')
    expect(r.ok).toBe(true)
    if (!r.ok) return
    expect(r.device.name).toBe('My phone')
    expect(existsSync(store.codeFile)).toBe(false)
    const file = readFileSync(store.file, 'utf-8')
    expect(file).not.toContain(r.token)
    expect(file).not.toContain(code)
    if (process.platform !== 'win32') expect(statSync(store.file).mode & 0o077).toBe(0)
    expect(store.pair(code, 'again').ok).toBe(false)
    expect(store.authenticate(r.token)?.id).toBe(r.device.id)
    // another last letter (the token may end in A already)
    expect(store.authenticate(`${r.token.slice(0, -1)}${r.token.endsWith('A') ? 'E' : 'A'}`)).toBeNull()
    expect(store.authenticate('short')).toBeNull()
  })

  it('burns a code after too many wrong tries, and expires it', () => {
    const { code } = store.newPairingCode()
    for (let i = 0; i < CODE_MAX_FAILURES - 1; i++) expect(store.pair('AAAAAAAA', 'x')).toEqual({ ok: false, reason: 'wrong' })
    expect(store.pair('AAAAAAAA', 'x')).toEqual({ ok: false, reason: 'burned' })
    expect(store.pair(code, 'x')).toEqual({ ok: false, reason: 'none' })
    const c2 = store.newPairingCode()
    t += 11 * 60_000
    expect(store.pair(c2.code, 'x')).toEqual({ ok: false, reason: 'expired' })
  })

  it('a new code replaces the old one', () => {
    const a = store.newPairingCode()
    const b = store.newPairingCode()
    expect(store.pair(a.code, 'x').ok).toBe(false)
    expect(store.pair(b.code, 'x').ok).toBe(true)
  })

  it('revokes by id or name, and idle devices stop working', () => {
    const p1 = store.pair(store.newPairingCode().code, 'Laptop')
    const p2 = store.pair(store.newPairingCode().code, 'Phone')
    if (!p1.ok || !p2.ok) throw new Error('pairing failed')
    expect(store.list().map(d => d.name)).toEqual(['Laptop', 'Phone'])
    expect(JSON.stringify(store.list())).not.toContain('tokenHash')
    expect(store.revoke('phone').map(d => d.id)).toEqual([p2.device.id])
    expect(store.authenticate(p2.token)).toBeNull()
    expect(store.revoke(p1.device.id)).toHaveLength(1)
    expect(store.authenticate(p1.token)).toBeNull()
    const p3 = store.pair(store.newPairingCode().code, 'Tablet')
    if (!p3.ok) throw new Error('pairing failed')
    t += DEVICE_IDLE_MS + 1
    expect(store.authenticate(p3.token)).toBeNull()
  })

  it('keeps a revoke made by another process (read-modify-write)', () => {
    const p = store.pair(store.newPairingCode().code, 'A')
    if (!p.ok) throw new Error('pairing failed')
    const other = new DeviceStore(dir, () => t)
    other.revoke(p.device.id)
    t += 120_000
    expect(store.authenticate(p.token)).toBeNull()
    expect(store.list()).toEqual([])
  })

  it('refuses a damaged file instead of starting empty', () => {
    writeFileSync(store.file, '{nope')
    expect(() => store.list()).toThrow()
    expect(store.authenticate('x'.repeat(43))).toBeNull()
  })

  it('cleans names and codes', () => {
    expect(normalizeCode('ab cd-ef gh')).toBe('ABCDEFGH')
    expect(normalizeCode(42)).toBe('')
    expect(cleanDeviceName('  ')).toBe('Browser')
    expect(cleanDeviceName('a\u0000b"c')).toBe('abc')
    expect(cleanDeviceName('x'.repeat(100))).toHaveLength(40)
  })
})

describe('self-signed certificate', () => {
  it('is a valid X.509 certificate for the given names', () => {
    const c = makeSelfSigned({ commonName: 'box', dnsNames: ['localhost', 'box', 'box.local'], ips: ['127.0.0.1', '::1', '192.168.1.20', 'fe80::1'] })
    const x = new X509Certificate(c.certPem)
    expect(x.verify(createPublicKey(c.keyPem))).toBe(true)
    expect(x.checkHost('box.local')).toBe('box.local')
    expect(x.checkIP('192.168.1.20')).toBe('192.168.1.20')
    expect(x.checkIP('::1')).toBeTruthy()
    expect(x.checkHost('evil.example')).toBeUndefined()
    expect(x.ca).toBe(false)
    expect(c.fingerprint).toMatch(/^([0-9A-F]{2}:){31}[0-9A-F]{2}$/)
    expect(new Date(x.validTo).getTime() - Date.now()).toBeGreaterThan(390 * 24 * 3600_000)
  })
  it('is kept while it covers the names, made again when they change', () => {
    const dir = mkdtempSync(join(tmpdir(), 'kn-tls-'))
    try {
      const a = loadOrMakeCert(dir, { commonName: 'box', dnsNames: ['box'], ips: ['127.0.0.1'] })
      const b = loadOrMakeCert(dir, { commonName: 'box', dnsNames: ['box'], ips: ['127.0.0.1'] })
      expect(a.fresh).toBe(true)
      expect(b.fresh).toBe(false)
      expect(b.fingerprint).toBe(a.fingerprint)
      const c = loadOrMakeCert(dir, { commonName: 'box', dnsNames: ['box'], ips: ['127.0.0.1', '10.0.0.5'] })
      expect(c.fresh).toBe(true)
      if (process.platform !== 'win32') expect(statSync(join(dir, 'key.pem')).mode & 0o077).toBe(0)
    } finally { rmSync(dir, { recursive: true, force: true }) }
  })
})

describe('device roles', () => {
  let dir: string
  let store: DeviceStore
  beforeEach(() => { dir = mkdtempSync(join(tmpdir(), 'kn-role-')); store = new DeviceStore(dir) })
  afterEach(() => rmSync(dir, { recursive: true, force: true }))

  it('gives a device the role its code was made with', () => {
    const a = store.newPairingCode()
    const ra = store.pair(a.code, 'Desk')
    const b = store.newPairingCode(undefined, 'view')
    expect(store.pendingCodeRole()).toBe('view')
    expect(readFileSync(store.codeFile, 'utf-8')).toContain('view only')
    const rb = store.pair(b.code, 'Wall')
    expect(ra.ok && ra.device.role).toBe('full')
    expect(rb.ok && rb.device.role).toBe('view')
    expect(store.pendingCodeRole()).toBeNull()
    expect(rb.ok && store.authenticate(rb.token)?.role).toBe('view')
    expect(store.list().map(d => [d.name, d.role])).toEqual([['Desk', 'full'], ['Wall', 'view']])
  })

  it('keeps devices paired before roles existed as full access', () => {
    writeFileSync(join(dir, 'devices.json'), JSON.stringify({ v: 1, pairing: null, devices: [{ id: 'd_0123456789ab', name: 'Old', tokenHash: 'ab'.repeat(32), createdAt: 1, lastSeenAt: Date.now() }] }))
    expect(store.list()[0].role).toBe('full')
    // an odd value in the file is not a role: full, as before
    writeFileSync(join(dir, 'devices.json'), JSON.stringify({ v: 1, pairing: null, devices: [{ id: 'd_0123456789ab', name: 'Old', tokenHash: 'ab'.repeat(32), createdAt: 1, lastSeenAt: Date.now(), role: 'admin' }] }))
    expect(store.list()[0].role).toBe('full')
  })

  it('changes a role by id or name', () => {
    const c = store.newPairingCode()
    const r = store.pair(c.code, 'Laptop')
    expect(store.setRole('laptop', 'view')?.role).toBe('view')
    expect(r.ok && store.authenticate(r.token)?.role).toBe('view')
    expect(store.setRole(r.ok ? r.device.id : '', 'full')?.role).toBe('full')
    expect(store.setRole('nobody', 'view')).toBeNull()
  })
})

describe('command line', () => {
  const p = (...a: string[]) => parseHeadless(['kestrels-nest', ...a])
  it('is null for the desktop app', () => {
    expect(p()).toBeNull()
    expect(p('--user-data-dir=x', 'kestrelsnest://join/abc')).toBeNull()
  })
  it('reads the headless options', () => {
    expect(p('--headless')).toEqual({ ok: true, options: { command: 'serve', port: DEFAULT_PORT, bind: '127.0.0.1', lan: false, allowHosts: [], keepServersOnExit: false } })
    const lan = p('--headless', '--lan', '--port', '7901', '--allow-host=box.tailnet.ts.net', '--keep-servers-on-exit')
    expect(lan).toEqual({ ok: true, options: { command: 'serve', port: 7901, bind: '0.0.0.0', lan: true, allowHosts: ['box.tailnet.ts.net'], keepServersOnExit: true } })
    expect(p('--headless', '--bind', '192.168.1.20')).toMatchObject({ ok: true, options: { bind: '192.168.1.20', lan: true } })
    expect(p('--headless', '--bind', '127.0.0.1')).toMatchObject({ ok: true, options: { lan: false } })
    expect(p('--pair')).toMatchObject({ ok: true, options: { command: 'pair' } })
    expect(p('--list-devices')).toMatchObject({ ok: true, options: { command: 'list' } })
    expect(p('--revoke', 'd_0123456789ab')).toMatchObject({ ok: true, options: { command: 'revoke', revoke: 'd_0123456789ab' } })
  })
  it('refuses bad values', () => {
    expect(p('--headless', '--port', '80')).toMatchObject({ ok: false })
    expect(p('--headless', '--port', 'x')).toMatchObject({ ok: false })
    expect(p('--headless', '--bind', 'example.com')).toMatchObject({ ok: false })
    expect(p('--headless', '--lan', '--allow-host', 'a b')).toMatchObject({ ok: false })
    expect(p('--headless', '--allow-host', 'box')).toMatchObject({ ok: false })
    expect(p('--revoke')).toMatchObject({ ok: false })
    expect(p('--set-role', 'laptop')).toMatchObject({ ok: false })
    expect(p('--set-role', '--view-only')).toMatchObject({ ok: false })
    expect(p('--set-role', 'laptop', '--view-only', '--full')).toMatchObject({ ok: false })
    expect(p('--headless', '--view-only')).toMatchObject({ ok: false })
    expect(p('--pair', '--full')).toMatchObject({ ok: false })
  })
  it('reads roles: view-only codes and changing a device', () => {
    expect(p('--pair')).toMatchObject({ ok: true, options: { command: 'pair', role: 'full' } })
    expect(p('--pair', '--view-only')).toMatchObject({ ok: true, options: { command: 'pair', role: 'view' } })
    expect(p('--set-role', 'Wall tablet', '--view-only')).toMatchObject({ ok: true, options: { command: 'set-role', target: 'Wall tablet', role: 'view' } })
    expect(p('--set-role', 'd_0123456789ab', '--full')).toMatchObject({ ok: true, options: { command: 'set-role', target: 'd_0123456789ab', role: 'full' } })
  })
  it('restarts once on Linux with the headless display backend', () => {
    expect(needsHeadlessRelaunch(['e', '--headless'], 'linux')).toBe(true)
    expect(needsHeadlessRelaunch(['e', '--pair'], 'linux')).toBe(true)
    expect(needsHeadlessRelaunch(['e', '--headless', '--ozone-platform=headless'], 'linux')).toBe(false)
    expect(needsHeadlessRelaunch(['e', '--headless'], 'win32')).toBe(false)
    expect(needsHeadlessRelaunch(['e'], 'linux')).toBe(false)
  })
})

describe('stop signals', () => {
  it('quits at once only on a second Ctrl+C, not on a repeated SIGTERM', async () => {
    const { secondSignal } = await import('./options')
    expect(secondSignal('SIGINT')).toBe('force')
    expect(secondSignal('SIGTERM')).toBe('ignore')
    expect(secondSignal('SIGHUP')).toBe('ignore')
  })
})
