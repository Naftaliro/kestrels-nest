// A server's cluster folder, kept right: the files for a new server from the plain choices,
// and before every start the values the app manages (ports, online or home network, caves,
// the link between the two worlds), the world settings while the world doesn't exist yet,
// the caves' copy of the mod list, and the server token only while it runs.

import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync } from 'fs'
import { join } from 'path'
import { randomBytes } from 'crypto'
import type { CoreContext } from '../../../shared/games/types'
import { applyManaged, managedClusterValues, managedServerValues, newClusterIni, newServerIni, type NewClusterInput } from '../shared/cluster'
import { worldgenOverride } from '../shared/worldgen'
import { clusterKeyKey, tokenKey } from '../shared/token'
import type { ServerPlatform, ShardId } from '../shared/constants'
import { clusterDir, shardDir, shardsOf } from '../shared/launch'
import type { StoredServer } from '../shared/storedServer'
import { writeFileAtomic } from './store'

export const platformOf = (ctx: CoreContext): ServerPlatform => (ctx.os === 'win32' ? 'win32' : 'linux')

export const clusterPath = (ctx: CoreContext, s: StoredServer) => clusterDir(platformOf(ctx), s)
export const shardPath = (ctx: CoreContext, s: StoredServer, shard: ShardId) => shardDir(platformOf(ctx), s, shard)
export const clusterIniPath = (ctx: CoreContext, s: StoredServer) => join(clusterPath(ctx, s), 'cluster.ini')
export const serverIniPath = (ctx: CoreContext, s: StoredServer, shard: ShardId) => join(shardPath(ctx, s, shard), 'server.ini')
export const tokenFilePath = (ctx: CoreContext, s: StoredServer) => join(clusterPath(ctx, s), 'cluster_token.txt')
export const modOverridesPath = (ctx: CoreContext, s: StoredServer, shard: ShardId = 'master') => join(shardPath(ctx, s, shard), 'modoverrides.lua')

const read = (p: string) => { try { return readFileSync(p, 'utf-8') } catch { return '' } }

// The key the two shards use to trust each other: made once, kept with the app's secrets
// (without a secret store, e.g. in a test, the one in the file stays)
function clusterKey(ctx: CoreContext, s: StoredServer): string {
  if (ctx.secrets) {
    try { return ctx.secrets.getOrCreate(clusterKeyKey(s.id), 24) } catch { /* locked keyring: keep the file's */ }
  }
  const m = /^\s*cluster_key\s*=\s*(\S+)/m.exec(read(clusterIniPath(ctx, s)))
  return m ? m[1] : randomBytes(12).toString('hex')
}

// A shard's world exists once the game has made it (save/session/<id>)
export function worldExists(ctx: CoreContext, s: StoredServer, shard: ShardId = 'master'): boolean {
  const dir = join(shardPath(ctx, s, shard), 'save', 'session')
  try { return readdirSync(dir).length > 0 } catch { return false }
}

export function readClusterIni(ctx: CoreContext, s: StoredServer): string { return read(clusterIniPath(ctx, s)) }

// The files for a new server
export function createClusterFiles(ctx: CoreContext, s: StoredServer, input: NewClusterInput) {
  const os = platformOf(ctx)
  mkdirSync(clusterDir(os, s), { recursive: true })
  writeFileAtomic(clusterIniPath(ctx, s), newClusterIni(input, s.ports, clusterKey(ctx, s)))
  for (const shard of ['master', 'caves'] as ShardId[]) {
    mkdirSync(shardDir(os, s, shard), { recursive: true })
    writeFileAtomic(serverIniPath(ctx, s, shard), newServerIni(shard, s.ports))
    writeFileAtomic(join(shardDir(os, s, shard), 'worldgenoverride.lua'), worldgenOverride(shard, s.world))
  }
}

// Before every start (and after the Server tab changes something while it's stopped).
// Returns what it changed, for the log
export function prepareCluster(ctx: CoreContext, s: StoredServer): string[] {
  const os = platformOf(ctx)
  const changed: string[] = []
  mkdirSync(clusterDir(os, s), { recursive: true })
  const ini = readClusterIni(ctx, s)
  const key = clusterKey(ctx, s)
  if (!ini.trim()) {
    writeFileAtomic(clusterIniPath(ctx, s), newClusterIni({ name: s.name, maxPlayers: 6, pvp: false, caves: s.caves, access: s.access }, s.ports, key))
    changed.push('cluster.ini (made new)')
  } else {
    const r = applyManaged(ini, managedClusterValues({ access: s.access, caves: s.caves, ports: s.ports, clusterKey: key }))
    if (r.changed.length) { writeFileAtomic(clusterIniPath(ctx, s), r.text); changed.push(...r.changed.map(k => `cluster.ini ${k}`)) }
  }
  for (const shard of shardsOf(s)) {
    mkdirSync(shardDir(os, s, shard), { recursive: true })
    const p = serverIniPath(ctx, s, shard)
    const r = applyManaged(read(p), managedServerValues(shard, s.ports))
    if (r.changed.length) { writeFileAtomic(p, r.text); changed.push(...r.changed.map(k => `${shard} server.ini ${k}`)) }
    // the world settings only count for a new world; once it exists the game keeps the file
    if (!worldExists(ctx, s, shard)) writeFileAtomic(join(shardDir(os, s, shard), 'worldgenoverride.lua'), worldgenOverride(shard, s.world))
  }
  // the caves load the same mods as the surface
  if (s.caves) {
    const m = modOverridesPath(ctx, s, 'master')
    const c = modOverridesPath(ctx, s, 'caves')
    if (existsSync(m)) { if (read(m) !== read(c)) copyFileSync(m, c) } else rmSync(c, { force: true })
  }
  return changed
}

// The server token: written for the start of an online server, removed again when it stops
// (a home-network server never gets one). Never in snapshots (shared/saves.ts NOT_SAVED)
export function storedToken(ctx: CoreContext, s: StoredServer): { token?: string; unreadable?: boolean } {
  if (!ctx.secrets) return {}
  try { const t = ctx.secrets.get(tokenKey(s.id)); return t ? { token: t } : {} } catch { return { unreadable: true } }
}

export function writeTokenFile(ctx: CoreContext, s: StoredServer) {
  const p = tokenFilePath(ctx, s)
  const t = s.access === 'internet' ? storedToken(ctx, s).token : undefined
  if (!t) { rmSync(p, { force: true }); return false }
  // only this user may read it, from the moment it exists (the rename replaces any older file)
  writeFileAtomic(p, t, ctx.os === 'win32' ? undefined : 0o600)
  return true
}

export function removeTokenFile(ctx: CoreContext, s: StoredServer) {
  rmSync(tokenFilePath(ctx, s), { force: true })
}
