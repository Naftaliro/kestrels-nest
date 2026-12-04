// The desktop app as a client of a headless host (docs/HEADLESS.md section 6): the pure parts,
// shared by the main process (core/main/remote/client*.ts) and the window (core/ui/remote/).
//   - what the user typed as a host's address -> scheme, host, port (plain http only for this
//     computer itself: loopback)
//   - certificate fingerprints: the one form (AA:BB:...), and the pinning decision the host's
//     window session makes for every TLS connection
//   - the session partition each host's window gets (one per host and pinned certificate)
//   - what the window is told about a host (never its key)
// No Node, no Electron: the window bundle imports this (core/ui/windowBundle.test.ts).

export const DEFAULT_REMOTE_PORT = 7979

export type RemoteScheme = 'http' | 'https'

export interface HostAddress {
  // null: the user didn't type one (https, or for this computer: whichever the host speaks)
  scheme: RemoteScheme | null
  // lower case; an IPv6 address without its brackets
  host: string
  port: number
}

export type AddressResult = { ok: true; address: HostAddress } | { ok: false; error: string }

// no leading zeros: URL parsers read 010 as octal
const IPV4 = /^(0|[1-9]\d{0,2})\.(0|[1-9]\d{0,2})\.(0|[1-9]\d{0,2})\.(0|[1-9]\d{0,2})$/
const LABEL = /^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?$/
// a name whose last part is a number is an IP address to a URL parser (1.2.3, 0x7f.1)
const NUMERIC_LABEL = /^(0x[0-9a-f]*|\d+)$/

function ipv4(host: string): number[] | null {
  const m = IPV4.exec(host)
  if (!m) return null
  const parts = m.slice(1).map(Number)
  return parts.every(n => n <= 255) ? parts : null
}

// The WHATWG URL parser knows IPv6 (and is in both the window and Node): its canonical form
function ipv6(host: string): string | null {
  if (!host.includes(':') || !/^[0-9a-f:.]+$/i.test(host)) return null
  try { return new URL(`http://[${host}]/`).hostname.replace(/^\[|\]$/g, '') } catch { return null }
}

export function isLoopbackHost(host: string): boolean {
  const h = host.toLowerCase().replace(/^\[|\]$/g, '')
  if (h === 'localhost') return true
  const v4 = ipv4(h)
  if (v4) return v4[0] === 127
  return ipv6(h) === '::1'
}

// "box", "box:7979", "https://box:7979", "http://127.0.0.1:7979", "[::1]:7979", "https://[fd7a::1]"
export function parseHostAddress(input: unknown): AddressResult {
  const raw = typeof input === 'string' ? input.trim() : ''
  if (!raw) return { ok: false, error: 'Type the host\'s address, like https://my-server:7979.' }
  if (raw.length > 300 || /\s/.test(raw)) return { ok: false, error: 'That doesn\'t look like an address.' }
  let rest = raw
  let scheme: RemoteScheme | null = null
  const m = /^([a-z][a-z0-9+.-]*):\/\//i.exec(raw)
  if (m) {
    const s = m[1].toLowerCase()
    if (s !== 'http' && s !== 'https') return { ok: false, error: 'Use an address that starts with https:// (or http:// on this computer).' }
    scheme = s
    rest = raw.slice(m[0].length)
  }
  const cut = rest.search(/[/?#]/)
  const authority = cut < 0 ? rest : rest.slice(0, cut)
  const tail = cut < 0 ? '' : rest.slice(cut)
  if (tail && tail !== '/') return { ok: false, error: 'Just the address and port, without a page after it (like https://my-server:7979).' }
  if (authority.includes('@')) return { ok: false, error: 'Leave out any user name or password: the app pairs with a code instead.' }

  let hostPart: string
  let portPart: string | null = null
  if (authority.startsWith('[')) {
    const end = authority.indexOf(']')
    if (end < 0) return { ok: false, error: 'That address is missing a "]".' }
    hostPart = authority.slice(1, end)
    const after = authority.slice(end + 1)
    if (after) {
      if (!after.startsWith(':')) return { ok: false, error: 'That doesn\'t look like an address.' }
      portPart = after.slice(1)
    }
    const v6 = ipv6(hostPart)
    if (!v6) return { ok: false, error: 'That IPv6 address isn\'t valid.' }
    hostPart = v6
  } else {
    const colons = authority.split(':').length - 1
    if (colons > 1) {
      // a bare IPv6 address: fine without a port
      const v6 = ipv6(authority)
      if (!v6) return { ok: false, error: 'Put an IPv6 address in brackets, like [fd7a::1]:7979.' }
      hostPart = v6
    } else {
      const i = authority.indexOf(':')
      hostPart = (i < 0 ? authority : authority.slice(0, i)).toLowerCase()
      if (i >= 0) portPart = authority.slice(i + 1)
    }
  }

  if (portPart !== null && !/^\d{1,5}$/.test(portPart)) return { ok: false, error: 'The port is a number, like 7979.' }
  const port = portPart === null ? DEFAULT_REMOTE_PORT : Number(portPart)
  if (port < 1 || port > 65535) return { ok: false, error: 'The port is a number from 1 to 65535.' }

  if (!hostPart.includes(':')) {
    const name = hostPart.replace(/\.$/, '')
    const labels = name.split('.')
    if (NUMERIC_LABEL.test(labels[labels.length - 1])) {
      if (!ipv4(name)) return { ok: false, error: 'That IP address isn\'t valid.' }
    } else if (!name || name.length > 253 || !labels.every(l => LABEL.test(l))) {
      return { ok: false, error: 'That name has characters an address can\'t have.' }
    }
    hostPart = name
  }
  if (hostPart === '0.0.0.0' || hostPart === '::' || hostPart === '255.255.255.255') return { ok: false, error: 'That\'s not an address you can connect to. Use the host\'s own address.' }
  if (scheme === 'http' && !isLoopbackHost(hostPart)) {
    return { ok: false, error: 'Plain http:// only works on this computer (127.0.0.1). A host on the network uses https:// (start it with --lan).' }
  }
  return { ok: true, address: { scheme, host: hostPart, port } }
}

export function hostForUrl(host: string): string {
  return host.includes(':') ? `[${host}]` : host
}

export function originOf(a: { host: string; port: number }, scheme: RemoteScheme): string {
  return `${scheme}://${hostForUrl(a.host)}:${a.port}`
}

// A stored or typed origin back into its parts. Null unless it's exactly scheme://host:port as
// originOf() writes it (and http only for this computer)
export function parseOrigin(origin: unknown): { scheme: RemoteScheme; host: string; port: number } | null {
  if (typeof origin !== 'string' || !/^https?:\/\//.test(origin)) return null
  const r = parseHostAddress(origin)
  if (!r.ok || !r.address.scheme) return null
  const back = originOf(r.address, r.address.scheme)
  return back === origin ? { scheme: r.address.scheme, host: r.address.host, port: r.address.port } : null
}

// ── certificate fingerprints ────────────────────────────────────────────────

// SHA-256 of the certificate, as the host prints it: 32 bytes in upper-case hex with colons.
// Spaces, dashes, lower case and missing colons in what was pasted don't matter
export function normalizeFingerprint(input: unknown): string | null {
  if (typeof input !== 'string') return null
  const hex = input.replace(/[\s:-]/g, '').toUpperCase()
  if (!/^[0-9A-F]{64}$/.test(hex)) return null
  return hex.match(/../g)!.join(':')
}

// The question the host window's session asks for every certificate it's shown (Electron's
// setCertificateVerifyProc): only this host's name, and only the one certificate the user
// checked when pairing. Not even "valid" certificates for it get through: a CA-signed one in
// between would be someone else. 'changed' is the same host showing another certificate
// (renewed, or someone in between): the app says so and never accepts it by itself.
export type PinVerdict = 'accept' | 'changed' | 'other-host'

export function pinDecision(o: { expectedHost: string; requestHost: string; pinned: string | null; presented: string | null }): PinVerdict {
  const strip = (h: string) => h.trim().toLowerCase().replace(/^\[|\]$/g, '').replace(/\.$/, '')
  if (strip(o.requestHost) !== strip(o.expectedHost)) return 'other-host'
  const pinned = normalizeFingerprint(o.pinned)
  const presented = normalizeFingerprint(o.presented)
  return pinned && presented && pinned === presented ? 'accept' : 'changed'
}

// ── sessions ────────────────────────────────────────────────────────────────

export const HOST_ID = /^h_[0-9a-f]{12}$/

// Each host's window has a session of its own, kept in memory only (no "persist:"): its
// cookie (the device key) is put in from the app's encrypted store each time and never lands
// on disk in a browser profile. A new pinned certificate is a new session too, so nothing the
// old one cached (connections, verified certificates) carries over.
export function partitionFor(hostId: string, pinned: string | null): string {
  if (!HOST_ID.test(hostId)) throw new Error('bad host id')
  const fp = normalizeFingerprint(pinned)
  return `kn-remote-${hostId}-${fp ? fp.replace(/:/g, '').slice(0, 16).toLowerCase() : 'http'}`
}

// The device cookie the host sets (core/main/remote/server.ts: __Host- needs HTTPS)
export function deviceCookieName(scheme: RemoteScheme): string {
  return scheme === 'https' ? '__Host-kn_device' : 'kn_device'
}

// ── the host's window ───────────────────────────────────────────────────────

// Where a host's window may go (will-navigate, redirects, window.open): its own origin only.
// The host's pairing page means the host no longer knows this PC ('pair': the app takes over,
// the key never gets typed into a page). Web links go to the user's browser, like the app's
// own window does; anything else (file:, data:, javascript:, another host) is blocked
export type NavVerdict = 'allow' | 'pair' | 'external' | 'block'

export function remoteNavigation(url: string, origin: string): NavVerdict {
  let u: URL
  let home: URL
  try { u = new URL(url); home = new URL(origin) } catch { return 'block' }
  if (u.origin === home.origin) {
    if (u.username || u.password) return 'block'
    return u.pathname === '/pair' ? 'pair' : 'allow'
  }
  return u.protocol === 'https:' || u.protocol === 'http:' ? 'external' : 'block'
}

// ── what the window sees ────────────────────────────────────────────────────

// online: answered and knows this PC. offline: nothing answered. removed: the host no longer
// knows this PC (revoked, or idle 90 days): pair again. cert-changed: the host showed another
// certificate than the one checked when pairing. busy: the host is making this PC wait (too
// many tries). problem: anything else (see message). checking: not asked yet
export type RemoteStatus = 'checking' | 'online' | 'offline' | 'removed' | 'cert-changed' | 'busy' | 'problem'

export interface RemoteHostView {
  id: string
  name: string
  origin: string
  https: boolean
  // pinned SHA-256 fingerprint (null for http on this computer)
  fingerprint: string | null
  // what this PC is called on the host
  deviceName: string
  pairedAt: number
  status: RemoteStatus
  // the certificate the host showed instead (status cert-changed)
  seenFingerprint?: string
  message?: string
  checkedAt?: number
  // its window is open
  open: boolean
}

export interface InspectResult {
  ok: true
  origin: string
  https: boolean
  // null for http
  fingerprint: string | null
  suggestedName: string
  // already in the list under this id
  existingId?: string
}

export interface PairInput {
  origin: string
  // the fingerprint the user was shown (and checked); required for https
  fingerprint: string | null
  code: string
  // this PC's name on the host
  deviceName?: string
  // the host's name in this app
  name?: string
  // pairing again: the host it replaces
  replaceId?: string
}

export type PairFailure = 'wrong-code' | 'locked' | 'no-code' | 'cert-changed' | 'offline' | 'problem'

export type PairResult = { ok: true; host: RemoteHostView } | { ok: false; reason: PairFailure; error: string }

export type OpenResult = { ok: true } | { ok: false; status: RemoteStatus; error: string }

export function cleanHostName(input: unknown, fallback = 'Host'): string {
  // eslint-disable-next-line no-control-regex
  const s = typeof input === 'string' ? input.replace(/[\u0000-\u001f\u007f<>"`]/g, '').trim().slice(0, 40) : ''
  return s || fallback
}

export function statusText(s: RemoteStatus): string {
  switch (s) {
    case 'online': return 'Online'
    case 'offline': return 'Offline'
    case 'removed': return 'Pair again'
    case 'cert-changed': return 'Certificate changed'
    case 'busy': return 'Wait a bit'
    case 'problem': return 'Problem'
    default: return 'Checking...'
  }
}

export function statusTone(s: RemoteStatus): 'success' | 'neutral' | 'warn' | 'danger' {
  return s === 'online' ? 'success' : s === 'cert-changed' ? 'danger' : s === 'removed' || s === 'busy' || s === 'problem' ? 'warn' : 'neutral'
}

// a status the user has to act on (pair again, check the certificate)
export function needsPairing(s: RemoteStatus): boolean {
  return s === 'removed' || s === 'cert-changed'
}
