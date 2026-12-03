// Share codes, host side and friend side. A code holds the address (what the host typed),
// the join password only when the host ticks the box, the server's rules friends care about,
// and the server's mods. Never the admin password (the core checks every code against the
// app's secrets too).

import { createHash } from 'crypto'
import type { CoreContext, ShareBundle } from '../../../shared/games/types'
import { buildShareBundle, previewLines, shareableSettings } from '../shared/share'
import { listServers, getServer, loadSettings, saveSettings } from './store'
import { readSettingsValues, platformOf } from './settingsFile'
import { modState } from './mods'
import { liveInfo } from './server'

export async function exportBundle(ctx: CoreContext, o: { profileId?: string; address?: string; includePassword?: boolean }): Promise<ShareBundle> {
  const s = o.profileId ? getServer(ctx, o.profileId) : listServers(ctx)[0]
  if (!s) throw new Error('Make a server first.')
  const plain = readSettingsValues(ctx, s)
  const mods = platformOf(ctx) === 'win32'
    ? modState(ctx, s).mods.filter(m => m.enabled).map(m => ({ packageName: m.packageName, ...(m.version ? { version: m.version } : {}), side: m.side.side, name: m.name, ...(/^\d+$/.test(m.folder) ? { workshopId: m.folder } : {}) }))
    : []
  const password = o.includePassword ? plain.ServerPassword : undefined
  return buildShareBundle({
    title: s.name,
    ...(liveInfo(s.id)?.version ? { version: liveInfo(s.id)!.version } : {}),
    ...(o.address ? { address: o.address } : {}),
    port: s.port,
    ...(password ? { password } : {}),
    settings: shareableSettings(plain, s.players),
    mods,
  })
}

export { previewLines }

const friendKey = (address: string, port?: number) => `friend/${createHash('sha256').update(`${address}:${port ?? ''}`).digest('hex').slice(0, 16)}`

export async function importBundle(ctx: CoreContext, b: ShareBundle): Promise<{ success: boolean; message?: string }> {
  if (!b.server?.address) return { success: true, message: 'This code has the rules but no address. Ask your friend for the address, then join from Palworld: Join Multiplayer Game.' }
  const { address, port, password } = b.server
  if (!/^[A-Za-z0-9.:\[\]-]{1,255}$/.test(address)) return { success: false, message: "The address in that code doesn't look right." }
  const key = friendKey(address, port)
  if (password && ctx.secrets) ctx.secrets.set(key, password)
  const title = (typeof b.title === 'string' && b.title.trim() ? b.title.trim() : address).slice(0, 80)
  const friends = loadSettings(ctx).friends.filter(f => !(f.address === address && f.port === port))
  friends.unshift({ title, address, ...(port ? { port } : {}), hasPassword: !!password, addedAt: new Date().toISOString() })
  saveSettings(ctx, { friends: friends.slice(0, 20) })
  return { success: true, message: `Added "${title}". In Palworld: Join Multiplayer Game, then type ${address}${port ? `:${port}` : ''} at the bottom.${password ? ' The Play tab copies the password for you.' : ''}` }
}

export function friendPasswordKey(address: string, port?: number) { return friendKey(address, port) }
