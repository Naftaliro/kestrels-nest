// What a snapshot of a Don't Starve Together server holds: the cluster's settings, admin
// lists and each shard's world (save/) with its world, mod and level files. Never the server
// token (it's a credential, and the app writes it before every start) or the logs.

import type { ShardId } from './constants'
import type { ServerPlatform } from './constants'
import { clusterDir, joinPath, shardDir } from './launch'
import type { StoredServer } from './storedServer'

export const CLUSTER_FILES = ['cluster.ini', 'adminlist.txt', 'blocklist.txt', 'whitelist.txt']
export const SHARD_FILES = ['server.ini', 'save', 'worldgenoverride.lua', 'leveldataoverride.lua', 'modoverrides.lua']
// never in a snapshot
export const NOT_SAVED = ['cluster_token.txt', 'server_log.txt', 'server_chat_log.txt', 'backup']

export function snapshotPaths(os: ServerPlatform, s: Pick<StoredServer, 'dataRoot' | 'id'>): string[] {
  const shards: ShardId[] = ['master', 'caves']
  return [
    ...CLUSTER_FILES.map(f => joinPath(os, clusterDir(os, s), f)),
    ...shards.flatMap(sh => SHARD_FILES.map(f => joinPath(os, shardDir(os, s, sh), f))),
  ]
}

// The world exists once the surface has saved it (save/ holds the session folder)
export function worldSavePath(os: ServerPlatform, s: Pick<StoredServer, 'dataRoot' | 'id'>, shard: ShardId): string {
  return joinPath(os, shardDir(os, s, shard), 'save')
}
