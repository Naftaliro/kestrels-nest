// Don't Starve Together's Configs: cluster.ini (the whole server) and each world's server.ini
// in the core's form editor. The game reads them when a shard starts, so they're saved while
// the server is stopped (writeWhen 'stopped'). The values the app manages are read-only in the
// form and put back before every start anyway. The name is kept in step with the app's list.

import { existsSync } from 'fs'
import type { ConfigProvider } from '../../../shared/games/types'
import { clusterIssues } from '../shared/cluster'
import { getServer, listServers, saveServer } from './store'
import { clusterIniPath, prepareCluster, serverIniPath } from './files'

export const FILE_IDS = { cluster: 'cluster', master: 'master', caves: 'caves' } as const

export const dstConfigs: ConfigProvider = {
  resolve: async (fileId, scopeId, ctx) => {
    if (!scopeId) return null
    const s = getServer(ctx, scopeId)
    // the files are made with the server; an older one gets them now
    if (!existsSync(clusterIniPath(ctx, s))) prepareCluster(ctx, s)
    if (fileId === FILE_IDS.cluster) return clusterIniPath(ctx, s)
    if (fileId === FILE_IDS.master) return serverIniPath(ctx, s, 'master')
    if (fileId === FILE_IDS.caves) return s.caves ? serverIniPath(ctx, s, 'caves') : null
    return null
  },
  scopes: async (ctx) => listServers(ctx).map(s => ({ id: s.id, label: s.name })),
  check: async (fileId, _scopeId, values) => (fileId === FILE_IDS.cluster ? clusterIssues(values) : {}),
  afterWrite: async (fileId, scopeId, values, ctx) => {
    if (fileId !== FILE_IDS.cluster || !scopeId) return
    const name = values['NETWORK.cluster_name']
    if (typeof name === 'string' && name.trim()) {
      const s = getServer(ctx, scopeId)
      if (s.name !== name.trim()) saveServer(ctx, { ...s, name: name.trim().slice(0, 80) })
    }
  },
}
