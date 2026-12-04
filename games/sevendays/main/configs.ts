// The Configs tab: each server's serverconfig.xml in the core's form editor, read and written
// by the game's own XML codec (the core has none for XML: the descriptor marks the file
// gameCodec). The server only reads the file when it starts, so saving while it runs is fine:
// the change takes effect at the next start. The app's own values (ports, admin console, data
// folder) are put back right after a save and before every start.

import { existsSync } from 'fs'
import type { ConfigProvider, CoreContext } from '../../../shared/games/types'
import { SERVER_CONFIG_CODEC } from '../shared/serverConfigXml'
import { configProblems } from '../shared/configSchema'
import { getServer, listServers, updateServer } from './store'
import { configPathOf, ensureConfig, readConfigValues } from './serverConfig'

export const CONFIG_FILE_ID = 'serverconfig'

export function sevenDaysConfigs(isRunning: (id: string) => boolean): ConfigProvider {
  return {
    resolve: async (fileId, scopeId, ctx: CoreContext) => {
      if (fileId !== CONFIG_FILE_ID || !scopeId) return null
      const s = getServer(ctx, scopeId)
      if (!s.dataDir) return null
      if (!existsSync(configPathOf(s))) ensureConfig(ctx, s)
      return configPathOf(s)
    },
    scopes: async (ctx) => listServers(ctx).map(s => ({ id: s.id, label: s.name })),
    codec: (fileId) => (fileId === CONFIG_FILE_ID ? SERVER_CONFIG_CODEC : null),
    check: async (fileId, scopeId, values, ctx) => {
      if (fileId !== CONFIG_FILE_ID || !scopeId) return {}
      const merged = { ...readConfigValues(getServer(ctx, scopeId)), ...values } as Record<string, unknown>
      for (const k of ['BuildCreate', 'EACEnabled', 'ServerAllowCrossplay']) if (typeof merged[k] === 'string') merged[k] = /^true$/i.test(merged[k] as string)
      return Object.fromEntries(Object.entries(configProblems(merged)).filter(([k]) => k in values))
    },
    afterWrite: async (fileId, scopeId, values, ctx) => {
      if (fileId !== CONFIG_FILE_ID || !scopeId) return
      const s = getServer(ctx, scopeId)
      // a hand edit of the raw file can't take the app's own values away
      if (!isRunning(s.id)) ensureConfig(ctx, s)
      const name = typeof values.ServerName === 'string' ? values.ServerName.trim() : ''
      if (name && name !== s.name) updateServer(ctx, s.id, { name })
    },
  }
}
