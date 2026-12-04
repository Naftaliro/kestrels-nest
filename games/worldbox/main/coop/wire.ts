// The co-op connection between two copies of the app (host and guest): the handshake, the
// encrypted channel, frames and the map pictures. Node only (net, crypto, zlib), no Electron,
// so the tests run a host and guests directly.
//
// Rebuilt from WorldBox Studio's coopCore.ts with the security review's changes
// (docs/WORLDBOX.md, "Co-op: security review"):
//   1. guest -> host  HELLO  "KNWBCOOP", version, 32 random bytes (nG), a fresh X25519 public key (pG)
//   2. host -> guest  HELLO  same, its own random bytes (nH) and fresh X25519 key (pH)
//   3. guest -> host  PROOF  HMAC-SHA256(kAuth, "guest" | transcript)
//      the host compares it in constant time (crypto.timingSafeEqual) and drops the connection
//      on a mismatch, before anything else happens for that connection
//   4. host -> guest  PROOF  HMAC-SHA256(kAuth, "host" | transcript), checked the same way, so
//      a guest never talks to something that doesn't hold the invite either
//   5. from then on every frame is AES-256-GCM, a key per direction, the frame counter as IV
// kAuth and both keys come from HKDF-SHA256 over the X25519 shared secret and the invite's
// 32-byte secret, salted with the transcript (both random values and both public keys). The
// X25519 keys live only for the connection: someone who recorded a session and later gets the
// code still can't work out its keys. Nothing from one connection can be replayed into another.
// Frames are u32 big-endian length + body; each side caps what it accepts (LIMITS).

import crypto from 'crypto'
import net from 'net'
import { EventEmitter } from 'events'
import zlib from 'zlib'
import { LIMITS } from '../../shared/coop/rules'

export const PROTOCOL = 2
export const DEFAULT_HOST_PORT = 27780
const MAGIC = Buffer.from('KNWBCOOP')
const NONCE = 32
const PUB = 32
const HELLO_LEN = MAGIC.length + 1 + NONCE + PUB
const PROOF_LEN = 32

export const KIND_JSON = 1
export const KIND_MAP = 2 // deflated map blocks, as the game sends them
export const KIND_ZJSON = 3 // deflated JSON (big messages: the power list, the world state)

export function jsonPayload(msg: unknown, compress = false): { kind: number; data: Buffer } {
  const raw = Buffer.from(JSON.stringify(msg), 'utf8')
  return compress ? { kind: KIND_ZJSON, data: zlib.deflateRawSync(raw, { level: 3 }) } : { kind: KIND_JSON, data: raw }
}

/** A message's JSON; `allowZipped` false refuses deflated ones (a guest never needs to send those). */
export function parsePayload(kind: number, data: Buffer, allowZipped = true): unknown {
  if (kind === KIND_JSON) return JSON.parse(data.toString('utf8'))
  if (kind === KIND_ZJSON && allowZipped) return JSON.parse(zlib.inflateRawSync(data, { maxOutputLength: LIMITS.inflate }).toString('utf8'))
  return null
}

/** Splits a byte stream into frames of [u32 length][body]; a frame over `max` throws. */
export class FrameReader {
  private buf: Buffer = Buffer.alloc(0)
  constructor(private littleEndian: boolean, private max: number) {}
  push(chunk: Buffer): Buffer[] {
    this.buf = this.buf.length ? Buffer.concat([this.buf, chunk]) : chunk
    const out: Buffer[] = []
    while (this.buf.length >= 4) {
      const len = this.littleEndian ? this.buf.readUInt32LE(0) : this.buf.readUInt32BE(0)
      if (len < 1 || len > this.max) throw new Error('bad frame length')
      if (this.buf.length < 4 + len) break
      out.push(this.buf.subarray(4, 4 + len))
      this.buf = this.buf.subarray(4 + len)
    }
    return out
  }
}

// ── keys ────────────────────────────────────────────────────────────────────

export interface Keys { auth: Buffer; g2h: Buffer; h2g: Buffer }
/** What both sides said in the clear: both random values and both public keys. */
export interface Transcript { nG: Buffer; nH: Buffer; pG: Buffer; pH: Buffer }

/** A fresh X25519 key pair for one connection; `pub` is the raw 32 bytes sent in the hello. */
export interface Ephemeral { priv: crypto.KeyObject; pub: Buffer }
export function ephemeral(): Ephemeral {
  const { privateKey, publicKey } = crypto.generateKeyPairSync('x25519')
  return { priv: privateKey, pub: Buffer.from(publicKey.export({ format: 'jwk' }).x!, 'base64url') }
}

/** The X25519 shared secret with the other side's raw public key; refuses keys that give all zeros. */
export function sharedSecret(mine: Ephemeral, theirPub: Buffer): Buffer {
  let out: Buffer
  try {
    const pub = crypto.createPublicKey({ key: { kty: 'OKP', crv: 'X25519', x: theirPub.toString('base64url') }, format: 'jwk' })
    out = crypto.diffieHellman({ privateKey: mine.priv, publicKey: pub })
  } catch {
    throw new HandshakeError("That isn't a WorldBox co-op host.", 'not-coop')
  }
  if (out.every(b => b === 0)) throw new HandshakeError("That isn't a WorldBox co-op host.", 'not-coop')
  return out
}

const transcriptBytes = (t: Transcript) => Buffer.concat([t.nG, t.nH, t.pG, t.pH])

/** Session keys: HKDF over the X25519 shared secret and the invite's secret, salted with the transcript. */
export function deriveKeys(dh: Buffer, secret: Buffer, t: Transcript): Keys {
  const ikm = Buffer.concat([dh, secret])
  const salt = crypto.createHash('sha256').update(transcriptBytes(t)).digest()
  const k = (info: string) => Buffer.from(crypto.hkdfSync('sha256', ikm, salt, Buffer.from(info), 32))
  return { auth: k('kn-wbx-coop/2 auth'), g2h: k('kn-wbx-coop/2 guest->host'), h2g: k('kn-wbx-coop/2 host->guest') }
}

export function proofOf(keys: Keys, who: 'guest' | 'host', t: Transcript): Buffer {
  return crypto.createHmac('sha256', keys.auth).update(who).update(transcriptBytes(t)).digest()
}

/** Constant-time: how long it takes doesn't depend on where the two differ. */
export function sameProof(a: Buffer, b: Buffer): boolean {
  return a.length === b.length && crypto.timingSafeEqual(a, b)
}

// ── the encrypted channel ───────────────────────────────────────────────────

/**
 * One end of an encrypted co-op connection, after the handshake. Emits 'message' (kind, data)
 * and 'close'. Anything that fails to decrypt, or a frame over `maxFrame`, closes it.
 */
export class SecureChannel extends EventEmitter {
  private sendCounter = 0n
  private recvCounter = 0n
  private reader: FrameReader
  private closed = false

  constructor(readonly socket: net.Socket, private sendKey: Buffer, private recvKey: Buffer, maxFrame: number, leftover?: Buffer) {
    super()
    this.reader = new FrameReader(false, maxFrame + 17)
    socket.on('data', d => this.onData(d))
    socket.on('close', () => this.finish())
    socket.on('error', () => this.finish())
    if (leftover?.length) setImmediate(() => this.onData(leftover))
  }

  get open() { return !this.closed }
  /** Bytes waiting to go out: a slow connection makes this grow. */
  get backlog() { return this.socket.writableLength }
  get remote() { return (this.socket.remoteAddress ?? '').replace(/^::ffff:/, '') }

  send(kind: number, data: Buffer) {
    if (this.closed) return
    const iv = Buffer.alloc(12)
    iv.writeBigUInt64BE(this.sendCounter++, 4)
    const c = crypto.createCipheriv('aes-256-gcm', this.sendKey, iv)
    const body = Buffer.concat([c.update(Buffer.concat([Buffer.from([kind]), data])), c.final(), c.getAuthTag()])
    const head = Buffer.alloc(4)
    head.writeUInt32BE(body.length)
    this.socket.write(Buffer.concat([head, body]))
  }

  sendJson(msg: unknown, compress = false) {
    const p = jsonPayload(msg, compress)
    this.send(p.kind, p.data)
  }

  close() {
    if (this.closed) return
    this.socket.end()
    setTimeout(() => this.socket.destroy(), 500).unref?.()
    this.finish()
  }

  /** Close at once, without waiting for queued data (a guest that flooded or fell too far behind). */
  destroy() {
    this.socket.destroy()
    this.finish()
  }

  private finish() {
    if (this.closed) return
    this.closed = true
    this.emit('close')
  }

  private onData(d: Buffer) {
    if (this.closed) return
    let frames: Buffer[]
    try { frames = this.reader.push(d) } catch { this.destroy(); return }
    for (const f of frames) {
      if (this.closed) return
      if (f.length < 17) { this.destroy(); return }
      const iv = Buffer.alloc(12)
      iv.writeBigUInt64BE(this.recvCounter++, 4)
      let plain: Buffer
      try {
        const dc = crypto.createDecipheriv('aes-256-gcm', this.recvKey, iv)
        dc.setAuthTag(f.subarray(f.length - 16))
        plain = Buffer.concat([dc.update(f.subarray(0, f.length - 16)), dc.final()])
      } catch {
        // a wrong key or a changed frame
        this.destroy()
        return
      }
      this.emit('message', plain[0], plain.subarray(1))
    }
  }
}

// ── the handshake ───────────────────────────────────────────────────────────

function frame(body: Buffer): Buffer {
  const head = Buffer.alloc(4)
  head.writeUInt32BE(body.length)
  return Buffer.concat([head, body])
}

const helloFrame = (nonce: Buffer, pub: Buffer) => frame(Buffer.concat([MAGIC, Buffer.from([PROTOCOL]), nonce, pub]))

export class HandshakeError extends Error {
  constructor(message: string, readonly code: 'timeout' | 'closed' | 'not-coop' | 'version' | 'wrong-code') { super(message) }
}

/**
 * Reads one clear-text frame of exactly `len` bytes off a fresh socket, within `ms`. What came
 * after it is handed back. Anything longer, or not in time, fails (and holds at most a few
 * hundred bytes of an unproven connection in memory).
 */
function readFrame(socket: net.Socket, len: number, ms: number, pending: Buffer): Promise<{ body: Buffer; rest: Buffer }> {
  return new Promise((resolve, reject) => {
    let buf = pending
    const check = (): boolean => {
      if (buf.length < 4) return false
      if (buf.readUInt32BE(0) !== len) { done(new HandshakeError("That isn't a WorldBox co-op host.", 'not-coop')); return true }
      if (buf.length < 4 + len) return false
      done(null, { body: Buffer.from(buf.subarray(4, 4 + len)), rest: Buffer.from(buf.subarray(4 + len)) })
      return true
    }
    const onData = (d: Buffer) => {
      buf = Buffer.concat([buf, d])
      if (buf.length > 4 + len + 512) { done(new HandshakeError("That isn't a WorldBox co-op host.", 'not-coop')); return }
      check()
    }
    const onClose = () => done(new HandshakeError('The connection closed.', 'closed'))
    const timer = setTimeout(() => done(new HandshakeError('No answer in time.', 'timeout')), ms)
    let finished = false
    function done(err: Error | null, v?: { body: Buffer; rest: Buffer }) {
      if (finished) return
      finished = true
      clearTimeout(timer)
      socket.off('data', onData)
      socket.off('close', onClose)
      socket.off('error', onClose)
      if (err) reject(err)
      else resolve(v!)
    }
    socket.on('data', onData)
    socket.on('close', onClose)
    socket.on('error', onClose)
    check()
  })
}

function readHello(socket: net.Socket, ms: number, pending: Buffer) {
  return readFrame(socket, HELLO_LEN, ms, pending).then(({ body, rest }) => {
    if (!body.subarray(0, MAGIC.length).equals(MAGIC)) throw new HandshakeError("That isn't a WorldBox co-op host.", 'not-coop')
    const version = body[MAGIC.length]
    const nonce = Buffer.from(body.subarray(MAGIC.length + 1, MAGIC.length + 1 + NONCE))
    return { version, nonce, pub: Buffer.from(body.subarray(MAGIC.length + 1 + NONCE)), rest }
  })
}

/**
 * Host side on an accepted socket: hello, then the guest's proof, checked in constant time.
 * Throws (and the caller drops the socket) for anything else. Nothing about the invite is sent
 * before the guest has proved it has the code.
 */
export async function acceptSecure(socket: net.Socket, secret: Buffer, timeoutMs: number = LIMITS.handshakeMs): Promise<SecureChannel> {
  const deadline = Date.now() + timeoutMs
  const left = () => Math.max(1, deadline - Date.now())
  const h = await readHello(socket, left(), Buffer.alloc(0))
  if (h.version !== PROTOCOL) throw new HandshakeError(`The guest speaks co-op version ${h.version}, this app ${PROTOCOL}.`, 'version')
  const mine = crypto.randomBytes(NONCE)
  const eph = ephemeral()
  const dh = sharedSecret(eph, h.pub)
  socket.write(helloFrame(mine, eph.pub))
  const t: Transcript = { nG: h.nonce, nH: mine, pG: h.pub, pH: eph.pub }
  const keys = deriveKeys(dh, secret, t)
  const p = await readFrame(socket, PROOF_LEN, left(), h.rest)
  if (!sameProof(p.body, proofOf(keys, 'guest', t))) throw new HandshakeError('Wrong invite code.', 'wrong-code')
  socket.write(frame(proofOf(keys, 'host', t)))
  return new SecureChannel(socket, keys.h2g, keys.g2h, LIMITS.guestFrame, p.rest)
}

/** Guest side: connect, prove we have the code, check the host has it too. */
export async function connectSecure(host: string, port: number, secret: Buffer, timeoutMs = 6000, eph: Ephemeral = ephemeral()): Promise<SecureChannel> {
  const socket = await new Promise<net.Socket>((resolve, reject) => {
    const s = net.connect({ host, port })
    const timer = setTimeout(() => { s.destroy(); reject(new HandshakeError('No answer in time.', 'timeout')) }, timeoutMs)
    s.once('connect', () => { clearTimeout(timer); s.off('error', onErr); resolve(s) })
    const onErr = (e: Error) => { clearTimeout(timer); reject(e) }
    s.once('error', onErr)
  })
  socket.on('error', () => { /* reported through the reads */ })
  socket.setNoDelay(true)
  try {
    const mine = crypto.randomBytes(NONCE)
    socket.write(helloFrame(mine, eph.pub))
    const h = await readHello(socket, timeoutMs, Buffer.alloc(0))
    if (h.version !== PROTOCOL) throw new HandshakeError(`The host's app speaks co-op version ${h.version}, this one ${PROTOCOL}: update both.`, 'version')
    const t: Transcript = { nG: mine, nH: h.nonce, pG: eph.pub, pH: h.pub }
    const keys = deriveKeys(sharedSecret(eph, h.pub), secret, t)
    socket.write(frame(proofOf(keys, 'guest', t)))
    let p: { body: Buffer; rest: Buffer }
    try { p = await readFrame(socket, PROOF_LEN, timeoutMs, h.rest) } catch (e) {
      // the host hangs up right after a wrong proof
      if (e instanceof HandshakeError && e.code === 'closed') throw new HandshakeError("The host didn't take the code: it's old or wrong.", 'wrong-code')
      throw e
    }
    if (!sameProof(p.body, proofOf(keys, 'host', t))) throw new HandshakeError("That host doesn't have this invite.", 'wrong-code')
    return new SecureChannel(socket, keys.g2h, keys.h2g, LIMITS.hostFrame, p.rest)
  } catch (e) {
    socket.destroy()
    throw e
  }
}

/** Try every address at once; the first that finishes the handshake wins, the rest are closed. */
export async function connectAny(addrs: { host: string; port: number }[], secret: Buffer, timeoutMs = 6000): Promise<{ channel: SecureChannel; addr: string }> {
  if (!addrs.length) throw new Error('No address to try.')
  const errors: Error[] = []
  return new Promise((resolve, reject) => {
    let left = addrs.length
    let won = false
    for (const a of addrs) {
      connectSecure(a.host, a.port, secret, timeoutMs).then(channel => {
        if (won) channel.close()
        else { won = true; resolve({ channel, addr: `${a.host}:${a.port}` }) }
      }, (e: Error) => {
        errors.push(e)
        if (--left === 0 && !won) {
          // the most telling reason: a host that refused the code beats an address that didn't answer
          const pick = errors.find(x => x instanceof HandshakeError && (x.code === 'wrong-code' || x.code === 'version')) ?? errors[0]
          reject(pick)
        }
      })
    }
  })
}

// ── map pictures ────────────────────────────────────────────────────────────

/** One layer of the world's picture (0: the map, 1: kingdom borders), RGBA, row 0 at the bottom like the game. */
export interface MapLayer { w: number; h: number; rgba: Buffer }
export interface MapBlock { x: number; y: number; w: number; h: number; rgba: Buffer }
export interface MapUpdate { layer: number; w: number; h: number; blocks: MapBlock[] }

/** Unpack a deflated block update (the game's format, WorldStream.cs), with every size checked. */
export function decodeMapUpdate(deflated: Buffer): MapUpdate {
  const b = zlib.inflateRawSync(deflated, { maxOutputLength: LIMITS.inflate })
  if (b.length < 7) throw new Error('bad map update')
  let o = 0
  const layer = b[o]; o += 1
  const w = b.readUInt16LE(o); o += 2
  const h = b.readUInt16LE(o); o += 2
  const count = b.readUInt16LE(o); o += 2
  if (layer > 1 || w < 1 || h < 1 || w > LIMITS.mapSide || h > LIMITS.mapSide) throw new Error('bad map size')
  const blocks: MapBlock[] = []
  for (let i = 0; i < count; i++) {
    if (o + 6 > b.length) throw new Error('bad map block')
    const x = b.readUInt16LE(o), y = b.readUInt16LE(o + 2), bw = b[o + 4], bh = b[o + 5]
    o += 6
    if (x + bw > w || y + bh > h || o + bw * bh * 4 > b.length) throw new Error('bad map block')
    blocks.push({ x, y, w: bw, h: bh, rgba: b.subarray(o, o + bw * bh * 4) })
    o += bw * bh * 4
  }
  return { layer, w, h, blocks }
}

/** Apply a decoded update to the layer it names. */
export function applyDecoded(layers: (MapLayer | null)[], u: MapUpdate): MapUpdate {
  let L = layers[u.layer]
  if (!L || L.w !== u.w || L.h !== u.h) L = layers[u.layer] = { w: u.w, h: u.h, rgba: Buffer.alloc(u.w * u.h * 4) }
  for (const k of u.blocks) {
    for (let y = 0; y < k.h; y++) k.rgba.copy(L.rgba, ((k.y + y) * u.w + k.x) * 4, y * k.w * 4, (y + 1) * k.w * 4)
  }
  return u
}

export function applyMapUpdate(layers: (MapLayer | null)[], deflated: Buffer): number {
  return applyDecoded(layers, decodeMapUpdate(deflated)).layer
}

/** The whole layer as one update in the game's format, for a guest who just joined. */
export function encodeFullLayer(layer: number, L: MapLayer): Buffer {
  const BLOCK = 32
  const parts: Buffer[] = []
  let count = 0
  for (let by = 0; by < L.h; by += BLOCK) {
    for (let bx = 0; bx < L.w; bx += BLOCK) {
      const bw = Math.min(BLOCK, L.w - bx), bh = Math.min(BLOCK, L.h - by)
      const head = Buffer.alloc(6)
      head.writeUInt16LE(bx, 0); head.writeUInt16LE(by, 2); head[4] = bw; head[5] = bh
      parts.push(head)
      for (let y = 0; y < bh; y++) parts.push(L.rgba.subarray(((by + y) * L.w + bx) * 4, ((by + y) * L.w + bx + bw) * 4))
      count++
    }
  }
  const top = Buffer.alloc(7)
  top[0] = layer
  top.writeUInt16LE(L.w, 1); top.writeUInt16LE(L.h, 3); top.writeUInt16LE(count, 5)
  return zlib.deflateRawSync(Buffer.concat([top, ...parts]), { level: 3 })
}
