// Share codes, host side and friend side. A code holds the address (what the host typed), the
// join password only when the host ticks the box, the message of the day, which kind of server
// it is, and for a modded server the exact mod list (Workshop ids, versions, internal names).
// Using one adds the server to the Play tab and, for a modded server, turns on exactly that
// list in the player's tModLoader (their own list is backed up first).

import { createHash } from 'crypto'
import { existsSync, readFileSync } from 'fs'
import type { CoreContext, ShareBundle } from '../../../shared/games/types'
import { buildShareBundle, enabledNamesFrom, previewLines, readExtra } from '../shared/share'
import { layoutOf } from '../shared/storedServer'
import { readServerConfig } from '../shared/configSchema'
import { shareModsOf } from '../shared/mods'
import { SIZE_LABEL, DIFFICULTY_LABEL } from '../shared/worldGen'
import { getServer, listServers, loadSettings, saveSettings } from './store'
import { liveInfo, platformOf } from './server'
import { serverModState, clientModState, setClientEnabled } from './mods'
import { activeWorld } from './saves'
import { installState } from './install'

export interface ClientPaths { home: string; documents?: string }

export async function exportBundle(ctx: CoreContext, o: { profileId?: string; address?: string; includePassword?: boolean }): Promise<ShareBundle> {
  const s = o.profileId ? getServer(ctx, o.profileId) : listServers(ctx)[0]
  if (!s) throw new Error('Make a server first.')
  const platform = platformOf(ctx)
  const l = layoutOf(platform, s)
  const values = existsSync(l.configFile) ? readServerConfig(readFileSync(l.configFile, 'utf-8')) : {}
  const st = serverModState(ctx, s)
  const enabled = st.mods.filter(m => m.enabled)
  const rec = installState(platform, s).record
  const w = activeWorld(ctx, s)
  const diff = w?.difficulty as keyof typeof DIFFICULTY_LABEL | undefined
  const size = w?.size as keyof typeof SIZE_LABEL | undefined
  return buildShareBundle({
    title: s.name,
    variant: s.variant,
    ...(liveInfo(s.id)?.version ? { version: liveInfo(s.id)!.version } : s.variant === 'tmodloader' ? { version: '1.4.4.9' } : rec?.version ? { version: rec.version } : {}),
    ...(s.variant === 'tmodloader' && rec?.version ? { tml: rec.version } : {}),
    ...(o.address ? { address: o.address } : {}),
    port: s.port,
    ...(o.includePassword && values.password ? { password: values.password } : {}),
    ...(values.motd ? { motd: values.motd } : {}),
    mods: shareModsOf(enabled),
    modNames: Object.fromEntries(enabled.filter(m => m.workshopId).map(m => [m.workshopId!, m.name])),
    ...(w ? { world: { name: w.name, ...(size && SIZE_LABEL[size] ? { size: SIZE_LABEL[size] } : {}), ...(diff && DIFFICULTY_LABEL[diff] ? { difficulty: DIFFICULTY_LABEL[diff] } : {}) } } : {}),
  })
}

export async function preview(ctx: CoreContext, b: ShareBundle, paths: ClientPaths): Promise<string[]> {
  const x = readExtra(b)
  const client = x.variant === 'tmodloader' ? await clientModState(ctx, paths.home, paths.documents).catch(() => null) : null
  return previewLines(b, { ...(client ? { haveTml: client.found } : {}) })
}

const friendKey = (address: string, port?: number) => `friend/${createHash('sha256').update(`${address}:${port ?? ''}`).digest('hex').slice(0, 16)}`
export function friendPasswordKey(address: string, port?: number) { return friendKey(address, port) }

export async function importBundle(ctx: CoreContext, b: ShareBundle, paths: ClientPaths): Promise<{ success: boolean; message?: string }> {
  const x = readExtra(b)
  const notes: string[] = []
  // a modded server's list goes into the player's tModLoader
  if (x.variant === 'tmodloader' && b.mods.length) {
    const client = await clientModState(ctx, paths.home, paths.documents).catch(() => null)
    if (client?.found) {
      const byWs = new Map(client.have.filter(h => h.workshopId).map(h => [h.workshopId!, h.name]))
      const { names } = enabledNamesFrom(b, id => byWs.get(id))
      const r = setClientEnabled(ctx, client.enabledFile, names)
      const missing = b.mods.filter(m => m.source === 'workshop' && !byWs.has(m.id)).length
      notes.push(`Your tModLoader now has the server's ${names.length} mod${names.length === 1 ? '' : 's'} turned on${r.backup ? ' (your own list is saved: Mods tab, "Put my list back")' : ''}.${missing ? ` ${missing} you don't have yet come down when you join.` : ''}`)
    } else {
      notes.push("tModLoader isn't set up on this PC yet: get it on Steam (free), start it once, then use the code again.")
    }
  }
  if (!b.server?.address) {
    return { success: true, message: [...notes, 'This code has no address: ask your friend for it, then Multiplayer, Join via IP.'].join(' ') }
  }
  const { address, port, password } = b.server
  if (!/^[A-Za-z0-9.:[\]-]{1,255}$/.test(address)) return { success: false, message: "The address in that code doesn't look right." }
  if (password && ctx.secrets) ctx.secrets.set(friendKey(address, port), password)
  const title = (typeof b.title === 'string' && b.title.trim() ? b.title.trim() : address).slice(0, 80)
  const friends = loadSettings(ctx).friends.filter(f => !(f.address === address && f.port === port))
  friends.unshift({ title, address, ...(port ? { port } : {}), hasPassword: !!password, variant: x.variant, addedAt: new Date().toISOString() })
  saveSettings(ctx, { friends: friends.slice(0, 20) })
  const game = x.variant === 'tmodloader' ? 'tModLoader' : 'Terraria'
  notes.push(`Added "${title}". In ${game}: Multiplayer, Join via IP, then ${address}${port && port !== 7777 ? ` and port ${port}` : ''}.${password ? ' The Play tab copies the password for you.' : ''}`)
  return { success: true, message: notes.join(' ') }
}
