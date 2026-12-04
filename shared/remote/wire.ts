// What goes over the wire between a browser and a headless Kestrel's Nest (docs/HEADLESS.md):
// IPC arguments, results and events as JSON. Electron's IPC copies values with structured
// clone, which keeps undefined, Dates, Maps, Sets, byte arrays and NaN; plain JSON would not,
// so those are tagged here and put back on the other side. No Node or browser APIs in here:
// the main process and the window's shim both use it.

const TAG = '$kn'

type Tagged = { [TAG]: 'undef' } | { [TAG]: 'date'; v: string } | { [TAG]: 'map'; v: unknown[] } | { [TAG]: 'set'; v: unknown[] }
  | { [TAG]: 'bytes'; v: string } | { [TAG]: 'num'; v: 'NaN' | 'Infinity' | '-Infinity' } | { [TAG]: 'bigint'; v: string }
  | { [TAG]: 'obj'; v: Record<string, unknown> } | { [TAG]: 'error'; message: string; name: string }

const MAX_DEPTH = 64

const B64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/'

function bytesToBase64(b: Uint8Array): string {
  let out = ''
  for (let i = 0; i < b.length; i += 3) {
    const n = (b[i] << 16) | ((b[i + 1] ?? 0) << 8) | (b[i + 2] ?? 0)
    out += B64[(n >> 18) & 63] + B64[(n >> 12) & 63] + (i + 1 < b.length ? B64[(n >> 6) & 63] : '=') + (i + 2 < b.length ? B64[n & 63] : '=')
  }
  return out
}

function base64ToBytes(s: string): Uint8Array {
  const clean = s.replace(/=+$/, '')
  const out = new Uint8Array(Math.floor(clean.length * 3 / 4))
  let o = 0
  for (let i = 0; i < clean.length; i += 4) {
    const n = [0, 1, 2, 3].map(k => { const c = B64.indexOf(clean[i + k] ?? 'A'); if (c < 0) throw new Error('bad base64'); return c })
    const v = (n[0] << 18) | (n[1] << 12) | (n[2] << 6) | n[3]
    if (o < out.length) out[o++] = (v >> 16) & 255
    if (o < out.length) out[o++] = (v >> 8) & 255
    if (o < out.length) out[o++] = v & 255
  }
  return out
}

// A value made JSON-safe. Functions and symbols are dropped, like structured clone refuses them
// (Electron throws; here they just don't arrive). Cycles throw
export function toWire(value: unknown, depth = 0, seen: Set<object> = new Set()): unknown {
  if (depth > MAX_DEPTH) throw new Error('That value is nested too deeply to send.')
  if (value === undefined) return { [TAG]: 'undef' }
  if (value === null || typeof value === 'string' || typeof value === 'boolean') return value
  if (typeof value === 'number') {
    if (Number.isFinite(value)) return value
    return { [TAG]: 'num', v: Number.isNaN(value) ? 'NaN' : value > 0 ? 'Infinity' : '-Infinity' }
  }
  if (typeof value === 'bigint') return { [TAG]: 'bigint', v: value.toString() }
  if (typeof value === 'function' || typeof value === 'symbol') return { [TAG]: 'undef' }
  if (typeof value !== 'object') return null
  if (seen.has(value)) throw new Error("That value refers to itself and can't be sent.")
  seen.add(value)
  try {
    if (value instanceof Date) return { [TAG]: 'date', v: Number.isNaN(value.getTime()) ? 'invalid' : value.toISOString() }
    if (value instanceof Uint8Array) return { [TAG]: 'bytes', v: bytesToBase64(value) }
    if (value instanceof ArrayBuffer) return { [TAG]: 'bytes', v: bytesToBase64(new Uint8Array(value)) }
    if (value instanceof Map) return { [TAG]: 'map', v: [...value.entries()].map(([k, v]) => [toWire(k, depth + 1, seen), toWire(v, depth + 1, seen)]) }
    if (value instanceof Set) return { [TAG]: 'set', v: [...value].map(v => toWire(v, depth + 1, seen)) }
    if (value instanceof Error) return { [TAG]: 'error', name: value.name, message: value.message }
    if (Array.isArray(value)) return value.map(v => toWire(v, depth + 1, seen))
    const out: Record<string, unknown> = {}
    for (const [k, v] of Object.entries(value)) {
      if (typeof v === 'function' || typeof v === 'symbol') continue
      out[k] = toWire(v, depth + 1, seen)
    }
    // an object that happens to have our tag as a key is wrapped, so it comes back as itself
    return TAG in out ? { [TAG]: 'obj', v: out } : out
  } finally {
    seen.delete(value)
  }
}

// Back from the wire. Anything that isn't a known tag is plain data; prototype keys are dropped
export function fromWire(value: unknown, depth = 0): unknown {
  if (depth > MAX_DEPTH) throw new Error('That value is nested too deeply.')
  if (value === null || typeof value !== 'object') return value
  if (Array.isArray(value)) return value.map(v => fromWire(v, depth + 1))
  const o = value as Record<string, unknown>
  if (typeof o[TAG] === 'string') {
    const t = o as Tagged
    switch (t[TAG]) {
      case 'undef': return undefined
      case 'date': return new Date(t.v === 'invalid' ? NaN : t.v)
      case 'num': return t.v === 'NaN' ? NaN : t.v === 'Infinity' ? Infinity : -Infinity
      case 'bigint': return /^-?\d{1,400}$/.test(t.v) ? BigInt(t.v) : undefined
      case 'bytes': return base64ToBytes(String(t.v))
      case 'map': return new Map((Array.isArray(t.v) ? t.v : []).map(e => Array.isArray(e) ? [fromWire(e[0], depth + 1), fromWire(e[1], depth + 1)] as [unknown, unknown] : [undefined, undefined]))
      case 'set': return new Set((Array.isArray(t.v) ? t.v : []).map(v => fromWire(v, depth + 1)))
      case 'error': { const e = new Error(String(t.message ?? '')); e.name = String(t.name ?? 'Error'); return e }
      case 'obj': return plain(t.v as Record<string, unknown>, depth)
    }
  }
  return plain(o, depth)
}

function plain(o: Record<string, unknown>, depth: number): Record<string, unknown> {
  const out: Record<string, unknown> = {}
  for (const [k, v] of Object.entries(o ?? {})) {
    if (k === '__proto__' || k === 'constructor' || k === 'prototype') continue
    out[k] = fromWire(v, depth + 1)
  }
  return out
}

// The request and event shapes (POST /api/invoke and /api/send, the event stream)
export interface InvokeRequest { channel: string; args: unknown[] }
export interface EventMessage { channel: string; args: unknown[] }

// Channel names the bridge accepts at all: what ipcMain uses, nothing else
export const CHANNEL_SHAPE = /^[A-Za-z0-9][A-Za-z0-9:._-]{0,159}$/
