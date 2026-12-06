// Hosting co-op: the link to the game (bridge.ts), the listener guests connect to, and what each
// guest may do. Pure Node apart from what's passed in, so the tests run a host and guests
// against a fake game. Rebuilt from WorldBox Studio's coopHost.ts (1.2.3) with the security
// review's changes (docs/WORLDBOX.md, "Co-op: security review"): it listens only where the
// person chose (never every adapter unless they picked that), caps connections that haven't
// proved they have the code, limits how often an address may try, takes only small plain
// messages from guests, and drops a guest that floods it or stops reading.

import crypto from 'crypto'
import net from 'net'
import os from 'os'
import { EventEmitter } from 'events'
import zlib from 'zlib'
import {
  acceptSecure, applyDecoded, decodeMapUpdate, encodeFullLayer, KIND_JSON, KIND_MAP, KIND_ZJSON, parsePayload,
  DEFAULT_HOST_PORT, type MapLayer, type MapUpdate, type SecureChannel,
} from './wire'
import { GameBridge } from './bridge'
import { BRAND } from '../../../../shared/brand'
import {
  activityWords, cleanCatalog, cleanChat, cleanName, cleanSeq, GUEST_COLORS, HOST_COLOR, LIMITS, uniqueName, mayUse, RateLimit, RATES,
  type Catalog, type GuestLevel, type PowerInfo,
} from '../../shared/coop/rules'
import { listenPlan, type Ifaces, type Reach } from '../../shared/coop/reach'
import type { CoopInvite, InviteAddr } from '../../shared/coop/invite'

export type InternetMode = 'off' | 'upnp' | 'address'

export interface GuestRow { id: string; name: string; color: string; level: GuestLevel; addr: string; joinedAt: number }
export interface HostStatus {
  game: 'none' | 'linked'
  gameVersion: string | null
  hosting: boolean
  port: number
  reach: Reach
  // the Kestrel's Nest share code friends paste (null until it's made)
  code: string | null
  addrs: InviteAddr[]
  // asked for the home network, but this PC isn't on one (only 127.0.0.1 is in the code)
  noNetwork: boolean
  internet: { mode: InternetMode; state: 'off' | 'working' | 'open' | 'failed'; detail?: string }
  defaultLevel: GuestLevel
  guests: GuestRow[]
  world: { name: string; w: number; h: number } | null
  error: string | null
}

// activity: what someone did in the world (a power, or pause: true paused / false resumed it)
export interface ChatLine { at: number; from: string; color: string; text: string; system?: boolean; activity?: boolean; pause?: boolean }

interface Guest extends GuestRow {
  ch: SecureChannel
  acts: RateLimit
  cursors: RateLimit
  chats: RateLimit
  msgs: RateLimit
  resyncs: RateLimit
  needsFull: boolean
  cursor: { x: number; y: number } | null
}

/** How far a guest may fall behind before world updates wait for it (bytes queued on its connection). */
const BACKLOG_STATE = 512 * 1024
const BACKLOG_MAP = 4 * 1024 * 1024

/** Opens a port on the home router while hosting (core/main/net/upnp.ts in the app). */
export interface PortOpener {
  open(port: number): Promise<{ externalIp: string | null }>
  close(port: number): Promise<void>
}

export interface StartOptions {
  port?: number
  reach?: Reach
  defaultLevel?: GuestLevel
  internet?: InternetMode
  // internet 'address': where friends reach this PC from outside (a playit.gg tunnel, a forwarded port)
  publicAddress?: { host: string; port: number }
}

export interface HostOptions {
  port?: number
  defaultLevel?: GuestLevel
  hostName?: () => string
  portOpener?: PortOpener
  // turns the invite into the code people paste (the app: a Kestrel's Nest share code)
  makeCode?: (inv: CoopInvite) => Promise<string>
  // the network adapters (os.networkInterfaces); tests pass their own
  interfaces?: () => Ifaces
  // per-address connection limit [per second, burst]; tests raise it
  connectRate?: readonly [number, number]
}

export class CoopHost extends EventEmitter {
  readonly bridge = new GameBridge()
  private servers: net.Server[] = []
  private secret: Buffer | null = null
  private guests = new Map<string, Guest>()
  private pending = 0
  private tries = new Map<string, RateLimit>()
  private layers: (MapLayer | null)[] = [null, null]
  private hello: { catalog?: Catalog; world?: HostStatus['world'] } = {}
  private powers = new Map<string, PowerInfo>()
  private lastState: unknown = null
  private lastStateZ: Buffer | null = null
  private cursorTimer: NodeJS.Timeout | null = null
  private colorNext = 0
  private watching = false
  private status: HostStatus
  private opts: HostOptions
  private codeSeq = 0

  constructor(opts: HostOptions = {}) {
    super()
    this.opts = opts
    this.status = {
      game: 'none', gameVersion: null, hosting: false, port: opts.port ?? DEFAULT_HOST_PORT, reach: 'lan', code: null, addrs: [], noNetwork: false,
      internet: { mode: 'off', state: 'off' }, defaultLevel: opts.defaultLevel ?? 'build', guests: [], world: null, error: null,
    }
    this.bridge.on('up', () => {
      this.status.game = 'linked'; this.status.gameVersion = this.bridge.version
      // app: the mod names us in its panel (CoopHost 1.2.4+; older ones ignore it)
      this.bridge.send({ t: 'hello', app: BRAND.name }); this.syncGame(); this.changed()
      if (this.status.hosting) this.system("The host's game is back.")
    })
    this.bridge.on('down', () => {
      this.status.game = 'none'; this.status.gameVersion = null; this.changed()
      // guests stay in; the world stops changing until the game is back
      if (this.status.hosting) this.system("The host's game closed. The world stops changing until it's back.")
    })
    this.bridge.on('json', m => this.fromGame(m))
    this.bridge.on('map', d => this.mapFromGame(d))
  }

  getStatus(): HostStatus { return { ...this.status, guests: [...this.guests.values()].map(rowOf), addrs: [...this.status.addrs], internet: { ...this.status.internet } } }
  getLayers() { return this.layers }
  getState() { return this.lastState }
  getCatalog() { return this.hello.catalog ?? null }
  /** The addresses the listener is bound to (for the tests and diagnostics). */
  boundAddresses(): string[] { return this.servers.map(s => (s.address() as net.AddressInfo | null)?.address ?? '').filter(Boolean) }

  private changed() { this.emit('status', this.getStatus()) }

  /** Start hosting: a new invite secret, the listener where the person chose, and the way in from the internet if asked. */
  async start(o: StartOptions = {}): Promise<HostStatus> {
    if (this.status.hosting) return this.getStatus()
    if (o.port !== undefined) this.status.port = o.port
    if (o.defaultLevel) this.status.defaultLevel = o.defaultLevel
    this.status.reach = o.reach ?? 'lan'
    this.status.error = null
    const internet: InternetMode = o.internet ?? 'off'
    if (internet === 'upnp' && this.status.reach === 'pc') {
      this.status.error = 'Asking the router to open a port needs "Home network": with "Only this PC", nothing from outside can come in.'
      this.changed()
      return this.getStatus()
    }
    if (internet === 'address' && !o.publicAddress) {
      this.status.error = 'Type the address friends use from the internet, or turn that off.'
      this.changed()
      return this.getStatus()
    }
    const plan = listenPlan(this.status.reach, (this.opts.interfaces ?? (() => os.networkInterfaces() as Ifaces))())
    try {
      this.servers = await this.listenAll(plan.bind, this.status.port)
    } catch (e) {
      const code = (e as NodeJS.ErrnoException).code
      this.status.error = code === 'EADDRINUSE'
        ? `Port ${this.status.port} is already in use by another program. Pick another port under "More choices".`
        : `Couldn't start hosting: ${(e as Error).message}`
      this.changed()
      return this.getStatus()
    }
    this.status.port = (this.servers[0].address() as net.AddressInfo).port
    this.secret = crypto.randomBytes(32)
    this.status.hosting = true
    this.status.noNetwork = plan.noNetwork
    this.status.addrs = plan.addrs.map(a => ({ host: a.host, port: this.status.port, kind: a.kind }))
    if (internet === 'address' && o.publicAddress) this.status.addrs.unshift({ ...o.publicAddress, kind: 'internet' })
    this.status.internet = { mode: internet, state: internet === 'upnp' ? 'working' : internet === 'address' ? 'open' : 'off' }
    this.bridge.send({ t: 'hosting', on: true })
    this.syncGame()
    this.cursorTimer = setInterval(() => this.broadcastCursors(), 200)
    this.cursorTimer.unref?.()
    this.system('Hosting started.')
    await this.refreshCode()
    this.changed()
    if (internet === 'upnp') void this.openRouter()
    return this.getStatus()
  }

  private async listenAll(binds: string[], port: number): Promise<net.Server[]> {
    const out: net.Server[] = []
    const listen = (addr: string, p: number) => new Promise<net.Server>((resolve, reject) => {
      const srv = net.createServer(s => this.accept(s))
      srv.maxConnections = LIMITS.maxGuests + LIMITS.maxPending
      srv.once('error', reject)
      srv.listen({ port: p, host: addr, exclusive: true }, () => { srv.off('error', reject); srv.on('error', () => { /* keep serving the guests already in */ }); resolve(srv) })
    })
    let p = port
    let firstError: unknown = null
    for (const addr of binds) {
      try {
        const srv = await listen(addr, p)
        out.push(srv)
        // port 0: the first address picks one, the others use the same
        p = (srv.address() as net.AddressInfo).port
      } catch (e) {
        // an address that went away since the adapters were read is skipped; a port in use isn't
        if ((e as NodeJS.ErrnoException).code === 'EADDRINUSE') { for (const s of out) s.close(); throw e }
        firstError ??= e
      }
    }
    if (!out.length) throw firstError ?? new Error('nothing to listen on')
    return out
  }

  async stop(): Promise<void> {
    if (!this.status.hosting) return
    for (const g of this.guests.values()) { g.ch.sendJson({ t: 'bye', reason: 'The host stopped hosting.' }); g.ch.close() }
    this.guests.clear()
    for (const s of this.servers) s.close()
    this.servers = []
    if (this.cursorTimer) clearInterval(this.cursorTimer)
    this.cursorTimer = null
    const port = this.status.port
    const routerOpen = this.status.internet.mode === 'upnp' && this.status.internet.state !== 'off'
    this.status.hosting = false
    this.status.code = null
    this.status.addrs = []
    this.status.noNetwork = false
    this.status.internet = { mode: 'off', state: 'off' }
    this.secret = null
    this.codeSeq++
    this.tries.clear()
    this.bridge.send({ t: 'hosting', on: false })
    this.syncGame()
    this.changed()
    // the router's port is closed again (it also ends by itself: the mapping has a lease)
    if (routerOpen && this.opts.portOpener) {
      await Promise.race([this.opts.portOpener.close(port).catch(() => undefined), new Promise(r => setTimeout(r, 4000).unref?.())])
    }
  }

  /** A new code: guests already in stay, the old code stops working. */
  async newCode(): Promise<void> {
    if (!this.status.hosting) return
    this.secret = crypto.randomBytes(32)
    await this.refreshCode()
    this.system('New invite code: the old one no longer works.')
    this.changed()
  }

  setDefaultLevel(level: GuestLevel) { this.status.defaultLevel = level; this.changed() }

  setLevel(id: string, level: GuestLevel) {
    const g = this.guests.get(id)
    if (!g) return
    g.level = level
    g.ch.sendJson({ t: 'level', level })
    this.syncGame()
    this.changed()
  }

  kick(id: string) {
    const g = this.guests.get(id)
    if (!g) return
    // dropped first: closing the connection would otherwise say "left" (seen in the game check)
    this.dropGuest(g, `${g.name} was removed by the host.`)
    g.ch.sendJson({ t: 'bye', reason: 'The host removed you from the world.' })
    g.ch.close()
  }

  /** The host's own chat line. */
  chat(text: unknown) {
    const t = cleanChat(text)
    if (!t) return
    this.chatLine({ at: Date.now(), from: this.name(), color: HOST_COLOR, text: t })
  }

  private name() { return cleanName(this.opts.hostName?.(), 'Host') }

  /** The invite as it stands now (secret, name, world, addresses). */
  invite(): CoopInvite | null {
    if (!this.secret) return null
    return { key: new Uint8Array(this.secret), host: this.name(), ...(this.status.world?.name ? { world: this.status.world.name } : {}), addrs: this.status.addrs }
  }

  private async refreshCode() {
    const inv = this.invite()
    if (!inv) return
    const seq = ++this.codeSeq
    let code: string
    try {
      code = this.opts.makeCode ? await this.opts.makeCode(inv) : Buffer.from(JSON.stringify({ ...inv, key: Buffer.from(inv.key).toString('base64url') })).toString('base64url')
    } catch (e) {
      this.status.error = `Couldn't make the invite code: ${(e as Error).message}`
      return
    }
    // a newer code (or a stop) won while this one was made
    if (seq === this.codeSeq && this.status.hosting) this.status.code = code
  }

  private async openRouter() {
    if (!this.opts.portOpener) { this.status.internet = { mode: 'upnp', state: 'failed', detail: 'Not available here.' }; this.changed(); return }
    const port = this.status.port
    let internet: HostStatus['internet']
    try {
      const r = await this.opts.portOpener.open(port)
      if (!this.status.hosting || this.status.port !== port) { await this.opts.portOpener.close(port).catch(() => undefined); return }
      if (r.externalIp) {
        internet = { mode: 'upnp', state: 'open', detail: r.externalIp }
        this.status.addrs = [{ host: r.externalIp, port, kind: 'internet' }, ...this.status.addrs.filter(a => a.kind !== 'internet')]
      } else internet = { mode: 'upnp', state: 'failed', detail: "The router opened the port but didn't say its internet address." }
    } catch (e) {
      if (!this.status.hosting) return
      internet = { mode: 'upnp', state: 'failed', detail: (e as Error).message }
    }
    // the code with the internet address is ready before the status says the way in is open
    await this.refreshCode()
    if (!this.status.hosting) return
    this.status.internet = internet
    this.changed()
  }

  // ── guests ──

  private accept(socket: net.Socket) {
    socket.setNoDelay(true)
    socket.on('error', () => { /* dropped below */ })
    const addr = (socket.remoteAddress ?? '').replace(/^::ffff:/, '')
    const secret = this.secret
    if (!secret || !this.status.hosting || this.pending >= LIMITS.maxPending || !this.tryFrom(addr)) { socket.destroy(); return }
    this.pending++
    let counted = true
    const release = () => { if (counted) { counted = false; this.pending-- } }
    acceptSecure(socket, secret).then(ch => {
      release()
      if (this.guests.size >= LIMITS.maxGuests) { ch.sendJson({ t: 'bye', reason: 'The world is full (8 guests).' }); ch.close(); return }
      // the first message must be a join, soon
      const timer = setTimeout(() => ch.destroy(), LIMITS.joinMs)
      ch.once('message', (kind: number, data: Buffer) => {
        clearTimeout(timer)
        let m: { t?: unknown; name?: unknown } | null
        try { m = parsePayload(kind, data, false) as typeof m } catch { m = null }
        if (!m || m.t !== 'join' || !this.status.hosting || this.guests.size >= LIMITS.maxGuests) { ch.destroy(); return }
        this.addGuest(ch, uniqueName(cleanName(m.name), [this.name(), ...[...this.guests.values()].map(g => g.name)]), addr)
      })
      ch.on('close', () => clearTimeout(timer))
    }, () => { release(); socket.destroy() })
  }

  /** Per address: a few tries, then one every few seconds (counted before the code is checked). */
  private tryFrom(addr: string): boolean {
    const now = Date.now()
    if (this.tries.size > 1000) for (const [k, v] of this.tries) if (v.idle(now)) this.tries.delete(k)
    let r = this.tries.get(addr)
    if (!r) { const [rate, burst] = this.opts.connectRate ?? RATES.connects; r = new RateLimit(rate, burst, now); this.tries.set(addr, r) }
    return r.take(now)
  }

  private addGuest(ch: SecureChannel, name: string, addr: string) {
    const id = crypto.randomBytes(6).toString('hex')
    const color = GUEST_COLORS[this.colorNext++ % GUEST_COLORS.length]
    const rl = (r: readonly [number, number]) => new RateLimit(r[0], r[1])
    const g: Guest = {
      id, name, color, level: this.status.defaultLevel, addr, joinedAt: Date.now(), ch,
      acts: rl(RATES.acts), cursors: rl(RATES.cursors), chats: rl(RATES.chats), msgs: rl(RATES.messages), resyncs: rl(RATES.resync),
      needsFull: false, cursor: null,
    }
    this.guests.set(id, g)
    ch.sendJson({ t: 'welcome', id, name, color, level: g.level, host: this.name() })
    this.sendWorld(g)
    ch.on('message', (kind: number, data: Buffer) => {
      // a guest that sends far more than any screen would is dropped
      if (!g.msgs.take()) { ch.destroy(); return }
      let m: Record<string, unknown> | null = null
      try { m = parsePayload(kind, data, false) as Record<string, unknown> | null } catch { /* ignored */ }
      if (m && typeof m === 'object' && !Array.isArray(m)) this.fromGuest(g, m)
    })
    ch.on('close', () => this.dropGuest(g, `${g.name} left.`))
    this.syncGame()
    this.system(`${name} joined.`)
    this.changed()
  }

  private dropGuest(g: Guest, why: string) {
    if (this.guests.get(g.id) !== g) return
    this.guests.delete(g.id)
    this.syncGame()
    this.system(why)
    this.changed()
  }

  /** Send to a guest; one that stopped reading (its queue past the cap) is dropped. */
  private sendTo(g: Guest, kind: number, data: Buffer) {
    if (g.ch.backlog > LIMITS.maxBacklog) { g.ch.destroy(); return }
    g.ch.send(kind, data)
  }

  private sendJsonTo(g: Guest, msg: unknown, compress = false) {
    const raw = Buffer.from(JSON.stringify(msg), 'utf8')
    this.sendTo(g, compress ? KIND_ZJSON : KIND_JSON, compress ? zlib.deflateRawSync(raw, { level: 3 }) : raw)
  }

  /** Everything a guest needs to draw the world: powers, the whole picture, the latest state. */
  private sendWorld(g: Guest) {
    if (this.hello.catalog || this.hello.world) this.sendJsonTo(g, { t: 'hello', world: this.hello.world ?? null, catalog: this.hello.catalog ?? null }, true)
    this.layers.forEach((L, i) => { if (L) this.sendTo(g, KIND_MAP, encodeFullLayer(i, L)) })
    if (this.lastStateZ) this.sendTo(g, KIND_ZJSON, this.lastStateZ)
    g.needsFull = false
  }

  private fromGuest(g: Guest, m: Record<string, unknown>) {
    switch (m.t) {
      case 'act': {
        const power = typeof m.power === 'string' ? this.powers.get(m.power) : undefined
        const seq = cleanSeq(m.seq)
        if (!mayUse(g.level, power)) {
          this.sendJsonTo(g, { t: 'ack', seq, ok: false, error: g.level === 'watch' ? "You're watching: the host hasn't let you change the world." : "The host hasn't allowed that power for you." })
          return
        }
        if (!g.acts.take()) { this.sendJsonTo(g, { t: 'ack', seq, ok: false, error: 'slow down' }); return }
        const x = Math.trunc(Number(m.x)), y = Math.trunc(Number(m.y))
        const size = Math.max(0, Math.min(LIMITS.brush, Math.trunc(Number(m.size) || 1)))
        const w = this.hello.world
        if (!Number.isFinite(x) || !Number.isFinite(y) || x < 0 || y < 0 || (w && (x >= w.w || y >= w.h))) { this.sendJsonTo(g, { t: 'ack', seq, ok: false, error: 'That spot is outside the world.' }); return }
        const first = m.first !== false
        this.bridge.send({ t: 'act', gid: g.id, guest: g.name, seq, power: power!.id, x, y, size, first })
        if (first) this.emit('chat', { at: Date.now(), from: g.name, color: g.color, text: power!.name, activity: true } satisfies ChatLine)
        return
      }
      case 'cursor': {
        if (!g.cursors.take()) return
        const x = Number(m.x), y = Number(m.y)
        const w = this.hello.world
        const inside = Number.isFinite(x) && Number.isFinite(y) && x >= 0 && y >= 0 && (!w || (x <= w.w && y <= w.h))
        g.cursor = inside ? { x: Math.round(x * 10) / 10, y: Math.round(y * 10) / 10 } : null
        if (g.cursor) this.bridge.send({ t: 'cursor', id: g.id, name: g.name, color: g.color, ...g.cursor })
        return
      }
      case 'pause': {
        if (g.level !== 'all' || !g.acts.take()) return
        const on = m.on === true
        this.bridge.send({ t: 'pause', on, guest: g.name })
        // the game's own feed says so; the app's chat (host and guests) too
        this.chatLine({ at: Date.now(), from: g.name, color: g.color, text: activityWords({ text: '', pause: on }), activity: true, pause: on })
        return
      }
      case 'chat': {
        if (!g.chats.take()) return
        const text = cleanChat(m.text)
        if (text) this.chatLine({ at: Date.now(), from: g.name, color: g.color, text })
        return
      }
      case 'resync':
        if (g.resyncs.take()) g.needsFull = true
        return
    }
  }

  private chatLine(line: ChatLine) {
    for (const g of this.guests.values()) this.sendJsonTo(g, { t: 'chat', ...line })
    this.emit('chat', line)
    // the game shows what guests did in its own feed already. No angle brackets in the game's
    // feed, like in names: Unity reads <size=...> and <color=...> there (review R2-L5)
    if (!line.system && !line.activity) this.bridge.send({ t: 'log', text: `${line.from}: ${line.text.replace(/[<>]/g, '')}` })
  }

  private system(text: string) {
    this.chatLine({ at: Date.now(), from: '', color: '#a6adc8', text, system: true })
  }

  private broadcastCursors() {
    if (this.guests.size < 2) return
    const list = [...this.guests.values()].filter(g => g.cursor).map(g => ({ id: g.id, name: g.name, color: g.color, ...g.cursor! }))
    for (const g of this.guests.values()) this.sendJsonTo(g, { t: 'cursors', list: list.filter(c => c.id !== g.id) })
  }

  /** Tell the game who's here (its panel and cursors) and whether to stream the world. */
  private syncGame() {
    this.bridge.send({ t: 'guests', list: [...this.guests.values()].map(g => ({ id: g.id, name: g.name, level: g.level })) })
    this.bridge.send({ t: 'stream', on: this.status.hosting || this.watching })
  }

  /** The app's own window shows the live map (what guests see), hosting or not. */
  setWatching(on: boolean) { if (this.watching !== on) { this.watching = on; this.syncGame() } }

  // ── from the game ──

  private fromGame(m: Record<string, unknown>) {
    switch (m.t) {
      case 'hello': {
        const w = m.world as HostStatus['world'] | undefined
        const world = w && typeof w === 'object' && Number.isInteger(w.w) && Number.isInteger(w.h) ? { name: cleanName(w.name, '', 64), w: w.w, h: w.h } : null
        // the power list through the same cleaning a guest does, with our own harmful list (rules.ts)
        this.hello = { catalog: cleanCatalog(m.catalog) ?? undefined, world }
        this.powers.clear()
        for (const tab of Array.isArray(this.hello.catalog?.tabs) ? this.hello.catalog!.tabs : []) for (const p of Array.isArray(tab?.powers) ? tab.powers : []) if (p && typeof p.id === 'string') this.powers.set(p.id, p)
        this.status.world = world
        this.layers = [null, null]
        for (const g of this.guests.values()) this.sendJsonTo(g, { t: 'hello', world, catalog: this.hello.catalog ?? null }, true)
        if (this.status.hosting) { this.bridge.send({ t: 'hosting', on: true }); void this.refreshCode().then(() => this.changed()) }
        this.syncGame()
        this.emit('hello', this.hello)
        this.changed()
        return
      }
      case 'state': {
        this.lastState = m
        const z = zlib.deflateRawSync(Buffer.from(JSON.stringify(m)), { level: 3 })
        this.lastStateZ = z
        for (const g of this.guests.values()) if (g.ch.backlog < BACKLOG_STATE) this.sendTo(g, KIND_ZJSON, z)
        this.emit('state', m)
        return
      }
      case 'ack': {
        const g = this.guests.get(String(m.gid))
        if (g) this.sendJsonTo(g, { t: 'ack', seq: cleanSeq(m.seq), ok: m.ok === true, ...(typeof m.error === 'string' ? { error: m.error.slice(0, 200) } : {}) })
        return
      }
      // the CoopHost window and SuiteHub's power-bar button ask the app to start or stop
      case 'startHosting':
        this.emit('request', 'start')
        return
      case 'stopHosting':
        this.emit('request', 'stop')
        return
    }
  }

  private mapFromGame(d: Buffer) {
    let u: MapUpdate
    try { u = applyDecoded(this.layers, decodeMapUpdate(d)) } catch { return }
    for (const g of this.guests.values()) {
      if (g.needsFull || g.ch.backlog > BACKLOG_MAP) {
        // fallen behind: skip updates, then send the whole picture once it has caught up
        g.needsFull = true
        if (g.ch.backlog < BACKLOG_STATE) this.sendWorld(g)
        continue
      }
      this.sendTo(g, KIND_MAP, d)
    }
    this.emit('map', u)
  }
}

function rowOf(g: Guest): GuestRow {
  return { id: g.id, name: g.name, color: g.color, level: g.level, addr: g.addr, joinedAt: g.joinedAt }
}
