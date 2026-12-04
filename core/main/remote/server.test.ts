// The headless web server end to end over real HTTP(S) on a free port: pairing, cookies, the
// Host/Origin checks, rate limits, the allowlist, the bridge calls and the event stream.

import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import { request as httpRequest } from 'http'
import { request as httpsRequest } from 'https'
import { DeviceStore } from './devices'
import { RemoteServer, type CallContext } from './server'
import { allowedHosts } from './httpGuard'
import { remoteDecision, type GuardContext } from './channels'
import { redactForRemote, HIDDEN } from './redact'
import { makeSelfSigned } from './cert'
import { fromWire, toWire } from '../../../shared/remote/wire'

interface Res { status: number; headers: Record<string, string | string[] | undefined>; body: string }

function call(port: number, path: string, o: { method?: string; headers?: Record<string, string>; body?: string; https?: boolean } = {}): Promise<Res> {
  return new Promise((resolve, reject) => {
    const req = (o.https ? httpsRequest : httpRequest)({ host: '127.0.0.1', port, path, method: o.method || 'GET', headers: o.headers, rejectUnauthorized: false }, res => {
      let body = ''
      res.setEncoding('utf8')
      res.on('data', c => { body += c })
      res.on('end', () => resolve({ status: res.statusCode || 0, headers: res.headers, body }))
    })
    req.on('error', reject)
    if (o.body) req.write(o.body)
    req.end()
  })
}

const g: GuardContext = { knownFolders: () => [], samePath: (a, b) => a === b, inside: () => false }

describe('headless web server', () => {
  let dir: string
  let store: DeviceStore
  let server: RemoteServer
  let port: number
  let host: string
  let calls: Array<{ channel: string; args: unknown[] }>
  let logs: string[]
  let lastCtx: CallContext | null

  async function boot(tls = false) {
    dir = mkdtempSync(join(tmpdir(), 'kn-srv-'))
    const web = join(dir, 'dist')
    mkdirSync(join(web, 'assets'), { recursive: true })
    writeFileSync(join(web, 'index.html'), '<!doctype html><html><head><title>app</title></head><body><div id="root"></div></body></html>')
    writeFileSync(join(web, 'assets', 'app-123.js'), 'console.log(1)')
    writeFileSync(join(dir, 'secret.txt'), 'top secret')
    store = new DeviceStore(join(dir, 'remote'))
    calls = []
    logs = []
    lastCtx = null
    const cert = tls ? makeSelfSigned({ commonName: 'test', dnsNames: ['localhost'], ips: ['127.0.0.1'] }) : undefined
    // port 0: pick a free one, then allow exactly that
    const hosts = new Set<string>()
    server = new RemoteServer({
      store, staticDir: web, os: 'linux', bind: '127.0.0.1', port: 0, allowedHosts: hosts,
      ...(cert ? { tls: cert } : {}),
      decide: (c, a, role) => remoteDecision(c, a, g, role),
      redact: (v, viewOnly) => redactForRemote(v, ['hunter22pw'], viewOnly),
      dispatch: {
        invoke: async (channel, args, c) => {
          calls.push({ channel, args }); lastCtx = c
          if (channel === 'hub:games:cached') return [{ id: 'valheim', when: new Date('2026-01-01T00:00:00Z'), gone: undefined }]
          if (channel === 'hub:servers:start') throw new Error('boom')
          if (channel === 'hub:servers:list') return { servers: [{ id: 'a', name: 'Friday', adminPassword: 'other-pass', hasPassword: true, note: 'pw is hunter22pw' }] }
          return null
        },
        send: (channel, args) => { calls.push({ channel, args }) },
      },
      log: l => logs.push(l),
    })
    port = (await server.start()).port
    for (const h of allowedHosts({ port, addresses: [], hostnames: [], lan: false })) hosts.add(h)
    host = `127.0.0.1:${port}`
  }

  const origin = (tls = false) => `${tls ? 'https' : 'http'}://127.0.0.1:${port}`
  const json = (body: unknown, extra: Record<string, string> = {}, tls = false) => ({
    method: 'POST', body: JSON.stringify(body), https: tls,
    headers: { 'Content-Type': 'application/json', 'X-KN': '1', Origin: origin(tls), 'Sec-Fetch-Site': 'same-origin', ...extra },
  })
  async function pairDevice(name = 'Test', role: 'full' | 'view' = 'full'): Promise<string> {
    const { code } = store.newPairingCode(undefined, role)
    const r = await call(port, '/api/pair', json({ code, name }))
    expect(r.status).toBe(200)
    const cookie = String((r.headers['set-cookie'] as string[])[0])
    return cookie.split(';')[0]
  }

  afterEach(async () => { await server.stop(); rmSync(dir, { recursive: true, force: true }) })

  describe('over HTTP on loopback', () => {
    beforeEach(() => boot(false))

    it('shows the pairing page to an unpaired browser, with strict headers', async () => {
      const r = await call(port, '/')
      expect(r.status).toBe(200)
      expect(r.body).toContain('Pairing code')
      expect(r.headers['x-frame-options']).toBe('DENY')
      expect(String(r.headers['content-security-policy'])).toContain("frame-ancestors 'none'")
      expect(r.headers['access-control-allow-origin']).toBeUndefined()
      // the app's files aren't served before pairing
      const a = await call(port, '/assets/app-123.js')
      expect(a.body).not.toContain('console.log')
      expect((await call(port, '/api/session')).status).toBe(401)
    })

    it('refuses a Host it does not answer to (DNS rebinding)', async () => {
      const r = await call(port, '/', { headers: { Host: `evil.example:${port}` } })
      expect(r.status).toBe(421)
      const p = await call(port, '/api/pair', json({ code: 'x' }, { Host: `evil.example:${port}`, Origin: `http://evil.example:${port}` }))
      expect(p.status).toBe(421)
    })

    it('refuses cross-site and form posts (CSRF)', async () => {
      const { code } = store.newPairingCode()
      expect((await call(port, '/api/pair', json({ code }, { Origin: 'https://evil.example' }))).status).toBe(403)
      expect((await call(port, '/api/pair', { method: 'POST', body: JSON.stringify({ code }), headers: { 'Content-Type': 'application/json', 'X-KN': '1' } })).status).toBe(403)
      expect((await call(port, '/api/pair', json({ code }, { 'Content-Type': 'text/plain' }))).status).toBe(415)
      expect((await call(port, '/api/pair', json({ code }, { 'X-KN': '0' }))).status).toBe(415)
      expect((await call(port, '/api/pair', json({ code }, { 'Sec-Fetch-Site': 'cross-site' }))).status).toBe(403)
      // none of those used the code up
      expect((await call(port, '/api/pair', json({ code, name: 'ok' }))).status).toBe(200)
    })

    it('pairs with the code into an HttpOnly SameSite=Strict cookie, once', async () => {
      const { code } = store.newPairingCode()
      const r = await call(port, '/api/pair', json({ code, name: 'Laptop' }))
      expect(r.status).toBe(200)
      const set = String((r.headers['set-cookie'] as string[])[0])
      expect(set).toMatch(/^kn_device=[A-Za-z0-9_-]{43};/)
      expect(set).toContain('HttpOnly')
      expect(set).toContain('SameSite=Strict')
      expect(set).toContain('Path=/')
      expect((await call(port, '/api/pair', json({ code, name: 'Again' }))).status).toBe(403)
      const cookie = set.split(';')[0]
      const s = await call(port, '/api/session', { headers: { Cookie: cookie } })
      expect(JSON.parse(s.body)).toMatchObject({ ok: true, os: 'linux', device: { name: 'Laptop' } })
      const page = await call(port, '/', { headers: { Cookie: cookie } })
      expect(page.body).toContain('<meta name="kn-remote" content="{&quot;os&quot;:&quot;linux&quot;,&quot;device&quot;:&quot;Laptop&quot;')
      expect((await call(port, '/assets/app-123.js', { headers: { Cookie: cookie } })).body).toBe('console.log(1)')
    })

    it('rate limits wrong codes', async () => {
      store.newPairingCode()
      const statuses: number[] = []
      for (let i = 0; i < 7; i++) statuses.push((await call(port, '/api/pair', json({ code: 'WRONGONE' }))).status)
      expect(statuses.slice(0, 4)).toEqual([403, 403, 403, 403])
      expect(statuses[4]).toBe(429)
      expect(statuses.slice(5)).toEqual([429, 429])
      // the right code doesn't help while locked out (and this one was burned anyway)
      const { code } = store.newPairingCode()
      const locked = await call(port, '/api/pair', json({ code }))
      expect(locked.status).toBe(429)
      expect(locked.headers['retry-after']).toBeDefined()
      expect(logs.some(l => /locked out for 15 minutes/.test(l))).toBe(true)
    })

    it('reads only a small body before pairing', async () => {
      store.newPairingCode()
      const r = await call(port, '/api/pair', json({ code: 'x'.repeat(10_000) }))
      expect(r.status).toBe(413)
    })

    it('rate limits unknown device tokens', async () => {
      let last = 0
      for (let i = 0; i < 22; i++) last = (await call(port, '/api/session', { headers: { Cookie: `kn_device=${'A'.repeat(43)}` } })).status
      expect(last).toBe(429)
    })

    it('calls allowed channels and refuses denied and unknown ones', async () => {
      const cookie = await pairDevice()
      const ok = await call(port, '/api/invoke', json({ channel: 'hub:games:cached', args: toWire([]) }, { Cookie: cookie }))
      expect(ok.status).toBe(200)
      const result = fromWire(JSON.parse(ok.body).result) as Array<{ when: Date; gone?: unknown }>
      expect(result[0].when).toBeInstanceOf(Date)
      expect('gone' in result[0]).toBe(true)

      const denied = await call(port, '/api/invoke', json({ channel: 'dialog:openFolder', args: [] }, { Cookie: cookie }))
      expect(denied.status).toBe(403)
      expect(JSON.parse(denied.body).error).toMatch(/only works in the app on the host/)
      for (const channel of ['shell:openExternal', 'updater:install', 'game:valheim:play:launch', 'nope:never', 'game:valheim:servers:openFolder']) {
        expect((await call(port, '/api/invoke', json({ channel, args: ['https://evil.example'] }, { Cookie: cookie }))).status, channel).toBe(403)
      }
      expect((await call(port, '/api/send', json({ channel: 'window:close', args: [] }, { Cookie: cookie }))).status).toBe(403)
      // a guarded one with a bad argument
      expect((await call(port, '/api/invoke', json({ channel: 'hub:settings:set', args: [{ steamcmdDir: '/tmp/x' }] }, { Cookie: cookie }))).status).toBe(403)
      expect(calls.map(c => c.channel)).toEqual(['hub:games:cached'])
      expect(logs.some(l => /denied dialog:openFolder/.test(l))).toBe(true)

      // a handler that throws: like a rejected ipcRenderer.invoke
      const boom = await call(port, '/api/invoke', json({ channel: 'hub:servers:start', args: ['valheim', 'a'] }, { Cookie: cookie }))
      expect(JSON.parse(boom.body)).toEqual({ ok: false, error: 'boom' })
      // a cross-site call with the right cookie is still refused
      expect((await call(port, '/api/invoke', json({ channel: 'hub:games:cached', args: [] }, { Cookie: cookie, Origin: 'https://evil.example' }))).status).toBe(403)
      // odd channel names and bodies
      expect((await call(port, '/api/invoke', json({ channel: '../x', args: [] }, { Cookie: cookie }))).status).toBe(400)
      expect((await call(port, '/api/invoke', json({ channel: 'hub:games:cached', args: 'x' }, { Cookie: cookie }))).status).toBe(400)
      expect((await call(port, '/api/invoke', { ...json({}, { Cookie: cookie }), body: '{' })).status).toBe(400)
    })

    it('streams events, and a handler\'s event.sender reaches the caller', async () => {
      const cookie = await pairDevice()
      const got: string[] = []
      const stream = await new Promise<import('http').IncomingMessage>((resolve, reject) => {
        const req = httpRequest({ host: '127.0.0.1', port, path: '/api/events', headers: { Cookie: cookie } }, resolve)
        req.on('error', reject)
        req.end()
      })
      expect(stream.statusCode).toBe(200)
      stream.setEncoding('utf8')
      stream.on('data', c => got.push(c))
      await new Promise(r => setTimeout(r, 50))
      const clientId = /"clientId":"([^"]+)"/.exec(got.join(''))![1]
      server.broadcast('hub:mods:changed', ['valheim'])
      await call(port, '/api/invoke', json({ channel: 'hub:games:detect', args: [] }, { Cookie: cookie, 'X-KN-Client': clientId }))
      lastCtx!.reply('game:pz:steamcmd:progress:1', ['line one'])
      await new Promise(r => setTimeout(r, 50))
      const text = got.join('')
      expect(text).toContain('data: {"channel":"hub:mods:changed","args":["valheim"]}')
      expect(text).toContain('"channel":"game:pz:steamcmd:progress:1","args":["line one"]')
      expect(lastCtx!.alive()).toBe(true)
      // the device is removed: its stream ends
      server.closeDevice(store.list()[0].id)
      await new Promise(r => setTimeout(r, 50))
      expect(server.streamCount).toBe(0)
      stream.destroy()
    })

    it('stops answering a revoked device at once', async () => {
      const cookie = await pairDevice('Phone')
      expect((await call(port, '/api/session', { headers: { Cookie: cookie } })).status).toBe(200)
      store.revoke('Phone')
      const r = await call(port, '/api/invoke', json({ channel: 'hub:games:cached', args: [] }, { Cookie: cookie }))
      expect(r.status).toBe(401)
      expect(String(r.headers['set-cookie'])).toContain('Max-Age=0')
    })

    it('manages devices from a paired browser', async () => {
      const a = await pairDevice('A')
      await pairDevice('B')
      const list = JSON.parse((await call(port, '/api/devices', { headers: { Cookie: a } })).body)
      expect(list.devices.map((d: { name: string }) => d.name)).toEqual(['A', 'B'])
      expect(JSON.stringify(list)).not.toContain('tokenHash')
      const code = JSON.parse((await call(port, '/api/devices/code', json({}, { Cookie: a }))).body)
      expect(code.code).toMatch(/^[A-Z2-9]{4}-[A-Z2-9]{4}$/)
      const b = list.devices.find((d: { name: string }) => d.name === 'B')
      expect(JSON.parse((await call(port, '/api/devices/revoke', json({ id: b.id }, { Cookie: a }))).body).removed).toBe(1)
      expect((await call(port, '/api/logout', json({}, { Cookie: a }))).status).toBe(200)
      expect((await call(port, '/api/session', { headers: { Cookie: a } })).status).toBe(401)
    })

    it('lets a view-only device look, and nothing else', async () => {
      const full = await pairDevice('Desk')
      const view = await pairDevice('Wall tablet', 'view')
      // the page and the session say so
      const page = await call(port, '/', { headers: { Cookie: view } })
      expect(page.body).toContain('&quot;role&quot;:&quot;view&quot;')
      expect(JSON.parse((await call(port, '/api/session', { headers: { Cookie: view } })).body).device.role).toBe('view')
      // reads work, without secrets: known ones cut everywhere, password fields emptied
      const r = JSON.parse((await call(port, '/api/invoke', json({ channel: 'hub:servers:list', args: ['valheim'] }, { Cookie: view }))).body)
      expect(r.ok).toBe(true)
      expect(r.result.servers[0]).toEqual({ id: 'a', name: 'Friday', adminPassword: HIDDEN, hasPassword: true, note: `pw is ${HIDDEN}` })
      // a full device gets the fields (as the app's window does), never a known secret
      const f = JSON.parse((await call(port, '/api/invoke', json({ channel: 'hub:servers:list', args: ['valheim'] }, { Cookie: full }))).body)
      expect(f.result.servers[0]).toMatchObject({ adminPassword: 'other-pass', note: `pw is ${HIDDEN}` })
      // anything that acts is refused before it reaches the app, kindly
      calls = []
      for (const channel of ['hub:servers:start', 'hub:servers:stop', 'game:valheim:mods:install', 'hub:settings:set']) {
        const x = await call(port, '/api/invoke', json({ channel, args: ['valheim', 'a'] }, { Cookie: view }))
        expect(x.status, channel).toBe(403)
        expect(JSON.parse(x.body), channel).toMatchObject({ ok: false, code: 'view-only', error: expect.stringMatching(/can only look/) })
      }
      expect((await call(port, '/api/send', json({ channel: 'diagnostics:reportError', args: ['x', 'y'] }, { Cookie: view }))).status).toBe(403)
      expect(calls).toEqual([])
      expect(logs.some(l => /denied hub:servers:start for "Wall tablet" \(d_[0-9a-f]+\) \(view only\)/.test(l))).toBe(true)
      // no codes, no removing others, no roles
      expect((await call(port, '/api/devices/code', json({ role: 'view' }, { Cookie: view }))).status).toBe(403)
      const ids = Object.fromEntries(store.list().map(d => [d.name, d.id]))
      expect((await call(port, '/api/devices/revoke', json({ id: ids.Desk }, { Cookie: view }))).status).toBe(403)
      expect((await call(port, '/api/devices/role', json({ id: ids['Wall tablet'], role: 'full' }, { Cookie: view }))).status).toBe(403)
      expect(store.list().map(d => d.role)).toEqual(['full', 'view'])
      // a full device can do all three
      const code = JSON.parse((await call(port, '/api/devices/code', json({ role: 'view' }, { Cookie: full }))).body)
      expect(code.role).toBe('view')
      expect(store.pendingCodeRole()).toBe('view')
      expect((await call(port, '/api/devices/code', json({ role: 'admin' }, { Cookie: full }))).status).toBe(400)
      const set = await call(port, '/api/devices/role', json({ id: ids['Wall tablet'], role: 'full' }, { Cookie: full }))
      expect(JSON.parse(set.body).device.role).toBe('full')
      expect((await call(port, '/api/invoke', json({ channel: 'hub:servers:stop', args: ['valheim', 'a'] }, { Cookie: view }))).status).toBe(200)
      // and a view-only device may still unpair itself
      store.setRole('Wall tablet', 'view')
      expect(JSON.parse((await call(port, '/api/devices/revoke', json({ id: ids['Wall tablet'] }, { Cookie: view }))).body).removed).toBe(1)
    })

    it('keeps secrets out of every event, and password fields out of a viewer\'s', async () => {
      const full = await pairDevice('Desk')
      const view = await pairDevice('Wall tablet', 'view')
      const open = async (cookie: string) => {
        const got: string[] = []
        const s = await new Promise<import('http').IncomingMessage>((resolve, reject) => {
          const req = httpRequest({ host: '127.0.0.1', port, path: '/api/events', headers: { Cookie: cookie } }, resolve)
          req.on('error', reject)
          req.end()
        })
        s.setEncoding('utf8')
        s.on('data', c => got.push(c))
        return { s, text: () => got.join('') }
      }
      const a = await open(full)
      const b = await open(view)
      await new Promise(r => setTimeout(r, 50))
      expect(b.text()).toContain('"role":"view"')
      server.broadcast('game:valheim:server:line', ['a', 'Server password hunter22pw, hook https://discord.com/api/webhooks/123456789012345678/abcdefghijklmnopqrstuvwxyz0123'])
      server.broadcast('hub:notify:settings', [{ webhooks: [{ id: 'wh_1', masked: 'discord.com/…' }], token: 'tok-12345' }])
      await new Promise(r => setTimeout(r, 50))
      for (const t of [a.text(), b.text()]) {
        expect(t).not.toContain('hunter22pw')
        expect(t).not.toContain('abcdefghijklmnopqrstuvwxyz0123')
        expect(t).toContain('Server password')
      }
      expect(a.text()).toContain('tok-12345')
      expect(b.text()).not.toContain('tok-12345')
      a.s.destroy()
      b.s.destroy()
    })

    it('serves only the window\'s own files', async () => {
      const cookie = await pairDevice()
      for (const p of ['/../secret.txt', '/assets/../../secret.txt', '/%2e%2e/secret.txt', '/assets/%2e%2e%2f..%2fsecret.txt', '/assets\\..\\..\\secret.txt', '/nope.js']) {
        const r = await call(port, p, { headers: { Cookie: cookie } })
        expect(r.body, p).not.toContain('top secret')
        expect([400, 404], p).toContain(r.status)
      }
      expect((await call(port, '/index.html', { method: 'PUT', headers: { Cookie: cookie, Origin: origin() } })).status).toBe(405)
    })
  })

  describe('over HTTPS', () => {
    beforeEach(() => boot(true))
    it('uses a Secure __Host- cookie and HSTS', async () => {
      const { code } = store.newPairingCode()
      const r = await call(port, '/api/pair', json({ code, name: 'Phone' }, {}, true))
      expect(r.status).toBe(200)
      const set = String((r.headers['set-cookie'] as string[])[0])
      expect(set).toMatch(/^__Host-kn_device=/)
      expect(set).toContain('Secure')
      expect(r.headers['strict-transport-security']).toBeDefined()
      // an http:// Origin on the https server is someone else
      const { code: c2 } = store.newPairingCode()
      expect((await call(port, '/api/pair', json({ code: c2 }, { Origin: `http://127.0.0.1:${port}` }, true))).status).toBe(403)
      expect((await call(port, '/', { https: true })).body).toContain('SHA-256 fingerprint')
    })
  })
})
