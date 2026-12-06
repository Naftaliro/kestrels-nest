// Co-op rules every side shares (pure, window-safe): what a guest may do, names and chat
// cleaned, rate limits, and the size limits the listener enforces. Rebuilt from WorldBox
// Studio's coopCore.ts (1.2.3); the numbers are explained in docs/WORLDBOX.md, "Co-op".

export type GuestLevel = 'watch' | 'build' | 'all'

export const LEVELS: { id: GuestLevel; label: string; about: string }[] = [
  { id: 'watch', label: 'Watch', about: "Sees the world, can't change it." },
  { id: 'build', label: 'Build', about: "Creatures, terrain, blessings and other powers that don't hurt." },
  { id: 'all', label: 'Everything', about: 'Every power, disasters and bombs too, and pausing the world.' },
]

export const isLevel = (v: unknown): v is GuestLevel => v === 'watch' || v === 'build' || v === 'all'

// A god power as the CoopHost mod lists it (PowerCatalog.cs)
export interface PowerInfo { id: string; name: string; icon: string; hold: boolean; interval: number; sizes: boolean; harm: boolean; kind: string }
export interface Catalog { tabs: { id: string; name: string; powers: PowerInfo[] }[]; brushes: number[] }

// Powers the CoopHost mod (1.2.3) lists as harmless although they blow things up or wreck
// buildings (its guess goes by words in the id and misses these). Found in the game check of
// 2026-12-04 (docs/WORLDBOX.md, check 10). We count them as harmful ourselves, so a guest at
// Build can't use them whatever the mod says.
const ALSO_HARMFUL = ['tnt', 'grenade', 'landmine', 'crabzilla', 'demolish']

/** Harmful by the mod's flag (missing counts as harmful) or by our own list. */
export function isHarmful(id: string, modSays: unknown): boolean {
  return modSays !== false || ALSO_HARMFUL.some(w => id.includes(w))
}

export function mayUse(level: GuestLevel, power: PowerInfo | undefined): boolean {
  if (!power || level === 'watch') return false
  return level === 'all' || !power.harm
}

export const LIMITS = {
  // the host side of the listener
  maxGuests: 8,
  // connections that haven't proved they have the code yet
  maxPending: 16,
  // a guest's own messages are small: a power on a tile, a cursor, a chat line
  guestFrame: 16 * 1024,
  // what the host sends a guest (the power list with icons, the whole map picture)
  hostFrame: 32 * 1024 * 1024,
  // a deflated message or map update never unpacks to more than this
  inflate: 64 * 1024 * 1024,
  // the largest world side we accept (WorldBox's biggest map is far smaller)
  mapSide: 4096,
  handshakeMs: 5000,
  joinMs: 5000,
  // a guest that stops reading is dropped before its queue eats the host's memory
  maxBacklog: 32 * 1024 * 1024,
  name: 24,
  chat: 300,
  brush: 50,
} as const

// per guest: powers 30 a second (bursts of 60), cursor 15, chat 1 (bursts of 5), any message
// 120 (bursts of 240; past that the guest is dropped), a full resend of the world every 5 s
export const RATES = {
  acts: [30, 60],
  cursors: [15, 30],
  chats: [1, 5],
  messages: [120, 240],
  resync: [0.2, 1],
  // per address, before the code is checked: 6 tries, then one every 5 s
  connects: [0.2, 6],
} as const

/** Token bucket: `rate` per second, bursts up to `burst`. */
export class RateLimit {
  private tokens: number
  private last: number
  constructor(private rate: number, private burst: number, now = Date.now()) { this.tokens = burst; this.last = now }
  take(now = Date.now()): boolean {
    this.tokens = Math.min(this.burst, this.tokens + (Math.max(0, now - this.last) / 1000) * this.rate)
    this.last = now
    if (this.tokens < 1) return false
    this.tokens -= 1
    return true
  }
  /** Full again (nothing taken for long enough): the bucket can be forgotten. */
  idle(now = Date.now()): boolean {
    return this.tokens + (Math.max(0, now - this.last) / 1000) * this.rate >= this.burst
  }
}

const CONTROL = /[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u202a-\u202e\u2066-\u2069]/g

/** A display name: no control or direction characters, no angle brackets, 24 at most. */
export function cleanName(s: unknown, fallback = 'Guest', max: number = LIMITS.name): string {
  const t = typeof s === 'string' ? s : ''
  const out = [...t.replace(CONTROL, '')].filter(c => c !== '<' && c !== '>').join('').trim()
  return [...out].slice(0, max).join('').trim() || fallback
}

/** A chat line: one line, 300 characters at most; empty when there's nothing left. */
export function cleanChat(s: unknown): string {
  const t = typeof s === 'string' ? s.slice(0, LIMITS.chat * 4) : ''
  return [...t.replace(CONTROL, ' ')].slice(0, LIMITS.chat).join('').trim()
}

/** A sequence number a guest picked: echoed back through the game, so only a small integer. */
export function cleanSeq(v: unknown): number {
  return typeof v === 'number' && Number.isInteger(v) && v >= 0 && v <= 0x7fffffff ? v : 0
}

/** An activity line in the co-op chat, after the name: "used Rain", "paused the world". */
export function activityWords(l: { text: string; pause?: boolean }): string {
  if (l.pause === true) return 'paused the world'
  if (l.pause === false) return 'resumed the world'
  return `used ${l.text}`
}

/** The host's chat colour; no guest gets it, so nobody's chat can pass for the host's */
export const HOST_COLOR = '#cba6f7'
export const GUEST_COLORS = ['#f5c2e7', '#89dceb', '#a6e3a1', '#fab387', '#f9e2af', '#eba0ac', '#94e2d5', '#f38ba8']

/**
 * A guest's name as shown to everyone: the name they asked for, numbered when the host or
 * another guest already has it ("Alex (2)"), compared without case or surrounding spaces. Looks
 * only: what a guest may do comes from its own connection and level, never from its name.
 */
export function uniqueName(wanted: string, taken: readonly string[], max: number = LIMITS.name): string {
  const key = (s: string) => s.trim().toLowerCase()
  const used = new Set(taken.map(key))
  if (!used.has(key(wanted))) return wanted
  for (let n = 2; ; n++) {
    const tail = ` (${n})`
    const name = [...wanted].slice(0, Math.max(1, max - tail.length)).join('').trim() + tail
    if (!used.has(key(name))) return name
  }
}

const POWER_ID = /^[A-Za-z0-9_.:-]{1,80}$/
const BASE64 = /^[A-Za-z0-9+/]*={0,2}$/

/**
 * The power list as a guest gets it from a host: only the fields the screens use, ids and names
 * cut to size, icons only when they are plain base64 PNG data. A host is a friend, but what it
 * sends still goes on screen.
 */
export function cleanCatalog(raw: unknown): Catalog | null {
  if (!raw || typeof raw !== 'object') return null
  const r = raw as { tabs?: unknown; brushes?: unknown }
  const tabs: Catalog['tabs'] = []
  let total = 0
  for (const t of Array.isArray(r.tabs) ? r.tabs.slice(0, 64) : []) {
    if (!t || typeof t !== 'object') continue
    const tab = t as { id?: unknown; name?: unknown; powers?: unknown }
    const powers: PowerInfo[] = []
    for (const p of Array.isArray(tab.powers) ? tab.powers : []) {
      if (total >= 2000) break
      const x = (p && typeof p === 'object' ? p : {}) as Record<string, unknown>
      if (typeof x.id !== 'string' || !POWER_ID.test(x.id)) continue
      const icon = typeof x.icon === 'string' && x.icon.length <= 96 * 1024 && BASE64.test(x.icon) ? x.icon : ''
      powers.push({
        id: x.id, name: cleanName(x.name, x.id, 64), icon, hold: x.hold === true,
        interval: typeof x.interval === 'number' && Number.isFinite(x.interval) ? Math.max(0, Math.min(10, x.interval)) : 0,
        sizes: x.sizes === true, harm: isHarmful(x.id, x.harm), kind: typeof x.kind === 'string' ? x.kind.slice(0, 64) : '',
      })
      total++
    }
    tabs.push({ id: typeof tab.id === 'string' ? tab.id.slice(0, 64) : `tab${tabs.length}`, name: cleanName(tab.name, 'Powers', 40), powers })
  }
  const brushes = (Array.isArray(r.brushes) ? r.brushes : []).filter((b): b is number => Number.isInteger(b) && b >= 0 && b <= LIMITS.brush).slice(0, 32)
  return { tabs, brushes }
}
