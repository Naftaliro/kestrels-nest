// Share codes for Don't Starve Together. Friends get the server's own mods by themselves when
// they join (the game downloads every mod marked all_clients_require_mod), so the code tells
// them what to expect and which mods they have to get for themselves: the host's
// recommended client-only mods (map icons, status displays), with links to subscribe on the
// Workshop. Plus the address and, only if the host ticks the box, the join password. Never
// the server token or the cluster key (the core also refuses any code holding a stored secret).

import type { ShareBundle, ShareMod } from '../../../shared/share/shareCode'
import { WORKSHOP_ID } from './modFiles'
import type { ModSideDst } from './modinfo'

export const DST_GAME_ID = 'dst'

export interface ShareModIn { id: string; name?: string; side?: ModSideDst; enabled: boolean }

const toShareSide = (s?: ModSideDst): ShareMod['side'] => (s === 'client' ? 'client' : s === 'all' ? 'both' : s === 'server' ? 'server' : 'unknown')

export function buildShareBundle(o: {
  title: string
  address?: string
  port: number
  password?: string
  playstyle: string
  caves: boolean
  pvp: boolean
  maxPlayers: number
  home: boolean
  serverMods: ShareModIn[]
  clientMods: Array<{ id: string; name?: string }>
}): ShareBundle {
  const mods: ShareMod[] = [
    // only enabled server mods; the server-only ones too, so friends know what's running
    ...o.serverMods.filter(m => m.enabled && WORKSHOP_ID.test(m.id)).map(m => ({ source: 'workshop' as const, id: m.id, side: toShareSide(m.side), ...(m.name ? { name: m.name.slice(0, 200) } : {}) })),
    ...o.clientMods.filter(m => WORKSHOP_ID.test(m.id)).map(m => ({ source: 'workshop' as const, id: m.id, side: 'client' as const, ...(m.name ? { name: m.name.slice(0, 200) } : {}) })),
  ]
  return {
    v: 1,
    game: DST_GAME_ID,
    title: o.title.slice(0, 80),
    mods,
    configs: { cluster: { 'GAMEPLAY.pvp': o.pvp, 'GAMEPLAY.max_players': o.maxPlayers } },
    extra: { playstyle: o.playstyle, caves: o.caves, home: o.home },
    ...(o.address ? { server: { address: o.address, port: o.port, ...(o.password ? { password: o.password } : {}) } } : {}),
    createdAt: new Date().toISOString(),
  }
}

export interface FriendView {
  title: string
  address?: string
  port?: number
  hasPassword: boolean
  home: boolean
  caves?: boolean
  playstyle?: string
  // mods the game downloads by itself when they join
  automatic: Array<{ id: string; name: string }>
  // mods they have to subscribe to themselves
  toGet: Array<{ id: string; name: string }>
  // server-only mods (nothing to do)
  serverOnly: Array<{ id: string; name: string }>
}

export function friendView(b: ShareBundle): FriendView {
  const extra = (b.extra && typeof b.extra === 'object' ? b.extra : {}) as Record<string, unknown>
  const named = (m: ShareMod) => ({ id: m.id, name: (m.name || `Workshop item ${m.id}`).slice(0, 200) })
  const ws = b.mods.filter(m => m.source === 'workshop' && WORKSHOP_ID.test(m.id))
  return {
    title: (b.title || b.server?.address || 'A friend\'s server').slice(0, 80),
    ...(b.server?.address ? { address: b.server.address } : {}),
    ...(b.server?.port ? { port: b.server.port } : {}),
    hasPassword: !!b.server?.password,
    home: extra.home === true,
    ...(typeof extra.caves === 'boolean' ? { caves: extra.caves } : {}),
    ...(typeof extra.playstyle === 'string' ? { playstyle: extra.playstyle.slice(0, 20) } : {}),
    automatic: ws.filter(m => m.side === 'both' || m.side === 'unknown').map(named),
    toGet: ws.filter(m => m.side === 'client').map(named),
    serverOnly: ws.filter(m => m.side === 'server').map(named),
  }
}

export function previewLines(b: ShareBundle): string[] {
  const v = friendView(b)
  const out = [`${v.title}${v.address ? ` at ${v.address}${v.port ? `:${v.port}` : ''}` : ''}`]
  if (v.home) out.push('Home network only: you have to be on the same network as the host.')
  if (v.playstyle) out.push(`World style: ${v.playstyle}${v.caves ? ', with caves' : ''}.`)
  if (v.hasPassword) out.push('Includes the join password.')
  if (v.automatic.length) out.push(`${v.automatic.length} mod${v.automatic.length === 1 ? '' : 's'} the game downloads for you when you join: ${v.automatic.map(m => m.name).join(', ')}.`)
  if (v.toGet.length) out.push(`${v.toGet.length} mod${v.toGet.length === 1 ? '' : 's'} to get yourself from the Workshop: ${v.toGet.map(m => m.name).join(', ')}.`)
  if (v.serverOnly.length) out.push(`${v.serverOnly.length} server-only mod${v.serverOnly.length === 1 ? '' : 's'} (nothing to do).`)
  return out
}

// In the game's console (the ~ key) a friend can join directly: c_connect("ip", port, "password")
export function connectCommand(address: string, port?: number, password?: string): string {
  const q = (s: string) => `"${s.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`
  return `c_connect(${q(address)}${port ? `, ${port}` : password ? ', 10999' : ''}${password ? `, ${q(password)}` : ''})`
}
