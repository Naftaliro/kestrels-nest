// The checks every request to the headless server goes through before anything else
// (docs/HEADLESS.md "Auth and threat model"):
//   Host    only the names this server answers to (127.0.0.1, localhost, [::1], and with --lan
//           the machine's own addresses and host names, plus --allow-host ones). A web page on
//           evil.example that points its DNS at this machine (DNS rebinding) sends
//           Host: evil.example and is refused.
//   Origin  a request that changes anything comes from this server's own page: Origin is
//           exactly scheme://host of the request, Sec-Fetch-Site (when the browser sends it)
//           is same-origin. Cross-site forms and fetches (CSRF) are refused before any cookie
//           is looked at. Reads (the event stream) refuse a foreign Origin too.
// No Electron and no Node in here.

export interface HostOptions {
  port: number
  // addresses this machine has (with --lan) and names it goes by
  addresses: string[]
  hostnames: string[]
  // loopback names are always fine; LAN ones only when listening on the LAN
  lan: boolean
}

function hostKey(host: string, port: number): string {
  const h = host.trim().toLowerCase()
  // IPv6 literals go in brackets in a Host header
  const bracketed = h.includes(':') && !h.startsWith('[') ? `[${h}]` : h
  return `${bracketed}:${port}`
}

export function allowedHosts(o: HostOptions): Set<string> {
  const out = new Set<string>()
  for (const h of ['127.0.0.1', 'localhost', '::1']) out.add(hostKey(h, o.port))
  if (o.lan) {
    for (const a of o.addresses) if (a) out.add(hostKey(a.replace(/%.*$/, ''), o.port))
    for (const n of o.hostnames) {
      if (!/^[a-z0-9.-]{1,253}$/i.test(n)) continue
      out.add(hostKey(n, o.port))
    }
  }
  return out
}

// null when the Host header names this server, else why not
export function hostProblem(hostHeader: string | undefined, allowed: Set<string>): string | null {
  if (!hostHeader) return 'no Host header'
  const h = hostHeader.trim().toLowerCase()
  if (h.length > 300 || /[\s/\\@]/.test(h)) return 'bad Host header'
  return allowed.has(h) ? null : `unknown Host "${h.slice(0, 80)}"`
}

export interface OriginInput {
  method: string
  scheme: 'http' | 'https'
  host: string
  origin?: string
  secFetchSite?: string
}

// null when the request may go on. Unsafe methods need their Origin; reads only refuse a
// foreign one (a browser sends no Origin on a plain same-origin GET)
export function originProblem(r: OriginInput): string | null {
  const own = `${r.scheme}://${r.host.toLowerCase()}`
  const unsafe = !['GET', 'HEAD'].includes(r.method.toUpperCase())
  const site = (r.secFetchSite || '').toLowerCase()
  if (unsafe) {
    if (!r.origin) return 'no Origin header'
    if (r.origin.toLowerCase() !== own) return `foreign Origin "${r.origin.slice(0, 80)}"`
    if (site && site !== 'same-origin') return `Sec-Fetch-Site ${site}`
    return null
  }
  if (r.origin && r.origin.toLowerCase() !== own) return `foreign Origin "${r.origin.slice(0, 80)}"`
  if (site && site !== 'same-origin' && site !== 'none') return `Sec-Fetch-Site ${site}`
  return null
}

// Headers on every answer: no framing (clickjacking), no sniffing, no referrer, no caching of
// API answers, and the page can't be opened by another site's window
export const SECURITY_HEADERS: Record<string, string> = {
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'DENY',
  'Referrer-Policy': 'no-referrer',
  'Cross-Origin-Opener-Policy': 'same-origin',
  'Cross-Origin-Resource-Policy': 'same-origin',
  'Permissions-Policy': 'camera=(), microphone=(), geolocation=(), usb=(), serial=(), hid=()',
}
