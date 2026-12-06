// The web server of headless mode (docs/HEADLESS.md): serves the app's own built window
// (dist/) to paired browsers, and the bridge that stands in for the preload's ipcRenderer:
//   POST /api/invoke   {channel, args}  -> the IPC handler's result (ipcRenderer.invoke)
//   POST /api/send     {channel, args}  -> fire and forget (ipcRenderer.send)
//   GET  /api/events   Server-Sent Events: what the main process sends to the window
// plus pairing (/api/pair), the session, and the devices list. Every request goes through, in
// this order: Host check, Origin/Sec-Fetch check, rate limits, the device cookie, then the
// channel allowlist (channels.ts), which also keeps view-only devices to the channels that only
// look. Nothing here imports Electron: main side glue is bridge.ts.

import { createServer as createHttpServer, type IncomingMessage, type Server, type ServerResponse } from 'http'
import { createServer as createHttpsServer } from 'https'
import { readFileSync, realpathSync, statSync } from 'fs'
import { extname, join, resolve, sep } from 'path'
import { randomBytes } from 'crypto'
import type { HostOS } from '../../../shared/platform'
import { CHANNEL_SHAPE, fromWire, toWire } from '../../../shared/remote/wire'
import { formatCode, roleOf, type DeviceStore, type PublicDevice } from './devices'
import { hostProblem, originProblem, SECURITY_HEADERS } from './httpGuard'
import { FailureLimiter } from './rateLimit'
import type { DeviceRole, RemoteDecision } from './channels'
import { pairHtml, PAIR_CSS, PAIR_JS } from './pairPage'
import { errorText } from '../../../shared/errorText'

export interface CallContext {
  device: PublicDevice
  // event.sender.send(...) of a handler: to the browser tab that made the call
  reply(channel: string, args: unknown[]): void
  alive(): boolean
}

export interface RemoteDispatch {
  invoke(channel: string, args: unknown[], c: CallContext): Promise<unknown>
  send(channel: string, args: unknown[], c: CallContext): void
}

export interface RemoteServerOptions {
  store: DeviceStore
  dispatch: RemoteDispatch
  decide(channel: string, args: unknown[], role: DeviceRole): RemoteDecision
  // takes secrets out of what goes to the browsers: every event, and for view-only devices
  // every answer too (redact.ts). None: everything goes as it is
  redact?(value: unknown, viewOnly: boolean): unknown
  // the built window (dist/, with index.html)
  staticDir: string
  os: HostOS
  bind: string
  port: number
  allowedHosts: Set<string>
  tls?: { keyPem: string; certPem: string; fingerprint: string }
  log(line: string): void
  // a paired device asked for a code for another device
  onCodeMade?(code: string, expiresAt: number, by: PublicDevice, role: DeviceRole): void
}

const MAX_BODY = 8 * 1024 * 1024
const MAX_ARGS = 32
const MAX_STREAMS = 32
const HEARTBEAT_MS = 20_000

const TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png',
  '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.ico': 'image/x-icon', '.woff2': 'font/woff2',
  '.woff': 'font/woff', '.ttf': 'font/ttf', '.map': 'application/json', '.txt': 'text/plain; charset=utf-8',
}

const PAIR_CSP = "default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'self'; img-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'"

interface Stream { id: string; device: PublicDevice; token: string; res: ServerResponse; timer: ReturnType<typeof setInterval> }

class HttpError extends Error {
  // code: what the window keys on ('view-only': say "this device can only look" kindly)
  constructor(readonly status: number, message: string, readonly headers: Record<string, string> = {}, readonly code?: string) { super(message) }
}

function htmlAttr(s: string): string {
  return s.replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]!))
}

export function parseCookies(header: string | undefined): Record<string, string> {
  const out: Record<string, string> = {}
  for (const part of (header || '').split(';')) {
    const i = part.indexOf('=')
    if (i < 1) continue
    const k = part.slice(0, i).trim()
    if (!(k in out)) out[k] = part.slice(i + 1).trim()
  }
  return out
}

export class RemoteServer {
  private server: Server | null = null
  private streams = new Map<string, Stream>()
  private pairByIp = new FailureLimiter({ max: 5, windowMs: 15 * 60_000, lockMs: 15 * 60_000 })
  private pairAll = new FailureLimiter({ max: 20, windowMs: 15 * 60_000, lockMs: 15 * 60_000 })
  private badToken = new FailureLimiter({ max: 20, windowMs: 5 * 60_000, lockMs: 10 * 60_000 })
  private indexHtml: string | null = null
  private staticRoot: string
  readonly scheme: 'http' | 'https'
  readonly cookieName: string

  constructor(private o: RemoteServerOptions) {
    this.scheme = o.tls ? 'https' : 'http'
    // __Host- cookies must be Secure, which needs HTTPS
    this.cookieName = o.tls ? '__Host-kn_device' : 'kn_device'
    this.staticRoot = resolve(o.staticDir)
  }

  async start(): Promise<{ port: number }> {
    const handler = (req: IncomingMessage, res: ServerResponse) => { void this.handle(req, res) }
    const s = this.o.tls ? createHttpsServer({ key: this.o.tls.keyPem, cert: this.o.tls.certPem, minVersion: 'TLSv1.2' }, handler) : createHttpServer(handler)
    s.keepAliveTimeout = 5_000
    s.headersTimeout = 15_000
    s.requestTimeout = 60_000
    this.server = s
    await new Promise<void>((ok, fail) => {
      s.once('error', fail)
      s.listen(this.o.port, this.o.bind, () => { s.off('error', fail); ok() })
    })
    const addr = s.address()
    return { port: typeof addr === 'object' && addr ? addr.port : this.o.port }
  }

  async stop(): Promise<void> {
    for (const st of this.streams.values()) { clearInterval(st.timer); st.res.end() }
    this.streams.clear()
    const s = this.server
    this.server = null
    if (s) await new Promise<void>(ok => { s.close(() => ok()); s.closeAllConnections?.() })
  }

  get streamCount(): number { return this.streams.size }

  // what the main process sends to the window, to every paired browser that's open
  broadcast(channel: string, args: unknown[]): void {
    if (!this.streams.size) return
    this.write([...this.streams.values()], channel, args)
  }

  private sendTo(ids: string[], channel: string, args: unknown[]) {
    this.write(ids.map(id => this.streams.get(id)).filter((s): s is Stream => !!s), channel, args)
  }

  // an event to some streams, without secrets (redact), and view-only devices get the stricter
  // cut. Each version is made once, and only when a stream needs it
  private write(to: Stream[], channel: string, args: unknown[]) {
    const made = new Map<boolean, string | null>()
    const data = (viewOnly: boolean): string | null => {
      if (!made.has(viewOnly)) {
        try {
          const clean = this.o.redact ? this.o.redact(args, viewOnly) : args
          made.set(viewOnly, JSON.stringify({ channel, args: toWire(clean) }))
        } catch (e) { this.o.log(`event ${channel} not sent: ${e instanceof Error ? e.message : e}`); made.set(viewOnly, null) }
      }
      return made.get(viewOnly)!
    }
    for (const st of to) {
      const d = data(st.device.role === 'view')
      if (d !== null) st.res.write(`data: ${d}\n\n`)
    }
  }

  closeDevice(deviceId: string): void {
    for (const [id, st] of this.streams) if (st.device.id === deviceId) { clearInterval(st.timer); st.res.end(); this.streams.delete(id) }
  }

  // ── requests ──────────────────────────────────────────────────────────────

  private ipOf(req: IncomingMessage): string {
    return (req.socket.remoteAddress || 'unknown').replace(/^::ffff:/, '')
  }

  private headers(res: ServerResponse, extra: Record<string, string> = {}) {
    for (const [k, v] of Object.entries({ ...SECURITY_HEADERS, ...(this.o.tls ? { 'Strict-Transport-Security': 'max-age=31536000' } : {}), ...extra })) res.setHeader(k, v)
  }

  private json(res: ServerResponse, status: number, body: unknown, extra: Record<string, string> = {}) {
    this.headers(res, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', ...extra })
    res.statusCode = status
    res.end(JSON.stringify(body))
  }

  private async handle(req: IncomingMessage, res: ServerResponse) {
    const ip = this.ipOf(req)
    try {
      // 1. Host: only names this server answers to (DNS rebinding)
      const hp = hostProblem(req.headers.host, this.o.allowedHosts)
      if (hp) { this.o.log(`refused ${ip}: ${hp}`); throw new HttpError(421, 'Misdirected request.') }
      const host = String(req.headers.host).toLowerCase()
      const method = (req.method || 'GET').toUpperCase()
      const url = new URL(req.url || '/', `${this.scheme}://${host}`)
      const path = url.pathname

      // 2. Origin / Sec-Fetch-Site (CSRF, other sites reading the event stream). Page loads are
      // navigations: a link from another site just shows the pairing page (no cookie with it)
      const isApi = path.startsWith('/api/')
      if (isApi || method !== 'GET') {
        const op = originProblem({ method, scheme: this.scheme, host, origin: header(req, 'origin'), secFetchSite: header(req, 'sec-fetch-site') })
        if (op) { this.o.log(`refused ${ip} ${method} ${path}: ${op}`); throw new HttpError(403, 'Cross-site requests are refused.') }
      }
      if (method !== 'GET' && method !== 'HEAD' && method !== 'POST') throw new HttpError(405, 'Method not allowed.', { Allow: 'GET, HEAD, POST' })
      if (method === 'POST') {
        // a plain HTML form can't send these (it would need a CORS preflight, which never passes)
        if (!/^application\/json\b/i.test(header(req, 'content-type') || '') || header(req, 'x-kn') !== '1') throw new HttpError(415, 'JSON requests only.')
      }

      // pages that need no device
      if (method === 'GET' && path === '/favicon.ico') { this.headers(res, { 'Cache-Control': 'no-cache' }); res.statusCode = 204; res.end(); return }
      if (method !== 'POST' && (path === '/pair' || path === '/pair.js' || path === '/pair.css')) return this.pairAsset(res, path)
      if (method === 'POST' && path === '/api/pair') return await this.pair(req, res, ip)

      // 3. the device cookie (rate limited when it's wrong)
      const wait = this.badToken.blockedFor(ip)
      if (wait) throw new HttpError(429, 'Too many tries. Wait a few minutes.', { 'Retry-After': String(Math.ceil(wait / 1000)) })
      const token = parseCookies(req.headers.cookie)[this.cookieName]
      const device = token ? this.o.store.authenticate(token, ip) : null
      if (token && !device) {
        if (this.badToken.fail(ip)) this.o.log(`locked out ${ip}: too many unknown device tokens`)
        this.clearCookie(res)
      }
      if (!device) {
        if (isApi) throw new HttpError(401, 'This browser isn\'t paired (or was removed). Reload to pair it again.')
        if (method === 'GET' || method === 'HEAD') return this.pairAsset(res, '/pair', token ? 401 : 200)
        throw new HttpError(401, 'Not paired.')
      }

      // 4. paired: the API, the event stream, the app's files
      if (path === '/api/session' && method === 'GET') return this.json(res, 200, { ok: true, device, os: this.o.os, host })
      if (path === '/api/events' && method === 'GET') return this.events(req, res, device, token!)
      if (path === '/api/invoke' && method === 'POST') return await this.invoke(req, res, device)
      if (path === '/api/send' && method === 'POST') return await this.send(req, res, device)
      if (path === '/api/devices' && method === 'GET') return this.json(res, 200, { ok: true, self: device.id, devices: this.o.store.list() })
      if (path === '/api/devices/revoke' && method === 'POST') return await this.revoke(req, res, device)
      if (path === '/api/devices/code' && method === 'POST') {
        // a view-only device can't let more devices in, not even view-only ones
        this.fullOnly(device, 'make pairing codes')
        const b = await this.body(req)
        if (b.role !== undefined && b.role !== 'full' && b.role !== 'view') throw new HttpError(400, 'A device is "full" or "view".')
        const c = this.o.store.newPairingCode(undefined, roleOf(b.role))
        this.o.log(`pairing code (${c.role === 'view' ? 'view only' : 'full access'}) made by "${device.name}" (${device.id}) from ${ip}`)
        this.o.onCodeMade?.(c.code, c.expiresAt, device, c.role)
        return this.json(res, 200, { ok: true, code: formatCode(c.code), expiresAt: c.expiresAt, role: c.role })
      }
      if (path === '/api/devices/role' && method === 'POST') return await this.setRole(req, res, device)
      if (path === '/api/logout' && method === 'POST') {
        this.o.store.revoke(device.id)
        this.closeDevice(device.id)
        this.o.log(`device "${device.name}" (${device.id}) unpaired itself`)
        this.clearCookie(res)
        return this.json(res, 200, { ok: true })
      }
      if (isApi) throw new HttpError(404, 'No such API.')
      if (method === 'POST') throw new HttpError(404, 'Not found.')
      return this.staticFile(res, path, device, host, method === 'HEAD')
    } catch (e) {
      if (res.headersSent) { res.end(); return }
      const status = e instanceof HttpError ? e.status : 500
      if (!(e instanceof HttpError)) this.o.log(`error ${req.method} ${req.url}: ${e instanceof Error ? e.message : e}`)
      this.json(res, status, { ok: false, error: e instanceof HttpError ? e.message : 'Something went wrong on the host.', ...(e instanceof HttpError && e.code ? { code: e.code } : {}) }, e instanceof HttpError ? e.headers : {})
    }
  }

  private clearCookie(res: ServerResponse) {
    res.setHeader('Set-Cookie', `${this.cookieName}=; Path=/; Max-Age=0; HttpOnly; SameSite=Strict${this.o.tls ? '; Secure' : ''}`)
  }

  private pairAsset(res: ServerResponse, path: string, status = 200) {
    const [type, body] = path === '/pair.js' ? ['text/javascript; charset=utf-8', PAIR_JS] : path === '/pair.css' ? ['text/css; charset=utf-8', PAIR_CSS] : ['text/html; charset=utf-8', pairHtml({ https: !!this.o.tls })]
    this.headers(res, { 'Content-Type': type, 'Cache-Control': 'no-store', 'Content-Security-Policy': PAIR_CSP })
    res.statusCode = status
    res.end(body)
  }

  private async body(req: IncomingMessage, max = MAX_BODY): Promise<Record<string, unknown>> {
    const declared = Number(req.headers['content-length'] || 0)
    if (declared > max) throw new HttpError(413, 'Too big.')
    const chunks: Buffer[] = []
    let size = 0
    for await (const c of req) {
      size += (c as Buffer).length
      if (size > max) throw new HttpError(413, 'Too big.')
      chunks.push(c as Buffer)
    }
    let parsed: unknown
    try { parsed = JSON.parse(Buffer.concat(chunks).toString('utf-8')) } catch { throw new HttpError(400, 'Bad JSON.') }
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new HttpError(400, 'Bad request.')
    return parsed as Record<string, unknown>
  }

  private async pair(req: IncomingMessage, res: ServerResponse, ip: string) {
    const wait = Math.max(this.pairByIp.blockedFor(ip), this.pairAll.blockedFor('*'))
    if (wait) throw new HttpError(429, `Too many wrong codes. Try again in ${Math.ceil(wait / 60_000)} minute(s).`, { 'Retry-After': String(Math.ceil(wait / 1000)) })
    // before pairing anyone may send this: a code and a name, nothing big (review H2)
    const b = await this.body(req, 4096)
    const r = this.o.store.pair(b.code, b.name, ip)
    if (!r.ok) {
      const lockedIp = this.pairByIp.fail(ip)
      const lockedAll = this.pairAll.fail('*')
      this.o.log(`pairing refused for ${ip}: ${r.reason}${lockedIp ? ' (address locked out for 15 minutes)' : ''}${lockedAll ? ' (pairing locked for everyone for 15 minutes)' : ''}`)
      const msg = r.reason === 'burned' ? 'Too many wrong tries: that code is used up. Make a new one on the host (kestrels-nest --pair).'
        : r.reason === 'expired' ? 'That code has expired. Make a new one on the host (kestrels-nest --pair).'
        : r.reason === 'none' ? 'There\'s no pairing code right now. Make one on the host (kestrels-nest --pair).'
        : r.reason === 'full' ? 'Too many devices are paired. Remove one first (kestrels-nest --list-devices, --revoke).'
        : 'That code isn\'t right.'
      throw new HttpError(lockedIp || lockedAll ? 429 : 403, msg)
    }
    this.pairByIp.reset(ip)
    this.o.log(`paired "${r.device.name}" (${r.device.id}) from ${ip}, ${r.device.role === 'view' ? 'view only' : 'full access'}`)
    res.setHeader('Set-Cookie', `${this.cookieName}=${r.token}; Path=/; Max-Age=${400 * 24 * 3600}; HttpOnly; SameSite=Strict${this.o.tls ? '; Secure' : ''}`)
    return this.json(res, 200, { ok: true, device: r.device })
  }

  private events(req: IncomingMessage, res: ServerResponse, device: PublicDevice, token: string) {
    if (this.streams.size >= MAX_STREAMS) throw new HttpError(503, 'Too many open windows.')
    const id = randomBytes(12).toString('base64url')
    this.headers(res, { 'Content-Type': 'text/event-stream; charset=utf-8', 'Cache-Control': 'no-store', 'X-Accel-Buffering': 'no', Connection: 'keep-alive' })
    res.statusCode = 200
    // role: a page loaded before the device's role changed reloads (core/ui/remote/install.ts)
    res.write(`retry: 3000\n\nevent: hello\ndata: ${JSON.stringify({ clientId: id, device: device.name, role: device.role })}\n\n`)
    // a revoked device's open window stops getting events within one heartbeat
    const timer = setInterval(() => {
      if (!this.o.store.authenticate(token)) { this.closeDevice(device.id); return }
      res.write(': ping\n\n')
    }, HEARTBEAT_MS)
    timer.unref?.()
    this.streams.set(id, { id, device, token, res, timer })
    const done = () => { clearInterval(timer); this.streams.delete(id) }
    req.on('close', done)
    res.on('error', done)
  }

  private callContext(req: IncomingMessage, device: PublicDevice): CallContext {
    const wanted = header(req, 'x-kn-client')
    const mine = () => [...this.streams.values()].filter(s => s.device.id === device.id)
    const targets = () => { const own = mine(); const exact = own.filter(s => s.id === wanted); return (exact.length ? exact : own).map(s => s.id) }
    return {
      device,
      reply: (channel, args) => this.sendTo(targets(), channel, args),
      alive: () => mine().length > 0,
    }
  }

  private async call(req: IncomingMessage, device: PublicDevice): Promise<{ channel: string; args: unknown[] }> {
    const b = await this.body(req)
    const channel = typeof b.channel === 'string' ? b.channel : ''
    if (!CHANNEL_SHAPE.test(channel)) throw new HttpError(400, 'Bad channel.')
    if (!Array.isArray(b.args) || b.args.length > MAX_ARGS) throw new HttpError(400, 'Bad arguments.')
    const args = fromWire(b.args) as unknown[]
    const d = this.o.decide(channel, args, device.role)
    if (!d.ok) {
      this.o.log(`denied ${channel} for "${device.name}" (${device.id})${d.viewOnly ? ' (view only)' : ''}: ${d.why}`)
      throw new HttpError(d.status, d.why, {}, d.viewOnly ? 'view-only' : undefined)
    }
    return { channel, args }
  }

  private async invoke(req: IncomingMessage, res: ServerResponse, device: PublicDevice) {
    const { channel, args } = await this.call(req, device)
    try {
      const result = await this.o.dispatch.invoke(channel, args, this.callContext(req, device))
      const clean = this.o.redact ? this.o.redact(result, device.role === 'view') : result
      return this.json(res, 200, { ok: true, result: toWire(clean) })
    } catch (e) {
      // the same as ipcRenderer.invoke rejecting: the handler threw
      return this.json(res, 200, { ok: false, error: errorText(e) })
    }
  }

  private async send(req: IncomingMessage, res: ServerResponse, device: PublicDevice) {
    const { channel, args } = await this.call(req, device)
    this.o.dispatch.send(channel, args, this.callContext(req, device))
    return this.json(res, 200, { ok: true })
  }

  private fullOnly(device: PublicDevice, what: string) {
    if (device.role === 'full') return
    this.o.log(`refused "${device.name}" (${device.id}): view only, can't ${what}`)
    throw new HttpError(403, `This device can only look, so it can't ${what}.`)
  }

  private async revoke(req: IncomingMessage, res: ServerResponse, device: PublicDevice) {
    const b = await this.body(req)
    const id = typeof b.id === 'string' ? b.id : ''
    if (!/^d_[0-9a-f]{12}$/.test(id)) throw new HttpError(400, 'Pick a device.')
    // a view-only device may only remove itself
    if (id !== device.id) this.fullOnly(device, 'remove other devices')
    const gone = this.o.store.revoke(id)
    for (const d of gone) { this.closeDevice(d.id); this.o.log(`device "${d.name}" (${d.id}) removed by "${device.name}" (${device.id})`) }
    if (id === device.id) this.clearCookie(res)
    return this.json(res, 200, { ok: true, removed: gone.length })
  }

  // full access or view only, for a device (full devices only, itself included)
  private async setRole(req: IncomingMessage, res: ServerResponse, device: PublicDevice) {
    this.fullOnly(device, 'change what devices may do')
    const b = await this.body(req)
    const id = typeof b.id === 'string' ? b.id : ''
    if (!/^d_[0-9a-f]{12}$/.test(id)) throw new HttpError(400, 'Pick a device.')
    if (b.role !== 'full' && b.role !== 'view') throw new HttpError(400, 'A device is "full" or "view".')
    const d = this.o.store.setRole(id, b.role)
    if (!d) throw new HttpError(404, 'That device isn\'t paired.')
    // its open windows reconnect and pick up the new role (the page reloads)
    this.closeDevice(d.id)
    this.o.log(`device "${d.name}" (${d.id}) is now ${d.role === 'view' ? 'view only' : 'full access'}, set by "${device.name}" (${device.id})`)
    return this.json(res, 200, { ok: true, device: d })
  }

  // ── the app's own files ───────────────────────────────────────────────────

  private staticFile(res: ServerResponse, path: string, device: PublicDevice, host: string, head: boolean) {
    let rel: string
    try { rel = decodeURIComponent(path) } catch { throw new HttpError(400, 'Bad path.') }
    if (rel === '/' || rel === '/index.html') return this.index(res, device, host, head)
    if (rel.includes('\0') || rel.includes('\\') || rel.split('/').some(p => p === '..' || p === '.')) throw new HttpError(400, 'Bad path.')
    const full = resolve(this.staticRoot, `.${rel}`)
    if (!full.startsWith(this.staticRoot + sep)) throw new HttpError(404, 'Not found.')
    let real: string
    try { real = realpathSync(full) } catch { throw new HttpError(404, 'Not found.') }
    if (!real.startsWith(realpathSync(this.staticRoot) + sep) || !statSync(real).isFile()) throw new HttpError(404, 'Not found.')
    const type = TYPES[extname(real).toLowerCase()]
    if (!type) throw new HttpError(404, 'Not found.')
    // Vite's hashed file names never change; everything else is checked each time
    this.headers(res, { 'Content-Type': type, 'Cache-Control': rel.startsWith('/assets/') ? 'private, max-age=31536000, immutable' : 'no-cache' })
    res.statusCode = 200
    res.end(head ? undefined : readFileSync(real))
  }

  // the window's page, with what the shim needs to know (core/ui/remote/install.ts)
  private index(res: ServerResponse, device: PublicDevice, host: string, head: boolean) {
    if (this.indexHtml === null) this.indexHtml = readFileSync(join(this.staticRoot, 'index.html'), 'utf-8')
    const info = htmlAttr(JSON.stringify({ os: this.o.os, device: device.name, host, role: device.role }))
    const html = this.indexHtml.replace(/<head>/i, `<head>\n    <meta name="kn-remote" content="${info}">`)
    this.headers(res, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store', 'Content-Security-Policy': "frame-ancestors 'none'; base-uri 'none'; object-src 'none'" })
    res.statusCode = 200
    res.end(head ? undefined : html)
  }
}

function header(req: IncomingMessage, name: string): string | undefined {
  const v = req.headers[name]
  return Array.isArray(v) ? v[0] : v
}
