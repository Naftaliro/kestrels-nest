// Which Players/<uid>.sav belongs to which account.
//
// A dedicated server names a player's save after a 32-bit id derived from their platform id
// (the rest of the 32 hex digits are zero). The server prints the pair when it bans or unbans
// someone over REST, which is how this was checked on v1.0.5.102999:
//   steam_76561190000000000(8B68F076000000000000000000000000) banned by REST.
// The derivation is CityHash64 over the SteamID64 digits as UTF-16LE, folded to 32 bits as
// (hash + (hash >> 32) * 23) mod 2^32 (the formula community save tools use). Only Steam ids
// are covered; tests check it against the ids seen on the real server.
//
// A co-op host is always saved as 00000000000000000000000000000001 instead.

export const COOP_HOST_UID = '00000000000000000000000000000001'

const M = (1n << 64n) - 1n
const k0 = 0xc3a5c85c97cb3127n
const k1 = 0xb492b66fbe98f273n
const k2 = 0x9ae16a3b2f90404fn
const kMul = 0x9ddfea08eb382d69n

const mul = (a: bigint, b: bigint) => (a * b) & M
const add = (...xs: bigint[]) => xs.reduce((s, x) => (s + x) & M, 0n)
const rot = (v: bigint, s: number) => (s === 0 ? v : ((v >> BigInt(s)) | (v << BigInt(64 - s))) & M)
const shiftMix = (v: bigint) => v ^ (v >> 47n)

function fetch64(b: Uint8Array, i: number): bigint {
  let r = 0n
  for (let k = 7; k >= 0; k--) r = (r << 8n) | BigInt(b[i + k])
  return r
}
function fetch32(b: Uint8Array, i: number): bigint {
  return BigInt((b[i] | (b[i + 1] << 8) | (b[i + 2] << 16) | (b[i + 3] << 24)) >>> 0)
}

function hashLen16(u: bigint, v: bigint, m = kMul): bigint {
  let a = mul(u ^ v, m)
  a ^= a >> 47n
  let b = mul(v ^ a, m)
  b ^= b >> 47n
  return mul(b, m)
}

function hashLen0to16(s: Uint8Array): bigint {
  const len = s.length
  if (len >= 8) {
    const m = add(k2, BigInt(len * 2))
    const a = add(fetch64(s, 0), k2)
    const b = fetch64(s, len - 8)
    const c = add(mul(rot(b, 37), m), a)
    const d = mul(add(rot(a, 25), b), m)
    return hashLen16(c, d, m)
  }
  if (len >= 4) {
    const m = add(k2, BigInt(len * 2))
    const a = fetch32(s, 0)
    return hashLen16(add(BigInt(len), a << 3n), fetch32(s, len - 4), m)
  }
  if (len > 0) {
    const a = s[0], b = s[len >> 1], c = s[len - 1]
    const y = (a + (b << 8)) >>> 0
    const z = len + (c << 2)
    return mul(shiftMix(mul(BigInt(y), k2) ^ mul(BigInt(z), k0)), k2)
  }
  return k2
}

function hashLen17to32(s: Uint8Array): bigint {
  const len = s.length
  const m = add(k2, BigInt(len * 2))
  const a = mul(fetch64(s, 0), k1)
  const b = fetch64(s, 8)
  const c = mul(fetch64(s, len - 8), m)
  const d = mul(fetch64(s, len - 16), k2)
  return hashLen16(add(rot(add(a, b), 43), rot(c, 30), d), add(a, rot(add(b, k2), 18), c), m)
}

function hashLen33to64(s: Uint8Array): bigint {
  const len = s.length
  const m = add(k2, BigInt(len * 2))
  const a = mul(fetch64(s, 0), k2)
  const b = fetch64(s, 8)
  const c = fetch64(s, len - 24)
  const d = fetch64(s, len - 32)
  const e = mul(fetch64(s, 16), k2)
  const f = mul(fetch64(s, 24), 9n)
  const g = fetch64(s, len - 8)
  const h = mul(fetch64(s, len - 16), m)
  const uu = add(rot(add(a, g), 43), mul(add(rot(b, 30), c), 9n))
  const vv = add((add(a, g) ^ d), f, 1n)
  const ww = add(byteSwap(mul(add(uu, vv), m)), h)
  const x = add(rot(add(e, f), 42), c)
  const y = mul(add(byteSwap(mul(add(vv, ww), m)), g), m)
  const z = add(e, f, c)
  const aa = add(byteSwap(add(mul(add(x, z), m), y)), b)
  const bb = mul(shiftMix(add(mul(add(z, aa), m), d, h)), m)
  return add(bb, x)
}

function byteSwap(v: bigint): bigint {
  let r = 0n
  for (let i = 0; i < 8; i++) {
    r = (r << 8n) | (v & 0xffn)
    v >>= 8n
  }
  return r
}

function weakHash32Seeds(w: bigint, x: bigint, y: bigint, z: bigint, a: bigint, b: bigint): [bigint, bigint] {
  a = add(a, w)
  b = rot(add(b, a, z), 21)
  const c = a
  a = add(a, x, y)
  b = add(b, rot(a, 44))
  return [add(a, z), add(b, c)]
}
function weakHash32(s: Uint8Array, i: number, a: bigint, b: bigint): [bigint, bigint] {
  return weakHash32Seeds(fetch64(s, i), fetch64(s, i + 8), fetch64(s, i + 16), fetch64(s, i + 24), a, b)
}

/** CityHash64 (v1.1), the variant Unreal ships. */
export function cityHash64(s: Uint8Array): bigint {
  const len = s.length
  if (len <= 32) return len <= 16 ? hashLen0to16(s) : hashLen17to32(s)
  if (len <= 64) return hashLen33to64(s)
  let x = fetch64(s, len - 40)
  let y = add(fetch64(s, len - 16), fetch64(s, len - 56))
  let z = hashLen16(add(fetch64(s, len - 48), BigInt(len)), fetch64(s, len - 24))
  let v = weakHash32(s, len - 64, BigInt(len), z)
  let w = weakHash32(s, len - 32, add(y, k1), x)
  x = add(mul(x, k1), fetch64(s, 0))
  let pos = 0
  let remaining = (len - 1) & ~63
  do {
    x = mul(rot(add(x, y, v[0], fetch64(s, pos + 8)), 37), k1)
    y = mul(rot(add(y, v[1], fetch64(s, pos + 48)), 42), k1)
    x ^= w[1]
    y = add(y, v[0], fetch64(s, pos + 40))
    z = mul(rot(add(z, w[0]), 33), k1)
    v = weakHash32(s, pos, mul(v[1], k1), add(x, w[0]))
    w = weakHash32(s, pos + 32, add(z, w[1]), add(y, fetch64(s, pos + 16)))
    const t = z
    z = x
    x = t
    pos += 64
    remaining -= 64
  } while (remaining !== 0)
  return hashLen16(add(hashLen16(v[0], w[0]), mul(shiftMix(y), k1), z), add(hashLen16(v[1], w[1]), x))
}

function utf16le(s: string): Uint8Array {
  const out = new Uint8Array(s.length * 2)
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i)
    out[i * 2] = c & 0xff
    out[i * 2 + 1] = c >> 8
  }
  return out
}

/** The Players/<uid>.sav name a dedicated server uses for a Steam account (SteamID64, with or without "steam_"). */
export function steamPlayerUid(steamId: string): string {
  const id = steamId.replace(/^steam_/i, '')
  if (!/^\d{17}$/.test(id)) throw new Error('A SteamID64 has 17 digits')
  const h = cityHash64(utf16le(id))
  const folded = (h + (h >> 32n) * 23n) & 0xffffffffn
  return folded.toString(16).toUpperCase().padStart(8, '0') + '0'.repeat(24)
}
