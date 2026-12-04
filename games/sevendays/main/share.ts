// Share codes, host side and friend side. A code holds the address (what the host typed), the
// join password only when the host ticks the box, the rules friends care about, whether the
// anti-cheat is off, and the server's mods (the ones players need, with author and website).
// Never the telnet password (it isn't in what this reads; the core checks every code against
// the app's secrets too).

import { createHash } from 'crypto'
import type { CoreContext, ShareBundle } from '../../../shared/games/types'
import { buildShareBundle, modsPlayersNeed, previewLines, readExtra, shareableSettings } from '../shared/share'
import { getServer, listServers, loadSettings, saveSettings } from './store'
import { readConfigValues } from './serverConfig'
import { serverMods } from './mods'
import { liveInfo } from './server'

export async function exportBundle(ctx: CoreContext, o: { profileId?: string; address?: string; includePassword?: boolean }): Promise<ShareBundle> {
  const s = o.profileId ? getServer(ctx, o.profileId) : listServers(ctx)[0]
  if (!s) throw new Error('Make a server first.')
  const plain = readConfigValues(s)
  const mods = serverMods(s).filter(m => m.enabled && m.info).map(m => ({
    id: m.info!.name, name: m.info!.displayName, playersNeedIt: m.verdict.playersNeedIt,
    ...(m.info!.version ? { version: m.info!.version } : {}), ...(m.info!.author ? { author: m.info!.author } : {}), ...(m.info!.website ? { website: m.info!.website } : {}),
  }))
  const password = o.includePassword ? plain.ServerPassword : undefined
  const version = liveInfo(s.id)?.version
  return buildShareBundle({
    title: s.name, ...(version ? { version } : {}), ...(o.address ? { address: o.address } : {}),
    port: s.port, ...(password ? { password } : {}), settings: shareableSettings(plain), mods,
  })
}

export { previewLines }

export const friendPasswordKey = (address: string, port?: number) => `friend/${createHash('sha256').update(`${address}:${port ?? ''}`).digest('hex').slice(0, 16)}`

export async function importBundle(ctx: CoreContext, b: ShareBundle): Promise<{ success: boolean; message?: string }> {
  const need = modsPlayersNeed(b)
  const eacOff = readExtra(b.extra).eacOff
  const modNote = need.length ? ` Install the ${need.length === 1 ? 'mod' : `${need.length} mods`} it needs first (the Play tab lists them).` : ''
  if (!b.server?.address) return { success: true, message: `This code has the rules but no address. Ask your friend for it.${modNote}` }
  const { address, port, password } = b.server
  if (!/^[A-Za-z0-9.:\[\]-]{1,255}$/.test(address)) return { success: false, message: "The address in that code doesn't look right." }
  if (password && ctx.secrets) ctx.secrets.set(friendPasswordKey(address, port), password)
  const title = (typeof b.title === 'string' && b.title.trim() ? b.title.trim() : address).slice(0, 80)
  const friends = loadSettings(ctx).friends.filter(f => !(f.address === address && f.port === port))
  friends.unshift({
    title, address, ...(port ? { port } : {}), hasPassword: !!password, addedAt: new Date().toISOString(), eacOff,
    mods: need.map(m => ({ id: m.id, name: m.name, ...(m.version ? { version: m.version } : {}), ...(m.author ? { author: m.author } : {}), ...(m.website ? { website: m.website } : {}) })),
    ...(b.gameVersion ? { gameVersion: b.gameVersion } : {}),
  })
  saveSettings(ctx, { friends: friends.slice(0, 20) })
  return { success: true, message: `Added "${title}". In 7 Days to Die: Join a Game, Connect to IP, then ${address}${port ? ` port ${port}` : ''}.${modNote}${eacOff ? ' Start the game with "Launch game without EAC".' : ''}` }
}
