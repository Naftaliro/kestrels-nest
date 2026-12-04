// Where Don't Starve Together keeps its things.
//
// In the app's data folder (<userData>/games/dst):
//   servers/<id>/server.json        how the app runs the server (shared/storedServer.ts)
//   servers/<id>/logs/<shard>.log   what each shard printed (the one before: <shard>.prev.log)
//   servers/<id>/game/              -persistent_storage_root: the game's own cluster folder is
//                                   game/DoNotStarveTogether/<id> (cluster.ini, Master/, Caves/)
//   snapshots/<id>/                 the server's snapshots
//   dst.json                        the module's own settings (friends' servers from codes)
//
// Next to SteamCMD (C:\KestrelsNest\steamcmd -> C:\KestrelsNest\servers\...):
//   servers/dst/                    the dedicated server, one install for all of the app's
//                                   DST servers (each is its own cluster folder)
//   servers/dst-workshop/           SteamCMD's Workshop downloads, before the app puts each
//                                   mod where the server looks for it

import { join, dirname } from 'path'
import type { CoreContext } from '../../../shared/games/types'
import type { ShardId } from '../shared/constants'
import { SHARDS } from '../shared/constants'

export const serversDir = (ctx: CoreContext) => join(ctx.dataDir, 'servers')
export const serverDir = (ctx: CoreContext, id: string) => join(serversDir(ctx), id)
export const serverFile = (ctx: CoreContext, id: string) => join(serverDir(ctx, id), 'server.json')
export const logFileOf = (ctx: CoreContext, id: string, shard: ShardId) => join(serverDir(ctx, id), 'logs', `${shard}.log`)
export const dataRootOf = (ctx: CoreContext, id: string) => join(serverDir(ctx, id), 'game')
export const snapshotsRoot = (ctx: CoreContext, id: string) => join(ctx.dataDir, 'snapshots', id)
export const settingsFile = (ctx: CoreContext) => join(ctx.dataDir, 'dst.json')

const besideSteamCmd = (ctx: CoreContext) => join(dirname(ctx.steamcmdDir || join(ctx.dataDir, 'steamcmd')), 'servers')
export const defaultInstallDir = (ctx: CoreContext) => join(besideSteamCmd(ctx), 'dst')
export const workshopCacheDir = (ctx: CoreContext) => join(besideSteamCmd(ctx), 'dst-workshop')

export const shardFolder = (shard: ShardId) => SHARDS[shard]
