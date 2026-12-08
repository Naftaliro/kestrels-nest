// The address friends join at, as the host typed or pasted it: a public IP, a domain, or a
// tunnel's address (playit.gg and others give "name.at.ply.gg:12345", whose port is the
// tunnel's, not the server's). Pure.

export interface HostPort { host: string; port?: number }

const HOST = /^[A-Za-z0-9.-]{1,253}$/

/**
 * Splits "host:port" (and "[v6]:port"). A bare IPv6 address stays whole. null when it isn't an
 * address at all (spaces, a URL with a path, a bad port).
 */
export function splitHostPort(raw: string): HostPort | null {
  let s = raw.trim()
  // people paste links: "https://name.example:1234/" -> name.example:1234
  s = s.replace(/^[a-z][a-z0-9+.-]*:\/\//i, '').replace(/\/+$/, '')
  if (!s || /[\s/@?#]/.test(s)) return null
  const v6 = s.match(/^\[([0-9A-Fa-f:.]+)\](?::(\d{1,5}))?$/)
  if (v6) return withPort(`[${v6[1]}]`, v6[2])
  if ((s.match(/:/g) || []).length > 1) return /^[0-9A-Fa-f:.]+$/.test(s) ? { host: s } : null
  const [host, port] = s.split(':')
  if (!HOST.test(host) || host.startsWith('.') || host.endsWith('-')) return null
  return withPort(host, port)
}

function withPort(host: string, port: string | undefined): HostPort | null {
  if (port === undefined) return { host }
  const n = Number(port)
  return Number.isInteger(n) && n >= 1 && n <= 65535 ? { host, port: n } : null
}

/** A share code's server part with the port taken out of the address, when the address had one. */
export function normalizeShareServer<T extends { address: string; port?: number }>(server: T): T {
  const hp = splitHostPort(server.address)
  if (!hp || hp.port === undefined) return server
  return { ...server, address: hp.host, port: hp.port }
}
