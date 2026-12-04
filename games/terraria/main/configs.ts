// Terraria's Configs: each server's serverconfig.txt in the core's form editor. The world,
// port and players are the Server tab's (the app passes them on the command line and keeps
// them out of the file). Changes count from the next start.

import type { ConfigProvider } from '../../../shared/games/types'
import { layoutOf } from '../shared/storedServer'
import { SERVERCONFIG_CODEC } from '../shared/configSchema'
import { getServer, listServers } from './store'
import { platformOf, prepare } from './server'

export const SERVERCONFIG_FILE_ID = 'serverconfig'

export const terrariaConfigs: ConfigProvider = {
  resolve: async (fileId, scopeId, ctx) => {
    if (fileId !== SERVERCONFIG_FILE_ID || !scopeId || ctx.os === 'darwin') return null
    const s = getServer(ctx, scopeId)
    // the file is made with the server; an older server without one gets it now
    prepare(ctx, s)
    return layoutOf(platformOf(ctx), s).configFile
  },
  scopes: async (ctx) => listServers(ctx).map(s => ({ id: s.id, label: `${s.name} (${s.variant === 'tmodloader' ? 'modded' : 'vanilla'})` })),
  codec: (fileId) => (fileId === SERVERCONFIG_FILE_ID ? SERVERCONFIG_CODEC : null),
  check: async (fileId, _scopeId, values) => {
    if (fileId !== SERVERCONFIG_FILE_ID) return {}
    const out: Record<string, string> = {}
    if (typeof values.password === 'string' && /[\r\n]/.test(values.password)) out.password = 'One line only.'
    if (typeof values.motd === 'string' && values.motd.length > 200) out.motd = 'Keep it under 200 characters.'
    return out
  },
}
