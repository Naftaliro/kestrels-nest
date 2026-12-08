// "Join my exact setup": one code that gives a friend the same game, mods (with versions),
// client-side configs and server address. This generalizes Knox Launcher's server packs to
// every game. Pure web-platform code (CompressionStream, crypto.subtle), so the window, the
// main process and the tests all use the same functions.
//
// A code is  <prefix>.<payload>.<check>
//   prefix   BRAND.shareCodePrefix, which also says the format version
//   payload  the bundle as JSON, deflate-compressed, base64url
//   check    the first 12 hex digits of the payload's SHA-256, so a code that got cut off
//            or mistyped is caught before anything is read from it
//
// The check is about damage, not trust: anyone can make a code. Everything in a bundle is
// treated as untrusted input, checked here (shape, sizes, ids) and again by the game.

import { BRAND } from '../brand'
import type { ConfigValue } from '../config/schema'
import { normalizeShareServer } from './address'

export type ModSource = 'workshop' | 'thunderstore' | 'nexus' | 'modio' | 'curseforge' | 'local' | 'custom'
export type ModSide = 'client' | 'server' | 'both' | 'unknown'

export interface ShareMod {
  source: ModSource
  // workshop: the item id (digits); thunderstore: Namespace-Name; others: their own id
  id: string
  version?: string
  side: ModSide
  name?: string
}

export interface ShareServer {
  address: string
  port?: number
  // only when the host chose to share it
  password?: string
}

export interface ShareBundle {
  v: 1
  game: string
  gameVersion?: string
  // what the host called the setup ("Friday night server")
  title?: string
  mods: ShareMod[]
  // per config file id: the client-safe values (shareableValues in the schema engine)
  configs?: Record<string, Record<string, ConfigValue>>
  server?: ShareServer
  // game-specific extras the game's own share provider checks (PZ: load order, map order,
  // the Knox server pack it came from)
  extra?: unknown
  createdAt?: string
}

export const SHARE_LIMITS = {
  // a code is pasted or opened from a file; a huge one is a mistake or an attack
  maxCodeChars: 512 * 1024,
  maxJsonBytes: 2 * 1024 * 1024,
  maxMods: 2000,
  maxString: 2000,
}

const SOURCES: ModSource[] = ['workshop', 'thunderstore', 'nexus', 'modio', 'curseforge', 'local', 'custom']
const SIDES: ModSide[] = ['client', 'server', 'both', 'unknown']

// ── base64url and hashing ────────────────────────────────────────────────────

const B64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_'

function toBase64Url(bytes: Uint8Array): string {
  let out = ''
  for (let i = 0; i < bytes.length; i += 3) {
    const n = (bytes[i] << 16) | ((bytes[i + 1] ?? 0) << 8) | (bytes[i + 2] ?? 0)
    out += B64[(n >> 18) & 63] + B64[(n >> 12) & 63]
    if (i + 1 < bytes.length) out += B64[(n >> 6) & 63]
    if (i + 2 < bytes.length) out += B64[n & 63]
  }
  return out
}

function fromBase64Url(text: string): Uint8Array | null {
  if (!/^[A-Za-z0-9_-]*$/.test(text) || text.length % 4 === 1) return null
  const out = new Uint8Array(Math.floor((text.length * 3) / 4))
  let o = 0
  for (let i = 0; i < text.length; i += 4) {
    const c = [0, 1, 2, 3].map(k => (i + k < text.length ? B64.indexOf(text[i + k]) : 0))
    const n = (c[0] << 18) | (c[1] << 12) | (c[2] << 6) | c[3]
    out[o++] = (n >> 16) & 255
    if (i + 2 < text.length) out[o++] = (n >> 8) & 255
    if (i + 3 < text.length) out[o++] = n & 255
  }
  return out.subarray(0, o)
}

async function sha256Hex(bytes: Uint8Array): Promise<string> {
  const digest = await globalThis.crypto.subtle.digest('SHA-256', bytes as BufferSource)
  return [...new Uint8Array(digest)].map(b => b.toString(16).padStart(2, '0')).join('')
}

async function pipeThrough(bytes: Uint8Array, stream: CompressionStream | DecompressionStream, limit: number): Promise<Uint8Array> {
  const reader = new Blob([bytes as BlobPart]).stream().pipeThrough(stream).getReader()
  const chunks: Uint8Array[] = []
  let total = 0
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    total += value.length
    // a small code that unpacks to gigabytes (a zip bomb) stops here
    if (total > limit) { await reader.cancel(); throw new Error('too big') }
    chunks.push(value)
  }
  const out = new Uint8Array(total)
  let o = 0
  for (const c of chunks) { out.set(c, o); o += c.length }
  return out
}

// ── checking a bundle ────────────────────────────────────────────────────────

const isStr = (v: unknown, max = SHARE_LIMITS.maxString): v is string => typeof v === 'string' && v.length <= max
const GAME_ID = /^[a-z0-9][a-z0-9-]{0,31}$/

// An id as its source spells them. Workshop ids are digits only: they end up on SteamCMD's
// command line (Knox's rule, see shared/steam/workshopItem.ts)
export function validModId(source: ModSource, id: string): boolean {
  switch (source) {
    case 'workshop': return /^\d{1,20}$/.test(id)
    case 'thunderstore': return /^[A-Za-z0-9_]+-[A-Za-z0-9_]+$/.test(id) && id.length <= 200
    case 'nexus':
    case 'modio':
    case 'curseforge': return /^[A-Za-z0-9_-]{1,64}$/.test(id)
    case 'local':
    case 'custom': return /^[A-Za-z0-9 ._+-]{1,128}$/.test(id) && !id.includes('..')
  }
}

// What's wrong with a bundle, null when it can be used. Unknown top-level fields are dropped
// by cleanBundle, not refused, so a newer app's code still opens in an older one
export function bundleProblem(b: unknown): string | null {
  if (!b || typeof b !== 'object') return "It isn't a share code."
  const x = b as Record<string, unknown>
  if (x.v !== 1) return 'This code was made by a newer version of the app.'
  if (!isStr(x.game) || !GAME_ID.test(x.game)) return "The code doesn't say which game it's for."
  if (x.gameVersion !== undefined && !isStr(x.gameVersion, 64)) return 'The game version in the code is broken.'
  if (x.title !== undefined && !isStr(x.title, 200)) return 'The name in the code is too long.'
  if (!Array.isArray(x.mods)) return 'The code has no mod list.'
  if (x.mods.length > SHARE_LIMITS.maxMods) return 'The code lists too many mods.'
  for (const m of x.mods as unknown[]) {
    const mod = m as Record<string, unknown>
    if (!mod || typeof mod !== 'object') return 'A mod in the code is broken.'
    if (!SOURCES.includes(mod.source as ModSource)) return 'A mod in the code comes from a source the app doesn\'t know.'
    if (!isStr(mod.id, 200) || !validModId(mod.source as ModSource, mod.id)) return `A mod id in the code isn't valid (${String(mod.id).slice(0, 40)}).`
    if (!SIDES.includes(mod.side as ModSide)) return 'A mod in the code has no side.'
    if (mod.version !== undefined && !isStr(mod.version, 64)) return 'A mod version in the code is broken.'
    if (mod.name !== undefined && !isStr(mod.name, 300)) return 'A mod name in the code is too long.'
  }
  if (x.server !== undefined) {
    const s = x.server as Record<string, unknown>
    if (!s || typeof s !== 'object' || !isStr(s.address, 255) || !/^[A-Za-z0-9.:\[\]-]+$/.test(s.address)) return 'The server address in the code is broken.'
    if (s.port !== undefined && !(Number.isInteger(s.port) && (s.port as number) >= 1 && (s.port as number) <= 65535)) return 'The server port in the code is broken.'
    if (s.password !== undefined && !isStr(s.password, 200)) return 'The server password in the code is broken.'
  }
  if (x.configs !== undefined) {
    if (!x.configs || typeof x.configs !== 'object' || Array.isArray(x.configs)) return 'The settings in the code are broken.'
    for (const [file, values] of Object.entries(x.configs as Record<string, unknown>)) {
      if (!/^[A-Za-z0-9_.-]{1,64}$/.test(file) || !values || typeof values !== 'object' || Array.isArray(values)) return 'The settings in the code are broken.'
      for (const [k, v] of Object.entries(values as Record<string, unknown>)) {
        if (k.length > 200) return 'A setting name in the code is too long.'
        // a name or value with a line break, '=' or brackets could add lines or whole sections
        // to the friend's config file
        if (!SETTING_KEY.test(k)) return 'A setting name in the code is broken.'
        const plain = (s: unknown) => isStr(s) && !CONTROL_CHARS.test(s as string)
        const ok = typeof v === 'boolean' || (typeof v === 'number' && Number.isFinite(v)) || plain(v) || (Array.isArray(v) && v.every(i => plain(i)))
        if (!ok) return `The setting ${k} in the code is broken.`
      }
    }
  }
  return null
}

// a setting's name in a code: no control characters, '=', '[', ']', '#' or ';'
export const SETTING_KEY = /^[^\u0000-\u001f\u007f=[\]#;]{1,200}$/
const CONTROL_CHARS = /[\u0000-\u001f\u007f]/

// Only the fields this version knows
// (a pasted "host:port" address becomes the host and that port: a tunnel's port isn't the
// server's, see address.ts)
export function cleanBundle(b: ShareBundle): ShareBundle {
  const server = b.server !== undefined ? normalizeShareServer(b.server) : undefined
  return {
    v: 1,
    game: b.game,
    ...(b.gameVersion !== undefined ? { gameVersion: b.gameVersion } : {}),
    ...(b.title !== undefined ? { title: b.title } : {}),
    mods: b.mods.map(m => ({ source: m.source, id: m.id, side: m.side, ...(m.version !== undefined ? { version: m.version } : {}), ...(m.name !== undefined ? { name: m.name } : {}) })),
    ...(b.configs !== undefined ? { configs: b.configs } : {}),
    ...(server !== undefined ? { server: { address: server.address, ...(server.port !== undefined ? { port: server.port } : {}), ...(server.password !== undefined ? { password: server.password } : {}) } } : {}),
    ...(b.extra !== undefined ? { extra: b.extra } : {}),
    ...(b.createdAt !== undefined ? { createdAt: b.createdAt } : {}),
  }
}

// ── encode / decode ──────────────────────────────────────────────────────────

export async function encodeShareCode(bundle: ShareBundle): Promise<string> {
  const problem = bundleProblem(bundle)
  if (problem) throw new Error(problem)
  const json = new TextEncoder().encode(JSON.stringify(cleanBundle(bundle)))
  if (json.length > SHARE_LIMITS.maxJsonBytes) throw new Error('That setup is too big for a share code.')
  const packed = await pipeThrough(json, new CompressionStream('deflate-raw'), SHARE_LIMITS.maxJsonBytes)
  const payload = toBase64Url(packed)
  const check = (await sha256Hex(new TextEncoder().encode(payload))).slice(0, 12)
  return `${BRAND.shareCodePrefix}.${payload}.${check}`
}

export type DecodeResult = { ok: true; bundle: ShareBundle } | { ok: false; error: string }

export async function decodeShareCode(text: unknown): Promise<DecodeResult> {
  if (typeof text !== 'string') return { ok: false, error: "That isn't a share code." }
  // pasted from chat: spaces and line breaks get in
  const code = text.replace(/\s+/g, '')
  if (code.length > SHARE_LIMITS.maxCodeChars) return { ok: false, error: 'That code is too long.' }
  const parts = code.split('.')
  if (parts.length !== 3 || parts[0] !== BRAND.shareCodePrefix) return { ok: false, error: `Share codes start with ${BRAND.shareCodePrefix}. and have two dots in them.` }
  const [, payload, check] = parts
  if ((await sha256Hex(new TextEncoder().encode(payload))).slice(0, 12) !== check.toLowerCase()) {
    return { ok: false, error: 'The code is damaged or incomplete.' }
  }
  const packed = fromBase64Url(payload)
  if (!packed) return { ok: false, error: 'The code is damaged.' }
  let bundle: unknown
  try {
    const json = await pipeThrough(packed, new DecompressionStream('deflate-raw'), SHARE_LIMITS.maxJsonBytes)
    bundle = JSON.parse(new TextDecoder().decode(json))
  } catch {
    return { ok: false, error: 'The code is damaged.' }
  }
  const problem = bundleProblem(bundle)
  if (problem) return { ok: false, error: problem }
  return { ok: true, bundle: cleanBundle(bundle as ShareBundle) }
}

// What a bundle would change, in words, for the "Use this setup?" screen
export function describeBundle(b: ShareBundle, gameName: string): string[] {
  const lines = [`${gameName}${b.gameVersion ? ` ${b.gameVersion}` : ''}`]
  const bySide = (s: ModSide) => b.mods.filter(m => m.side === s).length
  if (b.mods.length) lines.push(`${b.mods.length} mod${b.mods.length === 1 ? '' : 's'} (${bySide('client') + bySide('both')} for players, ${bySide('server')} server only, ${bySide('unknown')} unknown)`)
  else lines.push('No mods')
  const settings = Object.values(b.configs || {}).reduce((n, v) => n + Object.keys(v).length, 0)
  if (settings) lines.push(`${settings} setting${settings === 1 ? '' : 's'}`)
  if (b.server) lines.push(`Server ${b.server.address}${b.server.port ? `:${b.server.port}` : ''}${b.server.password ? ' (password included)' : ''}`)
  return lines
}
