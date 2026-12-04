// A WorldBox co-op invite is an ordinary Kestrel's Nest share code (shared/share/shareCode.ts):
// a bundle for the game `worldbox` with no mods and `extra.kind = 'coop'`. The extra carries
// the invite's secret (32 random bytes), the host's name and world, and where friends can
// reach the host (each address with its own port: a playit.gg tunnel's port isn't the local one).
// So the code works everywhere a share code does: the Join dialog, the setup guide, join links.
//
// Pure (window-safe). Everything in a code is untrusted: inviteFromBundle checks every field.

import { decodeShareCode, encodeShareCode, type ShareBundle } from '../../../../shared/share/shareCode'
import { codeFromPaste } from '../../../../shared/links'
import { cleanName } from './rules'

export const COOP_KIND = 'coop'
export const INVITE_VERSION = 1
export const KEY_BYTES = 32
export const MAX_ADDRS = 8

export type AddrKind = 'internet' | 'tailscale' | 'lan' | 'pc'
export interface InviteAddr { host: string; port: number; kind: AddrKind }

export interface CoopInvite {
  key: Uint8Array
  host: string
  world?: string
  addrs: InviteAddr[]
}

const B64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_'

export function toB64Url(bytes: Uint8Array): string {
  let out = ''
  for (let i = 0; i < bytes.length; i += 3) {
    const n = (bytes[i] << 16) | ((bytes[i + 1] ?? 0) << 8) | (bytes[i + 2] ?? 0)
    out += B64[(n >> 18) & 63] + B64[(n >> 12) & 63]
    if (i + 1 < bytes.length) out += B64[(n >> 6) & 63]
    if (i + 2 < bytes.length) out += B64[n & 63]
  }
  return out
}

export function fromB64Url(text: string): Uint8Array | null {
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

const IPV4 = /^(25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)(\.(25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)){3}$/
const HOSTNAME = /^(?=.{1,253}$)[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?(?:\.[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?)*$/
const IPV6 = /^[0-9A-Fa-f:]{2,39}$/

/** An address a friend may connect to: an IPv4 or IPv6 address, or a host name (a playit.gg tunnel). */
export function validHost(h: unknown): h is string {
  if (typeof h !== 'string' || !h || h.length > 253) return false
  if (IPV4.test(h)) return true
  if (h.includes(':')) return IPV6.test(h) && (h.match(/::/g) || []).length <= 1
  // a host name: letters in its last part (an all-digit "1.2.3" is a broken address, not a name)
  return HOSTNAME.test(h) && /[A-Za-z]/.test(h.split('.').pop() || '')
}

export const validPort = (p: unknown): p is number => typeof p === 'number' && Number.isInteger(p) && p >= 1 && p <= 65535
const KINDS: AddrKind[] = ['internet', 'tailscale', 'lan', 'pc']

/**
 * "host" or "host:port" as someone typed it (a playit.gg address, a forwarded port), checked.
 * Without a port, `fallbackPort` is used.
 */
export function parseAddress(text: string, fallbackPort: number): { host: string; port: number } | { error: string } {
  const t = text.trim().replace(/^[a-z]+:\/\//i, '').replace(/\/+$/, '')
  if (!t) return { error: 'Type the address your friends connect to.' }
  let host = t
  let port = fallbackPort
  const bracket = /^\[([^\]]+)\](?::(\d{1,5}))?$/.exec(t)
  if (bracket) { host = bracket[1]; if (bracket[2]) port = Number(bracket[2]) }
  else if ((t.match(/:/g) || []).length === 1) {
    const [h, p] = t.split(':')
    if (!/^\d{1,5}$/.test(p)) return { error: 'The port after the colon has to be a number.' }
    host = h; port = Number(p)
  }
  if (!validHost(host)) return { error: "That isn't an address. It looks like 12.34.56.78:27780 or name.example.gg:12345." }
  if (!validPort(port)) return { error: 'The port has to be between 1 and 65535.' }
  return { host: host.toLowerCase(), port }
}

/** The invite as a share bundle (encodeShareCode turns it into the code people paste). */
export function coopBundle(inv: CoopInvite): ShareBundle {
  if (inv.key.length !== KEY_BYTES) throw new Error('The invite secret must be 32 bytes.')
  const host = cleanName(inv.host, 'Host')
  return {
    v: 1,
    game: 'worldbox',
    title: `${host}'s world`,
    mods: [],
    extra: {
      kind: COOP_KIND,
      v: INVITE_VERSION,
      key: toB64Url(inv.key),
      host,
      ...(inv.world ? { world: cleanName(inv.world, '', 64) } : {}),
      addrs: inv.addrs.slice(0, MAX_ADDRS).map(a => [a.host, a.port, a.kind]),
    },
    createdAt: new Date().toISOString(),
  }
}

export function isCoopBundle(b: ShareBundle): boolean {
  const x = b.extra as { kind?: unknown } | undefined
  return !!x && typeof x === 'object' && x.kind === COOP_KIND
}

export type InviteResult = { ok: true; invite: CoopInvite } | { ok: false; error: string }

/** The invite in a co-op bundle, every field checked; an error a person can act on otherwise. */
export function inviteFromBundle(b: ShareBundle): InviteResult {
  if (b.game !== 'worldbox' || !isCoopBundle(b)) return { ok: false, error: "That isn't a WorldBox co-op invite." }
  const x = b.extra as Record<string, unknown>
  if (x.v !== INVITE_VERSION) return { ok: false, error: 'This invite was made by a newer version of the app. Update it, then try again.' }
  const key = typeof x.key === 'string' ? fromB64Url(x.key) : null
  if (!key || key.length !== KEY_BYTES) return { ok: false, error: 'The invite is damaged (its secret is missing). Ask for a new one.' }
  if (!Array.isArray(x.addrs) || x.addrs.length === 0 || x.addrs.length > MAX_ADDRS) return { ok: false, error: "The invite doesn't say where to find the host. Ask for a new one." }
  const addrs: InviteAddr[] = []
  for (const a of x.addrs as unknown[]) {
    if (!Array.isArray(a) || !validHost(a[0]) || !validPort(a[1])) return { ok: false, error: 'An address in the invite is broken. Ask for a new one.' }
    addrs.push({ host: a[0], port: a[1], kind: KINDS.includes(a[2] as AddrKind) ? a[2] as AddrKind : 'internet' })
  }
  if (x.world !== undefined && typeof x.world !== 'string') return { ok: false, error: 'The invite is damaged.' }
  return {
    ok: true,
    invite: { key, host: cleanName(x.host, 'Host'), ...(typeof x.world === 'string' && x.world.trim() ? { world: cleanName(x.world, '', 64) } : {}), addrs },
  }
}

/** What the Join dialog says about an invite, before anything happens. */
export function describeInvite(inv: CoopInvite): string[] {
  const where = (k: AddrKind) => inv.addrs.some(a => a.kind === k)
  const ways = [where('lan') && 'on their home network', where('tailscale') && 'over Tailscale', where('internet') && 'over the internet', where('pc') && 'on their own PC only'].filter(Boolean)
  return [
    `Join ${inv.host}'s WorldBox world${inv.world ? ` "${inv.world}"` : ''} and play god together.`,
    "Nothing is installed: you see their world here and your powers happen in their game.",
    `Reachable ${ways.join(', ') || 'somewhere'}.`,
  ]
}

/** The invite as a Kestrel's Nest share code (what the host sends). */
export const inviteCode = (inv: CoopInvite): Promise<string> => encodeShareCode(coopBundle(inv))

/**
 * What someone pasted (a code, a join link, the website's join link) as an invite, or a reason
 * in plain words it can't be used.
 */
export async function inviteFromCode(text: string): Promise<{ ok: true; invite: CoopInvite; code: string } | { ok: false; error: string }> {
  const code = codeFromPaste(String(text ?? ''))
  if (!code) return { ok: false, error: 'Paste the code your friend sent.' }
  const d = await decodeShareCode(code)
  if (!d.ok) return { ok: false, error: d.error }
  if (!isCoopBundle(d.bundle)) return { ok: false, error: "That's a share code for mods, not a co-op invite. Use \"Join a friend\" in the sidebar for it." }
  const r = inviteFromBundle(d.bundle)
  return r.ok ? { ok: true, invite: r.invite, code } : r
}
