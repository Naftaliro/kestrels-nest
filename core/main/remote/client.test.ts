// The desktop app as a client of a headless host, against the real headless web server
// (server.ts) over real HTTP(S): pairing (wrong codes, the lockout, the right one), the key in
// the encrypted store and never in what the window gets, "does the host still know this PC",
// a certificate that changed, and removing a host (the host forgets this PC too).
// The transport here is Node's (the app's is Electron's net in a pinned session,
// clientElectron.ts); it makes the same pinning decision (pinDecision) before a request goes out.

import { describe, it, expect, afterEach } from 'vitest'
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import { request as httpRequest } from 'http'
import { request as httpsRequest } from 'https'
import { connect as tlsConnect, type TLSSocket } from 'tls'
import { DeviceStore, formatCode } from './devices'
import { RemoteServer } from './server'
import { allowedHosts } from './httpGuard'
import { remoteDecision, type GuardContext } from './channels'
import { makeSelfSigned, type Cert } from './cert'
import { RemoteHostStore, viewOf } from './hostStore'
import { RemoteClient, type ClientTransport, type HttpOutcome } from './client'
import { deviceCookieName, parseOrigin, pinDecision } from '../../../shared/remote/client'

const g: GuardContext = { knownFolders: () => [], samePath: (a, b) => a === b, inside: () => false }

const cipher = {
  available: () => true,
  encrypt: (s: string) => `enc:${Buffer.from(s).reverse().toString('base64')}`,
  decrypt: (s: string) => Buffer.from(s.slice(4), 'base64').reverse().toString(),
}

interface Host { server: RemoteServer; store: DeviceStore; port: number; cert?: Cert; dir: string }
const running: RemoteServer[] = []

async function startHost(o: { tls?: Cert; port?: number; dir?: string } = {}): Promise<Host> {
  const dir = o.dir ?? mkdtempSync(join(tmpdir(), 'kn-host-'))
  const web = join(dir, 'dist')
  mkdirSync(web, { recursive: true })
  writeFileSync(join(web, 'index.html'), '<!doctype html><html><head></head><body></body></html>')
  const store = new DeviceStore(join(dir, 'remote'))
  const hosts = new Set<string>()
  const server = new RemoteServer({
    store, staticDir: web, os: 'windows', bind: '127.0.0.1', port: o.port ?? 0, allowedHosts: hosts,
    ...(o.tls ? { tls: o.tls } : {}),
    decide: (c, a) => remoteDecision(c, a, g),
    dispatch: { invoke: async () => null, send: () => undefined },
    log: () => undefined,
  })
  const port = (await server.start()).port
  for (const h of allowedHosts({ port, addresses: [], hostnames: [], lan: false })) hosts.add(h)
  running.push(server)
  return { server, store, port, cert: o.tls, dir }
}

afterEach(async () => { while (running.length) await running.pop()!.stop() })

// Node stand-in for Electron's net in a pinned session: a cookie jar per session, and the
// TLS connection is checked against the pin before the request goes out on it
function nodeTransport() {
  const jars = new Map<string, Map<string, string>>()
  const seenRequests: Array<{ path: string; cookie?: string }> = []
  const t: ClientTransport & { seen: typeof seenRequests; jars: typeof jars } = {
    seen: seenRequests,
    jars,
    async request(ref, r): Promise<HttpOutcome> {
      const o = parseOrigin(ref.origin)!
      const jar = jars.get(ref.partition) ?? new Map<string, string>()
      jars.set(ref.partition, jar)
      const name = deviceCookieName(o.scheme)
      if (r.token) jar.set(name, r.token)
      if (o.scheme === 'https') {
        let sock: TLSSocket
        try {
          sock = await new Promise<TLSSocket>((ok, fail) => { const s = tlsConnect({ host: o.host, port: o.port, rejectUnauthorized: false }); s.once('secureConnect', () => ok(s)); s.once('error', fail) })
        } catch (e) { return { kind: 'offline', detail: String(e) } }
        const fp = sock.getPeerCertificate().fingerprint256
        sock.destroy()
        if (pinDecision({ expectedHost: o.host, requestHost: o.host, pinned: ref.fingerprint, presented: fp }) !== 'accept') return { kind: 'cert-changed', seen: fp }
      }
      const cookie = [...jar].map(([k, v]) => `${k}=${v}`).join('; ')
      const body = r.method === 'POST' ? JSON.stringify(r.body ?? {}) : undefined
      return new Promise<HttpOutcome>(resolve => {
        const req = (o.scheme === 'https' ? httpsRequest : httpRequest)({
          host: o.host, port: o.port, method: r.method, path: r.path, agent: false, rejectUnauthorized: false,
          headers: { Accept: 'application/json', ...(cookie ? { Cookie: cookie } : {}), ...(r.method === 'POST' ? { Origin: ref.origin, 'Content-Type': 'application/json', 'X-KN': '1' } : {}) },
        }, res => {
          let text = ''
          res.setEncoding('utf8')
          res.on('data', c => { text += c })
          res.on('end', () => {
            for (const sc of res.headers['set-cookie'] || []) {
              const [pair] = sc.split(';')
              const i = pair.indexOf('=')
              const k = pair.slice(0, i)
              const v = pair.slice(i + 1)
              if (/Max-Age=0/i.test(sc) || !v) jar.delete(k)
              else jar.set(k, v)
            }
            let parsed: Record<string, unknown> | null = null
            try { parsed = JSON.parse(text) } catch { /* not JSON */ }
            const token = r.path === '/api/pair' && res.statusCode === 200 ? jar.get(name) : undefined
            resolve({ kind: 'response', status: res.statusCode || 0, body: parsed, ...(token ? { token } : {}) })
          })
        })
        seenRequests.push({ path: r.path, ...(cookie ? { cookie } : {}) })
        req.on('error', e => resolve({ kind: 'offline', detail: String(e) }))
        req.setTimeout(r.timeoutMs, () => req.destroy(new Error('timeout')))
        if (body) req.write(body)
        req.end()
      })
    },
    async peekCertificate(a, timeoutMs) {
      return new Promise(resolve => {
        const s = tlsConnect({ host: a.host, port: a.port, rejectUnauthorized: false })
        const timer = setTimeout(() => { s.destroy(); resolve({ ok: false, kind: 'timeout', detail: 'timeout' }) }, timeoutMs)
        s.once('secureConnect', () => { clearTimeout(timer); const fp = s.getPeerCertificate().fingerprint256; s.destroy(); resolve({ ok: true, fingerprint: fp }) })
        s.once('error', (e: NodeJS.ErrnoException) => { clearTimeout(timer); resolve({ ok: false, kind: e.code === 'ECONNREFUSED' ? 'offline' : 'not-tls', detail: String(e.code) }) })
      })
    },
    async forget(partition) { jars.delete(partition) },
  }
  return t
}

function makeClient() {
  const dir = mkdtempSync(join(tmpdir(), 'kn-client-'))
  const store = new RemoteHostStore(join(dir, 'remote-hosts'), cipher)
  const t = nodeTransport()
  let changes = 0
  const client = new RemoteClient(store, t, { deviceName: () => 'Desk PC', isOpen: () => false, onChange: () => { changes++ } })
  return { dir, store, t, client, changes: () => changes }
}

const newCode = (h: Host) => formatCode(h.store.newPairingCode().code)

describe('the desktop app pairing with a headless host', () => {
  it('pairs over https with the checked certificate and keeps the key out of the window', async () => {
    const cert = makeSelfSigned({ commonName: 'box', dnsNames: ['localhost'], ips: ['127.0.0.1'] })
    const h = await startHost({ tls: cert })
    const { client, store, t, dir } = makeClient()

    const seen = await client.inspect(`127.0.0.1:${h.port}`)
    expect(seen.ok).toBe(true)
    if (!seen.ok) return
    expect(seen.https).toBe(true)
    expect(seen.fingerprint).toBe(cert.fingerprint)
    expect(seen.origin).toBe(`https://127.0.0.1:${h.port}`)
    expect(seen.suggestedName).toBe('This computer')

    const code = newCode(h)
    const r = await client.pair({ origin: seen.origin, fingerprint: seen.fingerprint, code, name: 'Closet box' })
    expect(r.ok).toBe(true)
    if (!r.ok) return
    expect(r.host).toMatchObject({ name: 'Closet box', https: true, fingerprint: cert.fingerprint, deviceName: 'Desk PC', status: 'online' })
    // the host knows this PC by the name it sent
    expect(h.store.list().map(d => d.name)).toEqual(['Desk PC'])

    // the key: in the store, encrypted on disk, and nowhere in what the window gets
    const token = store.token(r.host.id)!
    expect(token).toMatch(/^[A-Za-z0-9_-]{40,60}$/)
    expect(h.store.authenticate(token)).not.toBeNull()
    const disk = readFileSync(join(dir, 'remote-hosts', 'secrets.json'), 'utf-8') + readFileSync(join(dir, 'remote-hosts', 'hosts.json'), 'utf-8')
    expect(disk).not.toContain(token)
    expect(JSON.parse(readFileSync(join(dir, 'remote-hosts', 'secrets.json'), 'utf-8'))[`host/${r.host.id}/token`].enc).toBe('os')
    for (const v of [r.host, ...client.views(), viewOf(store.get(r.host.id)!, { status: 'online' }, false)]) {
      expect(JSON.stringify(v)).not.toContain(token)
      expect(Object.keys(v)).not.toContain('token')
    }
    // the scratch session used for pairing is gone
    expect([...t.jars.keys()].some(k => k.startsWith('kn-remote-pair-'))).toBe(false)

    // the host still knows it
    expect((await client.probe(r.host.id)).status).toBe('online')
    const prep = await client.prepareOpen(r.host.id)
    expect(prep.ok).toBe(true)
    if (prep.ok) { expect(prep.token).toBe(token); expect(prep.ref.partition).toMatch(/^kn-remote-h_[0-9a-f]{12}-[0-9a-f]{16}$/) }
  })

  it('pairs over plain http on this computer, and only there', async () => {
    const h = await startHost()
    const { client } = makeClient()
    // nothing typed: https first, then http on this computer
    const seen = await client.inspect(`127.0.0.1:${h.port}`)
    expect(seen).toMatchObject({ ok: true, https: false, fingerprint: null, origin: `http://127.0.0.1:${h.port}` })
    const r = await client.pair({ origin: `http://127.0.0.1:${h.port}`, fingerprint: null, code: newCode(h) })
    expect(r.ok).toBe(true)
    // http to anywhere else never gets that far
    expect((await client.inspect('http://192.168.1.20:7979')).ok).toBe(false)
    expect((await client.pair({ origin: 'http://192.168.1.20:7979', fingerprint: null, code: 'ABCD-EFGH' })).ok).toBe(false)
  })

  it('says a wrong code plainly, then that the host makes it wait', async () => {
    const h = await startHost()
    const { client, store } = makeClient()
    newCode(h)
    const origin = `http://127.0.0.1:${h.port}`
    const first = await client.pair({ origin, fingerprint: null, code: 'AAAA-AAAA' })
    expect(first).toMatchObject({ ok: false, reason: 'wrong-code' })
    if (!first.ok) expect(first.error).toMatch(/isn't right.*15 minutes/)
    for (let i = 0; i < 4; i++) await client.pair({ origin, fingerprint: null, code: 'AAAA-AAAA' })
    // five wrong: this address waits 15 minutes, even with the right code
    const locked = await client.pair({ origin, fingerprint: null, code: newCode(h) })
    expect(locked).toMatchObject({ ok: false, reason: 'locked' })
    if (!locked.ok) expect(locked.error).toMatch(/minute/)
    expect(store.list()).toEqual([])
  })

  it('passes on the host\'s words for an expired or missing code', async () => {
    const h = await startHost()
    const { client } = makeClient()
    const r = await client.pair({ origin: `http://127.0.0.1:${h.port}`, fingerprint: null, code: 'ABCD-EFGH' })
    expect(r).toMatchObject({ ok: false, reason: 'no-code' })
    if (!r.ok) expect(r.error).toMatch(/no pairing code right now/)
  })

  it('refuses a certificate other than the one on screen without sending the code', async () => {
    const real = makeSelfSigned({ commonName: 'box', dnsNames: ['localhost'], ips: ['127.0.0.1'] })
    const other = makeSelfSigned({ commonName: 'box', dnsNames: ['localhost'], ips: ['127.0.0.1'] })
    const h = await startHost({ tls: real })
    const { client, t } = makeClient()
    const r = await client.pair({ origin: `https://127.0.0.1:${h.port}`, fingerprint: other.fingerprint, code: newCode(h) })
    expect(r).toMatchObject({ ok: false, reason: 'cert-changed' })
    expect(t.seen.filter(s => s.path === '/api/pair')).toEqual([])
    expect(h.store.list()).toEqual([])
    // and without a checked certificate it doesn't even try
    expect(await client.pair({ origin: `https://127.0.0.1:${h.port}`, fingerprint: null, code: 'ABCD-EFGH' })).toMatchObject({ ok: false, reason: 'problem' })
  })

  it('notices when the host removed this PC, and pairs again in place', async () => {
    const h = await startHost()
    const { client, store } = makeClient()
    const origin = `http://127.0.0.1:${h.port}`
    const r = await client.pair({ origin, fingerprint: null, code: newCode(h), name: 'Box' })
    if (!r.ok) throw new Error(r.error)
    const firstDevice = h.store.list()[0].id
    h.store.revoke(firstDevice)
    expect((await client.probe(r.host.id)).status).toBe('removed')
    const open = await client.prepareOpen(r.host.id)
    expect(open).toMatchObject({ ok: false, status: 'removed' })
    if (!open.ok) expect(open.error).toMatch(/Pair it again/)

    // the same address can't be added twice; pairing again replaces the key in place
    expect(await client.pair({ origin, fingerprint: null, code: newCode(h) })).toMatchObject({ ok: false, reason: 'problem' })
    const again = await client.pair({ origin, fingerprint: null, code: newCode(h), replaceId: r.host.id })
    expect(again.ok).toBe(true)
    if (!again.ok) return
    expect(again.host.id).toBe(r.host.id)
    expect(again.host.name).toBe('Box')
    expect(store.list()).toHaveLength(1)
    expect((await client.probe(r.host.id)).status).toBe('online')
  })

  it('stops at a changed certificate, never accepts it by itself, and re-pairs after a check', async () => {
    const first = makeSelfSigned({ commonName: 'box', dnsNames: ['localhost'], ips: ['127.0.0.1'] })
    let h = await startHost({ tls: first })
    const { client, store, t } = makeClient()
    const origin = `https://127.0.0.1:${h.port}`
    const r = await client.pair({ origin, fingerprint: first.fingerprint, code: newCode(h) })
    if (!r.ok) throw new Error(r.error)
    const oldDevice = h.store.list()[0].id

    // the host comes back with a new certificate (same data folder, same devices)
    const port = h.port
    await h.server.stop()
    running.pop()
    const second = makeSelfSigned({ commonName: 'box', dnsNames: ['localhost'], ips: ['127.0.0.1'] })
    h = await startHost({ tls: second, port, dir: h.dir })

    const before = t.seen.length
    const s = await client.probe(r.host.id)
    expect(s.status).toBe('cert-changed')
    expect(s.seenFingerprint).toBe(second.fingerprint)
    // the key never went to the new certificate
    expect(t.seen.length).toBe(before)
    expect((await client.prepareOpen(r.host.id))).toMatchObject({ ok: false, status: 'cert-changed' })
    expect(store.get(r.host.id)!.fingerprint).toBe(first.fingerprint)

    // the user looks again, compares, and pairs with a new code: the new certificate is pinned
    // and the host's old entry for this PC goes
    const seen = await client.inspect(origin)
    if (!seen.ok) throw new Error(seen.error)
    expect(seen.fingerprint).toBe(second.fingerprint)
    expect(seen.existingId).toBe(r.host.id)
    const again = await client.pair({ origin, fingerprint: seen.fingerprint, code: newCode(h), replaceId: r.host.id })
    expect(again.ok).toBe(true)
    expect(store.get(r.host.id)!.fingerprint).toBe(second.fingerprint)
    expect((await client.probe(r.host.id)).status).toBe('online')
    await new Promise(ok => setTimeout(ok, 200))
    expect(h.store.list().map(d => d.id)).not.toContain(oldDevice)
    expect(h.store.list()).toHaveLength(1)
  })

  it('says offline when nothing answers', async () => {
    const h = await startHost()
    const { client } = makeClient()
    const r = await client.pair({ origin: `http://127.0.0.1:${h.port}`, fingerprint: null, code: newCode(h) })
    if (!r.ok) throw new Error(r.error)
    await h.server.stop()
    running.pop()
    expect((await client.probe(r.host.id)).status).toBe('offline')
    const open = await client.prepareOpen(r.host.id)
    expect(open).toMatchObject({ ok: false, status: 'offline' })
    if (!open.ok) expect(open.error).toMatch(/didn't answer/)
    expect((await client.inspect(`127.0.0.1:${h.port}`)).ok).toBe(false)
  })

  it('renames, and removes with the host told to forget this PC', async () => {
    const h = await startHost()
    const { client, store, dir } = makeClient()
    const r = await client.pair({ origin: `http://127.0.0.1:${h.port}`, fingerprint: null, code: newCode(h) })
    if (!r.ok) throw new Error(r.error)
    expect(client.rename(r.host.id, '  Living room  ')[0].name).toBe('Living room')
    expect(h.store.list()).toHaveLength(1)
    expect(await client.remove(r.host.id)).toEqual({ ok: true, toldHost: true })
    expect(h.store.list()).toEqual([])
    expect(store.list()).toEqual([])
    expect(store.token(r.host.id)).toBeUndefined()
    expect(JSON.parse(readFileSync(join(dir, 'remote-hosts', 'secrets.json'), 'utf-8'))).toEqual({})
    // an unreachable host is still removed here
    const h2 = await startHost()
    const r2 = await client.pair({ origin: `http://127.0.0.1:${h2.port}`, fingerprint: null, code: newCode(h2) })
    if (!r2.ok) throw new Error(r2.error)
    await h2.server.stop()
    running.pop()
    expect(await client.remove(r2.host.id)).toEqual({ ok: true, toldHost: false })
    expect(store.list()).toEqual([])
  })

  it('uses the cookie names the host sets', async () => {
    const tls = await startHost({ tls: makeSelfSigned({ commonName: 'x', dnsNames: [], ips: ['127.0.0.1'] }) })
    const plain = await startHost()
    expect(tls.server.cookieName).toBe(deviceCookieName('https'))
    expect(plain.server.cookieName).toBe(deviceCookieName('http'))
  })
})

describe('the hosts file', () => {
  it('keeps only well-formed hosts and refuses unusable keys', () => {
    const dir = mkdtempSync(join(tmpdir(), 'kn-hosts-'))
    const store = new RemoteHostStore(dir, cipher)
    expect(() => store.save({ name: 'x', origin: 'http://127.0.0.1:7979', fingerprint: null, deviceName: 'pc' }, 'short')).toThrow()
    expect(() => store.save({ name: 'x', origin: 'http://10.0.0.1:7979', fingerprint: null, deviceName: 'pc' }, 'a'.repeat(43))).toThrow()
    expect(() => store.save({ name: 'x', origin: 'https://box:7979', fingerprint: null, deviceName: 'pc' }, 'a'.repeat(43))).toThrow()
    const ok = store.save({ name: 'x', origin: 'http://127.0.0.1:7979', fingerprint: null, deviceName: 'pc' }, 'a'.repeat(43))
    expect(store.list()).toHaveLength(1)
    // a hand-edited file with an http host on the network: dropped, not used
    const f = JSON.parse(readFileSync(store.file, 'utf-8'))
    f.hosts.push({ ...ok, id: 'h_aaaaaaaaaaaa', origin: 'http://192.168.1.2:7979' })
    writeFileSync(store.file, JSON.stringify(f))
    expect(store.list().map(h => h.id)).toEqual([ok.id])
    // a damaged file is kept aside, never thrown away
    writeFileSync(store.file, '{nope')
    expect(store.list()).toEqual([])
  })
})
