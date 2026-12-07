// Asking the router (UPnP) whether a game's port is open, and spotting CGNAT. Generic: any
// game's server port can be checked. Moved from Knox Launcher's network.ts as it was.
// Also, only when a person turns it on for something they host (WorldBox co-op): asking the
// router to forward one TCP port for a while (openTcpPort), and to stop again (closeTcpPort).
// The router is only ever reached on a home-network address.

import dgram from 'dgram'
import os from 'os'
import http from 'http'
import { errorText } from '../../../shared/errorText'

// ── UPnP check ──────────────────────────────────────────────────────────────
// Game servers ask the router to open their ports over UPnP. This asks the router whether that
// actually happened, and spots the cases where port forwarding can never work
// (CGNAT: the "public" address the router has is itself a private one).

interface Gateway {
  controlUrl: string
  serviceType: string
  // this PC's address on the router's network (where a forwarded port goes)
  localAddress: string
}

// Ask every network adapter, PCs with WSL/Hyper-V/VPN adapters otherwise send the search out the wrong one
function ssdpDiscover(timeoutMs = 3000): Promise<string[]> {
  const lanIps = Object.values(os.networkInterfaces()).flat()
    .filter((a): a is os.NetworkInterfaceInfo => !!a && a.family === 'IPv4' && !a.internal)
    .map(a => a.address)
  return new Promise((resolve) => {
    const locations = new Set<string>()
    const sockets: dgram.Socket[] = []
    const targets = ['urn:schemas-upnp-org:device:InternetGatewayDevice:1', 'urn:schemas-upnp-org:device:InternetGatewayDevice:2']
    for (const ip of lanIps.length ? lanIps : ['0.0.0.0']) {
      const sock = dgram.createSocket({ type: 'udp4', reuseAddr: true })
      sockets.push(sock)
      sock.on('message', (msg) => {
        const m = msg.toString().match(/^location:\s*(.+)$/im)
        if (m) locations.add(m[1].trim())
      })
      sock.on('error', () => { try { sock.close() } catch { /* already closed */ } })
      sock.bind(0, ip, () => {
        for (const st of targets) {
          const req = `M-SEARCH * HTTP/1.1\r\nHOST: 239.255.255.250:1900\r\nMAN: "ssdp:discover"\r\nMX: 2\r\nST: ${st}\r\n\r\n`
          sock.send(req, 1900, '239.255.255.250', () => undefined)
        }
      })
    }
    setTimeout(() => {
      for (const sock of sockets) { try { sock.close() } catch { /* already closed */ } }
      resolve([...locations])
    }, timeoutMs)
  })
}

// a router's own address: 10/8, 172.16/12 or 192.168/16, plain http
export function isRouterUrl(url: string): boolean {
  try {
    const u = new URL(url)
    const p = u.hostname.split('.').map(Number)
    if (u.protocol !== 'http:' || p.length !== 4 || p.some(n => !Number.isInteger(n) || n < 0 || n > 255)) return false
    return p[0] === 10 || (p[0] === 192 && p[1] === 168) || (p[0] === 172 && p[1] >= 16 && p[1] <= 31)
  } catch {
    return false
  }
}

function httpRequest(url: string, opts: { method?: string; headers?: Record<string, string>; body?: string } = {}): Promise<{ status: number; body: string; localAddress: string }> {
  return new Promise((resolve, reject) => {
    // anything that answers the SSDP search can name a URL; only the home network is asked
    if (!isRouterUrl(url)) { reject(new Error('not a home-network address')); return }
    const req = http.request(url, { method: opts.method || 'GET', headers: opts.headers, timeout: 4000 }, (res) => {
      const localAddress = (req.socket?.localAddress || '').replace(/^::ffff:/, '')
      let body = ''
      res.on('data', (c: Buffer) => { body += c; if (body.length > 512 * 1024) req.destroy(new Error('too big')) })
      res.on('end', () => resolve({ status: res.statusCode || 0, body, localAddress }))
    })
    req.on('error', reject)
    req.on('timeout', () => req.destroy(new Error('timeout')))
    if (opts.body) req.write(opts.body)
    req.end()
  })
}

async function findGateway(): Promise<Gateway | null> {
  for (const location of await ssdpDiscover()) {
    try {
      const { body, localAddress } = await httpRequest(location)
      // first WAN connection service with a control URL
      const services = body.split(/<service>/i).slice(1)
      for (const s of services) {
        const type = s.match(/<serviceType>([^<]+)<\/serviceType>/i)?.[1]
        const control = s.match(/<controlURL>([^<]+)<\/controlURL>/i)?.[1]
        if (type && control && /WAN(IP|PPP)Connection/i.test(type)) {
          const controlUrl = new URL(control.trim(), location).toString()
          if (isRouterUrl(controlUrl)) return { controlUrl, serviceType: type.trim(), localAddress }
        }
      }
    } catch { /* try the next one */ }
  }
  return null
}

async function soap(gw: Gateway, action: string, args: Record<string, string | number> = {}): Promise<string | null> {
  return (await soapCall(gw, action, args)).body
}

// the router's answer (null body when it refused), with its error code when it said one
async function soapCall(gw: Gateway, action: string, args: Record<string, string | number> = {}): Promise<{ body: string | null; error?: string }> {
  const argXml = Object.entries(args).map(([k, v]) => `<${k}>${String(v).replace(/[<>&]/g, '')}</${k}>`).join('')
  const body = `<?xml version="1.0"?><s:Envelope xmlns:s="http://schemas.xmlsoap.org/soap/envelope/" s:encodingStyle="http://schemas.xmlsoap.org/soap/encoding/"><s:Body><u:${action} xmlns:u="${gw.serviceType}">${argXml}</u:${action}></s:Body></s:Envelope>`
  try {
    const res = await httpRequest(gw.controlUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'text/xml; charset="utf-8"', SOAPAction: `"${gw.serviceType}#${action}"` },
      body,
    })
    if (res.status === 200) return { body: res.body }
    const code = res.body.match(/<errorCode>(\d+)<\/errorCode>/)?.[1]
    const desc = res.body.match(/<errorDescription>([^<]{0,120})<\/errorDescription>/)?.[1]
    return { body: null, error: `${code ?? res.status}${desc ? ` ${desc}` : ''}` }
  } catch (e) {
    return { body: null, error: errorText(e) }
  }
}

function isPrivateIp(ip: string): boolean {
  const [a, b] = ip.split('.').map(Number)
  return a === 10 || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 100 && b >= 64 && b <= 127) || a === 127 || a === 0
}

export interface UpnpReport {
  routerFound: boolean
  routerExternalIp: string | null
  // the router itself sits behind another network (common with some ISPs and mobile internet)
  cgnat: boolean
  portOpen: boolean | null
  summary: string
}

export async function checkUpnp(port: number, publicIp: string | null): Promise<UpnpReport> {
  const gw = await findGateway()
  if (!gw) {
    return {
      routerFound: false, routerExternalIp: null, cgnat: false, portOpen: null,
      summary: "Your router didn't answer UPnP requests, so it can't open ports by itself. Use playit.gg, or forward the ports by hand.",
    }
  }
  const ipXml = await soap(gw, 'GetExternalIPAddress')
  const routerIp = ipXml?.match(/<NewExternalIPAddress>([^<]*)<\/NewExternalIPAddress>/i)?.[1] || null
  const cgnat = !!routerIp && (isPrivateIp(routerIp) || (!!publicIp && routerIp !== publicIp))

  const mapping = await soap(gw, 'GetSpecificPortMappingEntry', { NewRemoteHost: '', NewExternalPort: port, NewProtocol: 'UDP' })
  const portOpen = !!mapping && /<NewInternalPort>/i.test(mapping)

  let summary: string
  if (cgnat) summary = "Your internet provider shares one public address between lots of customers (CGNAT), so opening ports on your router can't work. playit.gg gets around this."
  else if (portOpen) summary = `Your router opened port ${port} for the server, friends should be able to join with your address.`
  else summary = `Your router supports UPnP, but port ${port} isn't open. Start the server and check again, or use playit.gg.`
  return { routerFound: true, routerExternalIp: routerIp, cgnat, portOpen, summary }
}


// ── Forwarding ports while something is hosted (opt-in) ─────────────────

// the router we asked last, so closing goes to the same one
let lastGateway: Gateway | null = null

export class UpnpError extends Error {
  constructor(message: string, readonly reason: 'no-router' | 'refused' | 'cgnat') { super(message) }
}

/**
 * Asks the router to forward `port` (UDP or TCP) to this PC for `leaseSeconds` (it ends by itself
 * if the app closes without cleaning up; routers that only take 0, no end, get that). Throws an
 * UpnpError with a plain sentence when the router can't or the line is behind another network.
 */
export async function openPort(port: number, protocol: 'UDP' | 'TCP', description: string, leaseSeconds = 4 * 3600): Promise<{ externalIp: string | null; internalClient: string }> {
  const gw = await findGateway()
  if (!gw || !gw.localAddress) throw new UpnpError("No router answered. Port opening (UPnP) may be off on your router: use Tailscale or a playit.gg tunnel instead, or forward the port by hand.", 'no-router')
  lastGateway = gw
  const ipXml = await soap(gw, 'GetExternalIPAddress')
  const externalIp = ipXml?.match(/<NewExternalIPAddress>\s*([^<\s]*)\s*<\/NewExternalIPAddress>/i)?.[1] || null
  // a router behind another router (CGNAT) reports a private address: friends can't reach that
  if (externalIp && isPrivateIp(externalIp)) throw new UpnpError(`Your router is behind another network (its address is ${externalIp}), so friends outside can't reach it this way. Use Tailscale or a playit.gg tunnel instead.`, 'cgnat')
  const args = (lease: number) => ({
    NewRemoteHost: '', NewExternalPort: port, NewProtocol: protocol, NewInternalPort: port,
    NewInternalClient: gw.localAddress, NewEnabled: 1, NewPortMappingDescription: description.slice(0, 60), NewLeaseDuration: lease,
  })
  let r = await soapCall(gw, 'AddPortMapping', args(leaseSeconds))
  // 725 OnlyPermanentLeasesSupported
  if (!r.body) r = await soapCall(gw, 'AddPortMapping', args(0))
  if (!r.body) throw new UpnpError(`The router refused to open port ${port} (${r.error || 'no reason given'}).`, 'refused')
  return { externalIp, internalClient: gw.localAddress }
}

/** Removes a forward openPort made. Quiet when there's nothing to remove. */
export async function closePort(port: number, protocol: 'UDP' | 'TCP'): Promise<void> {
  const gw = lastGateway
  if (!gw) return
  await soapCall(gw, 'DeletePortMapping', { NewRemoteHost: '', NewExternalPort: port, NewProtocol: protocol })
}

/** TCP only (WorldBox co-op). */
export function openTcpPort(port: number, description: string, leaseSeconds = 4 * 3600): Promise<{ externalIp: string | null; internalClient: string }> {
  return openPort(port, 'TCP', description, leaseSeconds)
}

/** Removes the forward openTcpPort made. Quiet when there's nothing to remove. */
export function closeTcpPort(port: number): Promise<void> {
  return closePort(port, 'TCP')
}
