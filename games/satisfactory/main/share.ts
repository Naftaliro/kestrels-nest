// Share codes, host side and friend side. A code holds the address (what the host typed), the
// join password only when the host ticks the box, the game version and the server's mods with
// their versions (players need the same ones). Never the admin password or the API token (the
// core checks every code against the app's secrets too).

import { createHash } from 'crypto'
import type { CoreContext, ShareBundle } from '../../../shared/games/types'
import { buildShareBundle, modsFromBundle, previewLines, type SharedMod } from '../shared/share'
import { listServers, getServer, loadSettings, saveSettings } from './store'
import { joinPasswordOf } from './api'
import { gameBuildOf, modInfo, modState } from './mods'

export async function exportBundle(ctx: CoreContext, o: { profileId?: string; address?: string; includePassword?: boolean }): Promise<ShareBundle> {
  const s = o.profileId ? getServer(ctx, o.profileId) : listServers(ctx)[0]
  if (!s) throw new Error('Make a server first.')
  const mods: SharedMod[] = []
  for (const m of modState(ctx, s).installed) {
    if (!m.version) continue
    // whether players need it too (almost every mod): ficsit.app says; when it can't be asked, assume yes
    let requiredOnRemote = true
    try { requiredOnRemote = (await modInfo(m.reference))?.versions.find(v => v.version === m.version)?.requiredOnRemote ?? true } catch { /* offline */ }
    mods.push({ reference: m.reference, version: m.version, ...(m.name ? { name: m.name } : {}), requiredOnRemote })
  }
  const password = o.includePassword ? joinPasswordOf(ctx, s.id) : ''
  const build = gameBuildOf(ctx, s)
  return buildShareBundle({
    title: s.name,
    ...(build?.gameVersion ? { gameVersion: build.gameVersion } : {}),
    ...(o.address ? { address: o.address } : {}),
    port: s.port,
    ...(password ? { password } : {}),
    maxPlayers: s.maxPlayers,
    mods,
  })
}

export { previewLines }

const friendKey = (address: string, port?: number) => `friend/${createHash('sha256').update(`${address}:${port ?? ''}`).digest('hex').slice(0, 16)}`
export const friendPasswordKey = friendKey

export async function importBundle(ctx: CoreContext, b: ShareBundle): Promise<{ success: boolean; message?: string }> {
  const mods = modsFromBundle(b)
  const address = b.server?.address
  if (address && !/^[A-Za-z0-9.:\[\]-]{1,255}$/.test(address)) return { success: false, message: "The address in that code doesn't look right." }
  const port = b.server?.port
  const password = b.server?.password
  const key = address ? friendKey(address, port) : ''
  if (address && password && ctx.secrets) ctx.secrets.set(key, password)
  const title = (typeof b.title === 'string' && b.title.trim() ? b.title.trim() : address || 'A friend\'s server').slice(0, 80)
  const friends = loadSettings(ctx).friends.filter(f => !(f.address === (address || '') && f.port === port))
  friends.unshift({
    title, address: address || '', ...(port ? { port } : {}), hasPassword: !!password, addedAt: new Date().toISOString(),
    ...(b.gameVersion ? { gameVersion: String(b.gameVersion).slice(0, 40) } : {}), mods,
  })
  saveSettings(ctx, { friends: friends.slice(0, 20) })
  const forPlayers = mods.filter(m => m.side !== 'server').length
  return {
    success: true,
    message: `Added "${title}".${forPlayers ? ` It uses ${forPlayers} mod${forPlayers === 1 ? '' : 's'}: the Play tab shows which ones you still need.` : ''}${address ? ` In Satisfactory: Server Manager, Add Server, ${address}, port ${port ?? 7777}.` : ''}`,
  }
}
