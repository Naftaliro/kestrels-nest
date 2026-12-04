// Share codes, host side and friend side (shared/share.ts says what's in one). Never the
// server token or the cluster key (the core also checks every code against the app's secrets).

import { createHash } from 'crypto'
import type { CoreContext, ShareBundle } from '../../../shared/games/types'
import { buildShareBundle, friendView, previewLines } from '../shared/share'
import { clusterFacts } from '../shared/cluster'
import { parseIni } from '../../../shared/config/formats/ini'
import { getServer, listServers, loadSettings, saveSettings } from './store'
import { readClusterIni } from './files'
import { modState } from './mods'

export async function exportBundle(ctx: CoreContext, o: { profileId?: string; address?: string; includePassword?: boolean }): Promise<ShareBundle> {
  const s = o.profileId ? getServer(ctx, o.profileId) : listServers(ctx)[0]
  if (!s) throw new Error('Make a server first.')
  const ini = readClusterIni(ctx, s)
  const facts = clusterFacts(ini)
  const password = o.includePassword ? (parseIni(ini).values['NETWORK.cluster_password'] || '').trim() : ''
  const st = modState(ctx, s)
  return buildShareBundle({
    title: facts.name || s.name,
    ...(o.address ? { address: o.address } : {}),
    port: s.ports.master,
    ...(password ? { password } : {}),
    playstyle: s.world.playstyle, caves: s.caves, pvp: facts.pvp, maxPlayers: facts.maxPlayers, home: s.access === 'home',
    serverMods: st.mods.map(m => ({ id: m.id, name: m.title, ...(m.side ? { side: m.side } : {}), enabled: m.enabled })),
    clientMods: s.clientMods.map(m => ({ id: m.id, ...(m.title ? { name: m.title } : {}) })),
  })
}

export { previewLines }

export const friendPasswordKey = (title: string, address?: string) => `friend/${createHash('sha256').update(`${title}|${address ?? ''}`).digest('hex').slice(0, 16)}`

export async function importBundle(ctx: CoreContext, b: ShareBundle): Promise<{ success: boolean; message?: string }> {
  const v = friendView(b)
  if (v.address && !/^[A-Za-z0-9.:\[\]-]{1,255}$/.test(v.address)) return { success: false, message: "The address in that code doesn't look right." }
  const friends = loadSettings(ctx).friends.filter(f => !(f.title === v.title && f.address === v.address))
  friends.unshift({ title: v.title, ...(v.address ? { address: v.address } : {}), ...(v.port ? { port: v.port } : {}), hasPassword: v.hasPassword, home: v.home, toGet: v.toGet.slice(0, 50), addedAt: new Date().toISOString() })
  if (b.server?.password && ctx.secrets) ctx.secrets.set(friendPasswordKey(v.title, v.address), b.server.password.slice(0, 200))
  saveSettings(ctx, { friends: friends.slice(0, 20) })
  const where = v.address ? ` In the game: Browse Games, or press ~ and type c_connect("${v.address}"${v.port ? `, ${v.port}` : ''}).` : ' In the game: Browse Games and look for it by name.'
  const mods = v.toGet.length ? ` First subscribe to ${v.toGet.length} mod${v.toGet.length === 1 ? '' : 's'} on the Play tab.` : ''
  return { success: true, message: `Added "${v.title}".${mods}${where}` }
}
