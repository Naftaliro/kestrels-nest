// A stand-in for the game's side of co-op (the CoopHost mod's Bridge.cs), for the tests and the
// dev screenshots: it listens on 127.0.0.1, checks the token the way the mod does (the first
// frame within 5 s, constant time), sends a small world (power list, map picture, state), and
// answers powers the way Main.cs does. Same frames as the mod: u32 little-endian length, kind
// byte (1 JSON, 2 deflated map blocks), payload. Not used by the app itself.

import crypto from 'crypto'
import net from 'net'
import zlib from 'zlib'
import { FrameReader } from './wire'
import type { Catalog } from '../../shared/coop/rules'

export const FAKE_CATALOG: Catalog = {
  brushes: [1, 2, 3, 5, 8],
  tabs: [
    { id: 'creatures', name: 'Creatures', powers: [
      { id: 'sheep', name: 'Sheep', icon: '', hold: true, interval: 0.1, sizes: false, harm: false, kind: 'PowerSpawnActor' },
      { id: 'human', name: 'Humans', icon: '', hold: true, interval: 0.1, sizes: false, harm: false, kind: 'PowerSpawnActor' },
      { id: 'dragon', name: 'Dragon', icon: '', hold: false, interval: 0, sizes: false, harm: true, kind: 'PowerSpawnActor' },
    ] },
    { id: 'terrain', name: 'Terrain', powers: [
      { id: 'tile_mountains', name: 'Mountains', icon: '', hold: true, interval: 0, sizes: true, harm: false, kind: 'PowerDrawTile' },
      { id: 'tile_grass', name: 'Grass', icon: '', hold: true, interval: 0, sizes: true, harm: false, kind: 'PowerDrawTile' },
    ] },
    { id: 'destruction', name: 'Destruction', powers: [
      { id: 'atomic_bomb', name: 'Atomic bomb', icon: '', hold: false, interval: 0, sizes: false, harm: true, kind: 'PowerSpawnDrops' },
    ] },
  ],
}

/** The game's map update format: layer, size, then blocks of RGBA. */
export function mapUpdate(layer: number, w: number, h: number, blocks: { x: number; y: number; w: number; h: number; fill: number[] | ((x: number, y: number) => number[]) }[]): Buffer {
  const parts: Buffer[] = []
  const top = Buffer.alloc(7)
  top[0] = layer; top.writeUInt16LE(w, 1); top.writeUInt16LE(h, 3); top.writeUInt16LE(blocks.length, 5)
  parts.push(top)
  for (const b of blocks) {
    const head = Buffer.alloc(6)
    head.writeUInt16LE(b.x, 0); head.writeUInt16LE(b.y, 2); head[4] = b.w; head[5] = b.h
    parts.push(head)
    const px = Buffer.alloc(b.w * b.h * 4)
    for (let i = 0; i < b.w * b.h; i++) px.set(typeof b.fill === 'function' ? b.fill(b.x + (i % b.w), b.y + Math.floor(i / b.w)) : b.fill, i * 4)
    parts.push(px)
  }
  return zlib.deflateRawSync(Buffer.concat(parts))
}

// a little island world: sea, sand, grass and a mountain range, in 32x32 blocks
function islandColor(x: number, y: number, w: number, h: number): number[] {
  const dx = (x - w / 2) / (w / 2), dy = (y - h / 2) / (h / 2)
  const d = Math.sqrt(dx * dx + dy * dy) + 0.08 * Math.sin(x / 5) * Math.cos(y / 7)
  if (d > 0.82) return [38, 87, 160, 255]
  if (d > 0.76) return [224, 205, 140, 255]
  if (Math.abs(x - y * 0.8 - w * 0.1) < 3 && d < 0.6) return [120, 110, 105, 255]
  return (x * 7 + y * 13) % 11 === 0 ? [62, 130, 60, 255] : [86, 160, 72, 255]
}

export function islandUpdate(w: number, h: number): Buffer {
  const blocks = []
  for (let by = 0; by < h; by += 32) for (let bx = 0; bx < w; bx += 32) blocks.push({ x: bx, y: by, w: Math.min(32, w - bx), h: Math.min(32, h - by), fill: (x: number, y: number) => islandColor(x, y, w, h) })
  return mapUpdate(0, w, h, blocks)
}

export interface FakeGame {
  port: number
  token: string
  // every message the app sent the game after it proved itself
  got: Record<string, unknown>[]
  json(m: unknown): void
  send(kind: number, body: Buffer): void
  close(): void
}

export async function fakeGame(opts: { token?: string; port?: number; world?: { name: string; w: number; h: number } } = {}): Promise<FakeGame> {
  const token = opts.token ?? crypto.randomBytes(32).toString('hex')
  const world = opts.world ?? { name: 'Testland', w: 64, h: 64 }
  const got: Record<string, unknown>[] = []
  let sock: net.Socket | null = null
  const send = (kind: number, body: Buffer) => {
    const head = Buffer.alloc(5)
    head.writeUInt32LE(body.length + 1, 0); head[4] = kind
    sock?.write(Buffer.concat([head, body]))
  }
  const json = (m: unknown) => send(1, Buffer.from(JSON.stringify(m)))
  const state = () => ({
    t: 'state', name: world.name, year: 12, paused: false, speed: 'x1', population: 3,
    kingdoms: [{ name: 'East', color: '#F38BA8', pop: 2, cities: 1, war: false }],
    cities: [['Harbor', Math.floor(world.w / 2), Math.floor(world.h / 2), 0, 2]],
    wars: [], species: ['human', 'sheep'],
    units: [world.w / 2, world.h / 2, 0, 0, 1, world.w / 2 + 2, world.h / 2, 0, 0, 0, 5, 6, -1, 1, 0],
    cam: { x: world.w / 2, y: world.h / 2, size: world.h / 4 },
  })
  const server = net.createServer(s => {
    const r = new FrameReader(true, 4 * 1024 * 1024)
    let authed = false
    const timer = setTimeout(() => { if (!authed) s.destroy() }, 5000)
    s.on('error', () => undefined)
    s.on('data', d => {
      let frames: Buffer[]
      try { frames = r.push(d) } catch { s.destroy(); return }
      for (const f of frames) {
        if (f[0] !== 1) { s.destroy(); return }
        let m: Record<string, unknown>
        try { m = JSON.parse(f.subarray(1).toString()) } catch { s.destroy(); return }
        if (!authed) {
          const t = Buffer.from(String(m.token ?? ''))
          if (m.t !== 'auth' || t.length !== token.length || !crypto.timingSafeEqual(t, Buffer.from(token))) { s.destroy(); return }
          authed = true
          clearTimeout(timer)
          sock?.destroy()
          sock = s
          continue
        }
        got.push(m)
        if (m.t === 'hello') {
          json({ t: 'hello', version: '1.2.3', world, catalog: FAKE_CATALOG })
          send(2, islandUpdate(world.w, world.h))
          json(state())
        }
        if (m.t === 'act') {
          const ok = typeof m.x === 'number' && typeof m.y === 'number'
          json({ t: 'ack', gid: m.gid, seq: m.seq, ok })
          // painting terrain changes the picture, like the real game
          if (ok && String(m.power).startsWith('tile_')) {
            const x = Math.max(0, (m.x as number) - 1), y = Math.max(0, (m.y as number) - 1)
            send(2, mapUpdate(0, world.w, world.h, [{ x, y, w: Math.min(3, world.w - x), h: Math.min(3, world.h - y), fill: [120, 110, 105, 255] }]))
          }
        }
      }
    })
  })
  await new Promise<void>(r => server.listen(opts.port ?? 0, '127.0.0.1', r))
  const port = (server.address() as net.AddressInfo).port
  return { port, token, got, json, send, close: () => { sock?.destroy(); server.close() } }
}
