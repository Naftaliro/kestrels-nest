// Reading the start of a Terraria world file (.wld): its version, name, seed, size and
// difficulty, without loading the world. Layout (checked on real files 2026-12-03: 1.4.6.2
// writes version 329, tModLoader 1.4.4.9 writes 279; tModLoader keeps its modded data in a
// .twld next to the .wld, the .wld itself is vanilla format):
//
//   int32 version
//   "relogic" + byte file type (2 = world) + uint32 revision + uint64 favorite   (version >= 135)
//   int16 section count, int32 section offsets[]
//   int16 tile-frame count, bit array
//   header section at offsets[0]: string name, string seed (>= 179), uint64 generator version
//   (>= 181), guid (>= 181), int32 id, 4 x int32 bounds, int32 height, int32 width,
//   int32 game mode (>= 209; before that a bool "expert")
//
// Strings are .NET BinaryWriter strings (7-bit length, UTF-8). Pure.

import type { Difficulty, WorldSize } from './worldGen'

export interface WorldHeader {
  version: number
  name: string
  seed?: string
  width: number
  height: number
  size: WorldSize | 'custom'
  difficulty?: Difficulty
}

const MODES: Difficulty[] = ['classic', 'expert', 'master', 'journey']

export function sizeOf(width: number): WorldSize | 'custom' {
  return width === 4200 ? 'small' : width === 6400 ? 'medium' : width === 8400 ? 'large' : 'custom'
}

class Reader {
  constructor(private d: Uint8Array, public o = 0) {}
  private need(n: number) { if (this.o + n > this.d.length) throw new Error('short') }
  i32() { this.need(4); const v = (this.d[this.o] | (this.d[this.o + 1] << 8) | (this.d[this.o + 2] << 16) | (this.d[this.o + 3] << 24)); this.o += 4; return v }
  i16() { this.need(2); let v = this.d[this.o] | (this.d[this.o + 1] << 8); if (v & 0x8000) v -= 0x10000; this.o += 2; return v }
  u8() { this.need(1); return this.d[this.o++] }
  skip(n: number) { this.need(n); this.o += n }
  bytes(n: number) { this.need(n); const b = this.d.subarray(this.o, this.o + n); this.o += n; return b }
  str(max = 1024) {
    let len = 0
    let shift = 0
    for (let i = 0; i < 5; i++) {
      const b = this.u8()
      len |= (b & 0x7f) << shift
      shift += 7
      if (!(b & 0x80)) break
    }
    if (len < 0 || len > max) throw new Error('bad string')
    return new TextDecoder('utf-8').decode(this.bytes(len))
  }
}

/** The header of a world file from its first few KB, or null when it isn't one. */
export function readWorldHeader(bytes: Uint8Array): WorldHeader | null {
  try {
    const r = new Reader(bytes)
    const version = r.i32()
    if (version < 100 || version > 10_000) return null
    if (version >= 135) {
      const magic = new TextDecoder('ascii').decode(r.bytes(7))
      if (magic !== 'relogic') return null
      if (r.u8() !== 2) return null
      r.skip(4 + 8)
    }
    const sections = r.i16()
    if (sections < 1 || sections > 64) return null
    const offsets: number[] = []
    for (let i = 0; i < sections; i++) offsets.push(r.i32())
    r.o = offsets[0]
    const name = r.str(256)
    const seed = version >= 179 ? r.str(256) : undefined
    if (version >= 181) r.skip(8 + 16)
    r.skip(4 + 16)
    const height = r.i32()
    const width = r.i32()
    let difficulty: Difficulty | undefined
    if (version >= 209) difficulty = MODES[r.i32()]
    else if (version >= 112) difficulty = r.u8() ? 'expert' : 'classic'
    if (width <= 0 || height <= 0 || width > 100_000) return null
    return { version, name, ...(seed !== undefined ? { seed } : {}), width, height, size: sizeOf(width), ...(difficulty ? { difficulty } : {}) }
  } catch {
    return null
  }
}

/** Which game a world version came from, in words ("Terraria 1.4.4"). */
export function versionLabel(version: number): string {
  if (version >= 315) return 'Terraria 1.4.5 or newer'
  if (version >= 269) return 'Terraria 1.4.4'
  if (version >= 230) return 'Terraria 1.4.0 to 1.4.3'
  return 'an older Terraria'
}

/**
 * Can a server that writes `serverVersion` load this world? Terraria loads older worlds (and
 * upgrades them when it saves) but refuses newer ones, so a 1.4.5+ world can't go on the
 * tModLoader server (1.4.4) until tModLoader moves up.
 */
export function canLoad(worldVersion: number, serverVersion: number): boolean {
  return worldVersion <= serverVersion
}

/** The files that make up one world: the .wld, tModLoader's .twld, and the game's own backups. */
export function worldFamily(fileName: string): { base: string; files: string[] } | null {
  const m = fileName.match(/^(.+)\.wld$/i)
  if (!m) return null
  const base = m[1]
  return { base, files: [`${base}.wld`, `${base}.twld`, `${base}.wld.bak`, `${base}.twld.bak`] }
}

/** Is this file part of a world (for listing a Worlds folder). */
export function isWorldPart(name: string): boolean {
  return /\.(wld|twld)(\.bak\d*)?$/i.test(name)
}
