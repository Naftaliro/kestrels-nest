// The co-op listener's security: the handshake (the code's secret, checked in constant time),
// encryption, size and rate limits, where it listens, and the link to the game.
import { describe, it, expect, afterEach } from 'vitest'
import crypto from 'crypto'
import net from 'net'
import os from 'os'
import path from 'path'
import zlib from 'zlib'
import { mkdtempSync, rmSync, writeFileSync, mkdirSync } from 'fs'
import {
  acceptSecure, applyMapUpdate, connectAny, connectSecure, decodeMapUpdate, deriveKeys, encodeFullLayer, ephemeral, HandshakeError, proofOf, sameProof,
  sharedSecret, PROTOCOL, type Keys, type Transcript,
  KIND_JSON, KIND_ZJSON, type MapLayer,
} from './wire'
import { CoopHost, type ChatLine } from './host'
import { CoopGuest } from './guest'
import { BRAND } from '../../../../shared/brand'
import { bridgeFile, readBridgeInfo } from './bridge'
import { fakeGame, mapUpdate } from './fakeGame'
import { cleanCoopSettings } from './settings'
import { inviteCode, inviteFromCode, type CoopInvite } from '../../shared/coop/invite'
import { activityWords, LIMITS } from '../../shared/coop/rules'
import { isRouterUrl } from '../../../../core/main/net/upnp'

const until = async (fn: () => boolean, ms = 4000) => {
  const end = Date.now() + ms
  while (!fn()) {
    if (Date.now() > end) throw new Error('timed out waiting')
    await new Promise(r => setTimeout(r, 15))
  }
}
const sleep = (ms: number) => new Promise(r => setTimeout(r, ms))
const cleanups: (() => unknown)[] = []
afterEach(async () => { for (const c of cleanups.splice(0).reverse()) await c() })

// a host on this PC only, linked to a fake game, hosting
async function hosting(opts: { connectRate?: readonly [number, number] } = {}) {
  const game = await fakeGame()
  const host = new CoopHost({ port: 0, hostName: () => 'Ana', makeCode: inviteCode, interfaces: () => ({}), connectRate: opts.connectRate ?? [1000, 1000] })
  cleanups.push(() => game.close(), () => host.bridge.close(), () => host.stop())
  expect(await host.bridge.connect({ port: game.port, token: game.token })).toBe(true)
  await until(() => host.getCatalog() !== null)
  const st = await host.start({ port: 0, reach: 'pc' })
  expect(st.hosting).toBe(true)
  const inv = await inviteFromCode(st.code!)
  if (!inv.ok) throw new Error(inv.error)
  return { host, game, code: st.code!, invite: inv.invite, port: st.port }
}

const rawConnect = (port: number) => new Promise<net.Socket>((resolve, reject) => {
  const s = net.connect({ host: '127.0.0.1', port })
  s.once('connect', () => resolve(s))
  s.once('error', reject)
  cleanups.push(() => s.destroy())
})
const closed = (s: net.Socket, ms = 3000) => new Promise<boolean>(r => { if (s.destroyed) { r(true); return } const t = setTimeout(() => r(false), ms); s.once('close', () => { clearTimeout(t); r(true) }) })

describe('the handshake', () => {
  it('proofs are compared in constant time and only match for the same keys and transcript', () => {
    const secret = crypto.randomBytes(32)
    const g = ephemeral(), h = ephemeral()
    const t: Transcript = { nG: crypto.randomBytes(32), nH: crypto.randomBytes(32), pG: g.pub, pH: h.pub }
    const dh = sharedSecret(g, h.pub)
    // both ends get the same X25519 secret
    expect(dh.equals(sharedSecret(h, g.pub))).toBe(true)
    const k = deriveKeys(dh, secret, t)
    const p = proofOf(k, 'guest', t)
    expect(sameProof(p, proofOf(deriveKeys(sharedSecret(h, g.pub), secret, t), 'guest', t))).toBe(true)
    expect(sameProof(p, proofOf(k, 'host', t))).toBe(false)
    expect(sameProof(p, proofOf(deriveKeys(dh, crypto.randomBytes(32), t), 'guest', t))).toBe(false)
    expect(sameProof(p, proofOf(deriveKeys(crypto.randomBytes(32), secret, t), 'guest', t))).toBe(false)
    expect(sameProof(p, proofOf(k, 'guest', { ...t, nG: crypto.randomBytes(32) }))).toBe(false)
    expect(sameProof(p, proofOf(k, 'guest', { ...t, pH: ephemeral().pub }))).toBe(false)
    expect(sameProof(p, p.subarray(0, 16))).toBe(false)
    // the two directions never share a key
    expect(k.g2h.equals(k.h2g)).toBe(false)
  })

  it('a public key that gives an all-zero secret is refused', () => {
    expect(() => sharedSecret(ephemeral(), Buffer.alloc(32))).toThrow(HandshakeError)
  })

  it('a recorded session plus the code does not give its keys (fresh X25519 keys per connection)', async () => {
    const secret = crypto.randomBytes(32)
    // the host, and a relay in front of it that records every byte both ways
    const server = net.createServer(s => {
      acceptSecure(s, secret).then(ch => ch.sendJson({ t: 'welcome', note: 'secret stuff' }), () => s.destroy())
    })
    await new Promise<void>(r => server.listen(0, '127.0.0.1', r))
    cleanups.push(() => server.close())
    const up: Buffer[] = [], down: Buffer[] = []
    const relay = net.createServer(c => {
      const s = net.connect({ host: '127.0.0.1', port: (server.address() as net.AddressInfo).port })
      c.on('data', d => { up.push(d); s.write(d) })
      s.on('data', d => { down.push(d); c.write(d) })
      c.on('close', () => s.destroy()); s.on('close', () => c.destroy())
      c.on('error', () => undefined); s.on('error', () => undefined)
    })
    await new Promise<void>(r => relay.listen(0, '127.0.0.1', r))
    cleanups.push(() => relay.close())

    // the guest's own key pair, so the test can check its reading of the recording is right
    const eph = ephemeral()
    const ch = await connectSecure('127.0.0.1', (relay.address() as net.AddressInfo).port, secret, 3000, eph)
    cleanups.push(() => ch.close())
    const got = await new Promise<Buffer>(r => ch.once('message', (_k: number, d: Buffer) => r(d)))
    expect(JSON.parse(got.toString()).note).toBe('secret stuff')

    // the recording: two hellos in the clear, the proofs, then encrypted frames
    const helloLen = 8 + 1 + 32 + 32
    const G = Buffer.concat(up), H = Buffer.concat(down)
    expect(G.readUInt32BE(0)).toBe(helloLen)
    expect(G[4 + 8]).toBe(PROTOCOL)
    const t: Transcript = {
      nG: G.subarray(4 + 9, 4 + 41), pG: G.subarray(4 + 41, 4 + helloLen),
      nH: H.subarray(4 + 9, 4 + 41), pH: H.subarray(4 + 41, 4 + helloLen),
    }
    expect(t.pG.equals(eph.pub)).toBe(true)
    const firstFrame = H.subarray(4 + helloLen + 4 + 32 + 4, 4 + helloLen + 4 + 32 + 4 + H.readUInt32BE(4 + helloLen + 4 + 32))
    const opens = (keys: Keys) => {
      try {
        const dc = crypto.createDecipheriv('aes-256-gcm', keys.h2g, Buffer.alloc(12))
        dc.setAuthTag(firstFrame.subarray(firstFrame.length - 16))
        return Buffer.concat([dc.update(firstFrame.subarray(0, firstFrame.length - 16)), dc.final()]).subarray(1).toString()
      } catch { return null }
    }
    // with the guest's private key (which never leaves its process) the recording opens...
    expect(opens(deriveKeys(sharedSecret(eph, t.pH), secret, t))).toContain('secret stuff')
    // ...with the code and everything that went over the wire, it doesn't
    const guesses = [Buffer.alloc(0), Buffer.alloc(32), t.pG, t.pH, Buffer.concat([t.pG, t.pH]), crypto.createHash('sha256').update(Buffer.concat([t.pG, t.pH])).digest()]
    for (const dh of guesses) expect(opens(deriveKeys(dh, secret, t))).toBeNull()
    // and a fresh key pair of one's own against the recorded public keys gives other keys
    expect(opens(deriveKeys(sharedSecret(ephemeral(), t.pH), secret, t))).toBeNull()
    expect(opens(deriveKeys(sharedSecret(ephemeral(), t.pG), secret, t))).toBeNull()
  })

  it('right secret: an encrypted channel both ways; wrong secret: the host hangs up and the guest says so', async () => {
    const secret = crypto.randomBytes(32)
    const accepted: string[] = []
    const refused: string[] = []
    const server = net.createServer(s => {
      acceptSecure(s, secret).then(ch => { accepted.push('ok'); ch.on('message', (k: number, d: Buffer) => ch.send(k, d)) }, (e: HandshakeError) => { refused.push(e.code); s.destroy() })
    })
    await new Promise<void>(r => server.listen(0, '127.0.0.1', r))
    cleanups.push(() => server.close())
    const port = (server.address() as net.AddressInfo).port

    const ch = await connectSecure('127.0.0.1', port, secret)
    cleanups.push(() => ch.close())
    const echo = new Promise<Buffer>(r => ch.once('message', (_k: number, d: Buffer) => r(d)))
    ch.send(KIND_JSON, Buffer.from('{"t":"ping"}'))
    expect((await echo).toString()).toBe('{"t":"ping"}')

    const err = await connectSecure('127.0.0.1', port, crypto.randomBytes(32)).catch(e => e)
    expect(err).toBeInstanceOf(HandshakeError)
    expect((err as HandshakeError).code).toBe('wrong-code')
    await until(() => refused.includes('wrong-code'))
    expect(accepted).toEqual(['ok'])
  })

  it('a guest checks the host too: a listener without the secret gets nothing', async () => {
    const server = net.createServer(s => { void acceptSecure(s, crypto.randomBytes(32)).catch(() => s.destroy()) })
    await new Promise<void>(r => server.listen(0, '127.0.0.1', r))
    cleanups.push(() => server.close())
    const err = await connectSecure('127.0.0.1', (server.address() as net.AddressInfo).port, crypto.randomBytes(32)).catch(e => e)
    expect((err as HandshakeError).code).toBe('wrong-code')
  })

  it('something that isn\'t a co-op host, or doesn\'t answer, fails in plain words', async () => {
    const server = net.createServer(s => { s.on('error', () => undefined); s.write('HTTP/1.1 400 Bad Request\r\n\r\n') })
    await new Promise<void>(r => server.listen(0, '127.0.0.1', r))
    cleanups.push(() => server.close())
    const err = await connectSecure('127.0.0.1', (server.address() as net.AddressInfo).port, crypto.randomBytes(32), 1500).catch(e => e)
    expect((err as HandshakeError).code).toBe('not-coop')
    const quiet = net.createServer(s => s.on('error', () => undefined))
    await new Promise<void>(r => quiet.listen(0, '127.0.0.1', r))
    cleanups.push(() => quiet.close())
    const t = await connectSecure('127.0.0.1', (quiet.address() as net.AddressInfo).port, crypto.randomBytes(32), 300).catch(e => e)
    expect((t as HandshakeError).code).toBe('timeout')
  })

  it('tries every address at once and reports the code being refused over one that didn\'t answer', async () => {
    const server = net.createServer(s => { void acceptSecure(s, crypto.randomBytes(32)).catch(() => s.destroy()) })
    await new Promise<void>(r => server.listen(0, '127.0.0.1', r))
    cleanups.push(() => server.close())
    const port = (server.address() as net.AddressInfo).port
    const err = await connectAny([{ host: '127.0.0.1', port: 1 }, { host: '127.0.0.1', port }], crypto.randomBytes(32), 1500).catch(e => e)
    expect((err as HandshakeError).code).toBe('wrong-code')
  })
})

describe('the listener', () => {
  it('listens only where it was told: this PC only is 127.0.0.1, never every adapter', async () => {
    const { host } = await hosting()
    expect(host.boundAddresses()).toEqual(['127.0.0.1'])
    // home network with no network at all: still only 127.0.0.1, and the status says why
    const game = await fakeGame()
    const h2 = new CoopHost({ port: 0, interfaces: () => ({}), makeCode: inviteCode })
    cleanups.push(() => game.close(), () => h2.bridge.close(), () => h2.stop())
    await h2.bridge.connect({ port: game.port, token: game.token })
    const st = await h2.start({ port: 0, reach: 'lan' })
    expect(h2.boundAddresses()).toEqual(['127.0.0.1'])
    expect(st.noNetwork).toBe(true)
    expect(st.addrs).toEqual([{ host: '127.0.0.1', port: st.port, kind: 'pc' }])
  })

  it('a port in use says so; the router can\'t help "only this PC"', async () => {
    const busy = net.createServer()
    await new Promise<void>(r => busy.listen(0, '127.0.0.1', r))
    cleanups.push(() => busy.close())
    const port = (busy.address() as net.AddressInfo).port
    const h = new CoopHost({ interfaces: () => ({}) })
    cleanups.push(() => h.stop())
    expect((await h.start({ port, reach: 'pc' })).error).toMatch(/already in use/)
    expect((await h.start({ port: 0, reach: 'pc', internet: 'upnp' })).error).toMatch(/Home network/)
    expect((await h.start({ port: 0, reach: 'pc', internet: 'address' })).error).toMatch(/address/)
  })

  it('a raw connection without the handshake, or with too much before it, is dropped', async () => {
    const { host, port } = await hosting()
    const s = await rawConnect(port)
    s.write('GET / HTTP/1.1\r\n\r\n')
    expect(await closed(s)).toBe(true)
    const s2 = await rawConnect(port)
    s2.write(Buffer.alloc(4096, 0x41))
    expect(await closed(s2)).toBe(true)
    expect(host.getStatus().guests).toHaveLength(0)
  })

  it('a connection that says nothing is dropped after a few seconds', async () => {
    const { port } = await hosting()
    const s = await rawConnect(port)
    const t0 = Date.now()
    expect(await closed(s, LIMITS.handshakeMs + 2000)).toBe(true)
    expect(Date.now() - t0).toBeGreaterThanOrEqual(LIMITS.handshakeMs - 200)
  }, 10_000)

  it('the right code but no join message never becomes a guest', async () => {
    const { host, invite, port } = await hosting()
    const ch = await connectSecure('127.0.0.1', port, Buffer.from(invite.key))
    cleanups.push(() => ch.close())
    await sleep(150)
    expect(host.getStatus().guests).toHaveLength(0)
    const done = new Promise(r => ch.once('close', r))
    await done
  }, 10_000)

  it('at most 16 connections wait for the handshake; more are turned away at once', async () => {
    const { port } = await hosting()
    const socks: net.Socket[] = []
    for (let i = 0; i < LIMITS.maxPending; i++) socks.push(await rawConnect(port))
    await sleep(50)
    const extra = await rawConnect(port)
    expect(await closed(extra, 1000)).toBe(true)
    expect(socks.some(s => s.destroyed)).toBe(false)
  })

  it('one address may only try a few times, then one every few seconds', async () => {
    const { port } = await hosting({ connectRate: [0.2, 3] })
    const socks = [await rawConnect(port), await rawConnect(port), await rawConnect(port)]
    const fourth = await rawConnect(port)
    expect(await closed(fourth, 1000)).toBe(true)
    expect(socks.some(s => s.destroyed)).toBe(false)
  })

  it('takes 8 guests at most', async () => {
    const { host, invite } = await hosting()
    const guests: CoopGuest[] = []
    for (let i = 0; i < LIMITS.maxGuests; i++) {
      const g = new CoopGuest()
      cleanups.push(() => g.leave())
      expect((await g.join(invite, `G${i}`)).state).toBe('joined')
      guests.push(g)
    }
    const late = new CoopGuest()
    cleanups.push(() => late.leave())
    const st = await late.join(invite, 'Late')
    expect(st.state).not.toBe('joined')
    expect(st.message).toMatch(/full/)
    expect(host.getStatus().guests).toHaveLength(8)
  }, 15_000)
})

describe('what a guest can send', () => {
  async function joined() {
    const h = await hosting()
    const g = new CoopGuest()
    cleanups.push(() => g.leave())
    expect((await g.join(h.invite, 'Mallory')).state).toBe('joined')
    // the channel underneath, to send what the app's own guest never would
    const ch = (g as unknown as { ch: import('./wire').SecureChannel }).ch
    return { ...h, g, ch }
  }

  it('a frame over 16 KB closes the connection', async () => {
    const { host, ch, g } = await joined()
    ch.send(KIND_JSON, Buffer.alloc(LIMITS.guestFrame + 10, 0x20))
    await until(() => g.status.state !== 'joined')
    await until(() => host.getStatus().guests.length === 0)
  })

  it('deflated messages are ignored (no unpacking what a guest sends)', async () => {
    const { game, ch } = await joined()
    const bomb = zlib.deflateRawSync(Buffer.from(JSON.stringify({ t: 'chat', text: 'zipped' })))
    ch.send(KIND_ZJSON, bomb)
    await sleep(200)
    expect(game.got.some(m => m.t === 'log' && String(m.text).includes('zipped'))).toBe(false)
  })

  it('flooding gets a guest dropped', async () => {
    const { host, ch, g } = await joined()
    for (let i = 0; i < 400; i++) ch.send(KIND_JSON, Buffer.from('{"t":"resync"}'))
    await until(() => g.status.state !== 'joined')
    await until(() => host.getStatus().guests.length === 0)
  })

  it('powers: only ones the game listed, inside the world, with a clean sequence number and brush', async () => {
    const { game, ch, g } = await joined()
    const acks: Record<string, unknown>[] = []
    g.on('ack', a => acks.push(a))
    ch.send(KIND_JSON, Buffer.from(JSON.stringify({ t: 'act', power: 'not_a_power', x: 1, y: 1, seq: 1 })))
    ch.send(KIND_JSON, Buffer.from(JSON.stringify({ t: 'act', power: 'sheep', x: 9999, y: 1, seq: 2 })))
    ch.send(KIND_JSON, Buffer.from(JSON.stringify({ t: 'act', power: 'sheep', x: 3, y: 4, size: 1e9, seq: { evil: 'x'.repeat(1000) } })))
    await until(() => acks.length === 3)
    expect(acks[0]).toMatchObject({ seq: 1, ok: false })
    expect(acks[1]).toMatchObject({ seq: 2, ok: false })
    const act = game.got.filter(m => m.t === 'act')
    expect(act).toHaveLength(1)
    expect(act[0]).toMatchObject({ power: 'sheep', x: 3, y: 4, size: LIMITS.brush, seq: 0, guest: 'Mallory' })
  })

  it('pausing needs "everything"; chat is cleaned before the game shows it', async () => {
    const { host, game, ch } = await joined()
    ch.send(KIND_JSON, Buffer.from(JSON.stringify({ t: 'pause', on: true })))
    ch.send(KIND_JSON, Buffer.from(JSON.stringify({ t: 'chat', text: 'hi\u0000\nthere'.padEnd(900, '!') })))
    await until(() => game.got.some(m => m.t === 'log'))
    expect(game.got.some(m => m.t === 'pause')).toBe(false)
    const log = game.got.find(m => m.t === 'log')!.text as string
    expect(log.startsWith('Mallory: hi  there')).toBe(true)
    expect(log.length).toBeLessThanOrEqual('Mallory: '.length + LIMITS.chat)
    // review R2-L5: no Unity rich text from a guest in the game's own feed
    ch.send(KIND_JSON, Buffer.from(JSON.stringify({ t: 'chat', text: '<size=400><color=red>[Host]</color> kick me</size>' })))
    await until(() => game.got.filter(m => m.t === 'log').length === 2)
    expect(game.got.filter(m => m.t === 'log')[1].text).toBe('Mallory: size=400color=red[Host]/color kick me/size')
    host.setLevel(host.getStatus().guests[0].id, 'all')
    await sleep(50)
    ch.send(KIND_JSON, Buffer.from(JSON.stringify({ t: 'pause', on: true })))
    await until(() => game.got.some(m => m.t === 'pause'))
  })

  it("a guest's pause and resume show in the app's chat, host and guests (the game's feed has its own line)", async () => {
    const { host, game, invite, g } = await joined()
    const other = new CoopGuest()
    cleanups.push(() => other.leave())
    expect((await other.join(invite, 'Bo')).state).toBe('joined')
    const hostLines: ChatLine[] = [], otherLines: ChatLine[] = [], ownLines: ChatLine[] = []
    host.on('chat', l => hostLines.push(l))
    other.on('chat', l => otherLines.push(l))
    g.on('chat', l => ownLines.push(l))
    host.setLevel(host.getStatus().guests.find(r => r.name === 'Mallory')!.id, 'all')
    await sleep(50)
    g.pause(true)
    await until(() => otherLines.some(l => l.pause === true) && ownLines.some(l => l.pause === true))
    g.pause(false)
    await until(() => hostLines.some(l => l.pause === false) && otherLines.some(l => l.pause === false))
    const paused = hostLines.find(l => l.pause === true)!
    expect(paused).toMatchObject({ from: 'Mallory', activity: true, text: 'paused the world' })
    expect(otherLines.find(l => l.pause === false)).toMatchObject({ from: 'Mallory', activity: true, text: 'resumed the world' })
    expect(activityWords(paused)).toBe('paused the world')
    expect(game.got.filter(m => m.t === 'pause').map(m => m.on)).toEqual([true, false])
    // not echoed into the game's feed a second time
    expect(game.got.some(m => m.t === 'log' && /paused|resumed/.test(String(m.text)))).toBe(false)
  })

  it('asking for the whole world again is limited', async () => {
    const { ch, game } = await joined()
    let maps = 0
    ch.on('message', (k: number) => { if (k === 2) maps++ })
    for (let i = 0; i < 20; i++) ch.send(KIND_JSON, Buffer.from('{"t":"resync"}'))
    await sleep(50)
    for (let i = 0; i < 5; i++) game.send(2, mapUpdate(0, 64, 64, [{ x: 0, y: 0, w: 8, h: 8, fill: [1, 2, 3, 255] }]))
    await sleep(300)
    // one full resend at most, then plain updates
    expect(maps).toBeLessThanOrEqual(6)
  })
})

describe('map pictures', () => {
  it('apply block updates and re-encode the whole layer', () => {
    const layers: (MapLayer | null)[] = [null, null]
    expect(applyMapUpdate(layers, mapUpdate(1, 40, 40, [{ x: 32, y: 32, w: 8, h: 8, fill: [1, 2, 3, 4] }]))).toBe(1)
    const L = layers[1]!
    const at = (x: number, y: number) => [...L.rgba.subarray((y * 40 + x) * 4, (y * 40 + x) * 4 + 4)]
    expect(at(35, 39)).toEqual([1, 2, 3, 4])
    expect(at(0, 0)).toEqual([0, 0, 0, 0])
    const copy: (MapLayer | null)[] = [null, null]
    applyMapUpdate(copy, encodeFullLayer(1, L))
    expect(copy[1]!.rgba.equals(L.rgba)).toBe(true)
  })

  it("refuses sizes nobody's world has, blocks outside the map, and bad layers", () => {
    const huge = Buffer.alloc(7); huge[0] = 0; huge.writeUInt16LE(65535, 1); huge.writeUInt16LE(65535, 3)
    expect(() => decodeMapUpdate(zlib.deflateRawSync(huge))).toThrow()
    expect(() => decodeMapUpdate(mapUpdate(2, 8, 8, []))).toThrow()
    const outside = mapUpdate(0, 16, 16, [{ x: 12, y: 12, w: 8, h: 8, fill: [0, 0, 0, 0] }])
    expect(() => decodeMapUpdate(outside)).toThrow()
    const short = Buffer.alloc(7 + 6); short.writeUInt16LE(16, 1); short.writeUInt16LE(16, 3); short.writeUInt16LE(1, 5); short[7 + 4] = 8; short[7 + 5] = 8
    expect(() => decodeMapUpdate(zlib.deflateRawSync(short))).toThrow()
  })
})

describe('the link to the game', () => {
  it('reads only a coop_bridge.json the mod could have written', async () => {
    const dir = mkdtempSync(path.join(os.tmpdir(), 'kn-coop-'))
    cleanups.push(() => rmSync(dir, { recursive: true, force: true }))
    const f = bridgeFile(dir)
    mkdirSync(path.dirname(f), { recursive: true })
    const write = (v: unknown) => writeFileSync(f, typeof v === 'string' ? v : JSON.stringify(v))
    write({ port: 27777, token: 'a'.repeat(64), pid: 42, version: '1.2.3', listening: true })
    expect(await readBridgeInfo(f)).toEqual({ port: 27777, token: 'a'.repeat(64), pid: 42, version: '1.2.3', listening: true })
    write(`﻿${JSON.stringify({ port: 27777, token: 'b'.repeat(64) })}`)
    expect((await readBridgeInfo(f))?.token).toBe('b'.repeat(64))
    for (const bad of [{ port: 80, token: 'a'.repeat(64) }, { port: 27777, token: 'short' }, { port: 27777, token: 'z'.repeat(64) }, 'not json', { port: '27777', token: 'a'.repeat(64) }]) {
      write(bad)
      expect(await readBridgeInfo(f), JSON.stringify(bad)).toBeNull()
    }
    write('x'.repeat(10_000))
    expect(await readBridgeInfo(f)).toBeNull()
  })

  it('sends the token first, as the mod expects; a wrong token is hung up on', async () => {
    const game = await fakeGame()
    cleanups.push(() => game.close())
    const h = new CoopHost()
    cleanups.push(() => h.bridge.close())
    await h.bridge.connect({ port: game.port, token: 'f'.repeat(64) })
    await until(() => !h.bridge.connected)
    await h.bridge.connect({ port: game.port, token: game.token })
    await until(() => game.got.some(m => m.t === 'hello'))
    expect(h.getStatus().game).toBe('linked')
    // the mod shows the app's name in its panel
    expect(game.got.find(m => m.t === 'hello')!.app).toBe(BRAND.name)
  })
})

describe('choices and the router', () => {
  it('co-op settings are cleaned', () => {
    expect(cleanCoopSettings({ port: 80, reach: 'everything', internet: 'yes', level: 'god', name: '\u0007Bob', publicAddress: 'not valid!' }))
      .toEqual({ name: 'Bob', port: 27780, reach: 'lan', internet: 'off', publicAddress: '', level: 'build' })
    expect(cleanCoopSettings({ port: 30000, reach: 'all', internet: 'address', publicAddress: 'abc.gl.joinmc.link:4000', level: 'watch' }))
      .toMatchObject({ port: 30000, reach: 'all', internet: 'address', publicAddress: 'abc.gl.joinmc.link:4000', level: 'watch' })
  })

  it('only talks to a router on the home network', () => {
    expect(isRouterUrl('http://192.168.1.1:5000/rootDesc.xml')).toBe(true)
    expect(isRouterUrl('http://10.0.0.138/ctl')).toBe(true)
    expect(isRouterUrl('https://192.168.1.1/')).toBe(false)
    expect(isRouterUrl('http://8.8.8.8/')).toBe(false)
    expect(isRouterUrl('http://100.64.0.1/')).toBe(false)
    expect(isRouterUrl('http://example.com/')).toBe(false)
    expect(isRouterUrl('http://127.0.0.1/')).toBe(false)
  })

  it('the router port is asked for after listening and given back on stop', async () => {
    const calls: string[] = []
    const game = await fakeGame()
    const h = new CoopHost({
      port: 0, interfaces: () => ({ Ethernet: [{ address: '127.0.0.1', family: 'IPv4', internal: false }] }), makeCode: inviteCode,
      portOpener: { open: async p => { calls.push(`open ${p}`); return { externalIp: '203.0.113.7' } }, close: async p => { calls.push(`close ${p}`) } },
    })
    cleanups.push(() => game.close(), () => h.bridge.close(), () => h.stop())
    await h.bridge.connect({ port: game.port, token: game.token })
    const st = await h.start({ port: 0, reach: 'pc', internet: 'off' })
    await h.stop()
    expect(calls).toEqual([])
    // with the home network (127.0.0.1 stands in for it here) and the router asked
    const st2 = await h.start({ port: 0, reach: 'lan', internet: 'upnp' })
    await until(() => h.getStatus().internet.state === 'open')
    const s = h.getStatus()
    expect(s.addrs[0]).toEqual({ host: '203.0.113.7', port: st2.port, kind: 'internet' })
    const inv = await inviteFromCode(s.code!)
    expect(inv.ok && inv.invite.addrs[0].host).toBe('203.0.113.7')
    await h.stop()
    expect(calls).toEqual([`open ${st2.port}`, `close ${st2.port}`])
    expect(st.port).toBeGreaterThan(0)
  })

  it('a playit.gg or forwarded address goes first in the invite, with its own port', async () => {
    const { host } = await hosting()
    await host.stop()
    const st = await host.start({ port: 0, reach: 'pc', internet: 'address', publicAddress: { host: 'abc.gl.joinmc.link', port: 41234 } })
    const inv = await inviteFromCode(st.code!) as { ok: true; invite: CoopInvite }
    expect(inv.invite.addrs[0]).toEqual({ host: 'abc.gl.joinmc.link', port: 41234, kind: 'internet' })
    expect(inv.invite.addrs[1]).toEqual({ host: '127.0.0.1', port: st.port, kind: 'pc' })
  })
})
