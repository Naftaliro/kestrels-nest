// Where the co-op listener listens, and which of this PC's addresses go into the invite.
// Pure: it gets the network adapters as os.networkInterfaces() lists them.
//
// The listener never listens on every adapter (0.0.0.0) unless the person picked "Every
// network adapter". The default is the home network: this PC's private addresses (and
// Tailscale's, a private network too), plus 127.0.0.1 so a tunnel agent on this PC (playit.gg)
// and a second copy of the app can reach it. "Only this PC" is 127.0.0.1 alone.

import type { AddrKind } from './invite'

export type Reach = 'lan' | 'pc' | 'all'
export const isReach = (v: unknown): v is Reach => v === 'lan' || v === 'pc' || v === 'all'

export interface IfaceAddr { address: string; family: string | number; internal: boolean }
export type Ifaces = Record<string, IfaceAddr[] | undefined>

// adapters that belong to virtual machines, WSL, containers and VPN clients: friends aren't there
const VIRTUAL = /vethernet|virtualbox|vmware|wsl|hyper-v|loopback|docker|br-|veth|vpn|zerotier|hamachi|wireguard|utun|tun\d|tap\d/i

const v4 = (a: IfaceAddr) => (a.family === 'IPv4' || a.family === 4) && !a.internal

export function isPrivateV4(ip: string): boolean {
  const [p, q] = ip.split('.').map(Number)
  return p === 10 || (p === 192 && q === 168) || (p === 172 && q >= 16 && q <= 31)
}

export function isTailscaleV4(ip: string): boolean {
  const [p, q] = ip.split('.').map(Number)
  return p === 100 && q >= 64 && q <= 127
}

/** This PC's addresses friends might reach: Tailscale's and the home network's (real adapters only). */
export function localAddresses(ifaces: Ifaces): { tailscale: string[]; lan: string[]; other: string[] } {
  const tailscale: string[] = []
  const lan: string[] = []
  const other: string[] = []
  for (const [name, list] of Object.entries(ifaces)) {
    for (const a of list ?? []) {
      if (!v4(a)) continue
      if (a.address.startsWith('169.254.')) continue
      if (isTailscaleV4(a.address)) { if (!tailscale.includes(a.address)) tailscale.push(a.address); continue }
      if (isPrivateV4(a.address) && !VIRTUAL.test(name)) { if (!lan.includes(a.address)) lan.push(a.address); continue }
      if (!other.includes(a.address)) other.push(a.address)
    }
  }
  const rank = (a: string) => (a.startsWith('192.168.') ? 0 : a.startsWith('10.') ? 1 : 2)
  lan.sort((a, b) => rank(a) - rank(b))
  return { tailscale, lan, other }
}

export interface ListenPlan {
  // the addresses the listener binds to
  bind: string[]
  // this PC's addresses for the invite (the internet one is added by whoever opened the way)
  addrs: { host: string; kind: AddrKind }[]
  // the home network was asked for but this PC isn't on one
  noNetwork: boolean
}

export function listenPlan(reach: Reach, ifaces: Ifaces): ListenPlan {
  if (reach === 'pc') return { bind: ['127.0.0.1'], addrs: [{ host: '127.0.0.1', kind: 'pc' }], noNetwork: false }
  const { tailscale, lan, other } = localAddresses(ifaces)
  const addrs: ListenPlan['addrs'] = [...lan.map(host => ({ host, kind: 'lan' as const })), ...tailscale.map(host => ({ host, kind: 'tailscale' as const }))]
  if (reach === 'all') {
    for (const host of other) addrs.push({ host, kind: 'lan' })
    if (!addrs.length) addrs.push({ host: '127.0.0.1', kind: 'pc' })
    return { bind: ['0.0.0.0'], addrs, noNetwork: false }
  }
  const noNetwork = addrs.length === 0
  if (noNetwork) addrs.push({ host: '127.0.0.1', kind: 'pc' })
  return { bind: [...lan, ...tailscale, '127.0.0.1'], addrs, noNetwork }
}
