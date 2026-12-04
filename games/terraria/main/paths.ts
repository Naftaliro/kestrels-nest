// Where Terraria keeps its things in the app's data folder (<userData>/games/terraria):
//
//   servers/<id>/server.json      how the app runs the server (shared/storedServer.ts)
//   servers/<id>/logs/server.log  what the server printed (the run before: server.prev.log)
//   snapshots/<id>/               the server's world snapshots
//   downloads/                    a download in progress (removed when done)
//   backups/                      the player's own files before the app changed them
//   terraria.json                 the module's own settings (friends' servers from codes)
//
// The servers themselves live outside, one folder each, next to the download tool by default
// (C:\KestrelsNest\steamcmd -> C:\KestrelsNest\servers\terraria\<id>).

import { join, dirname } from 'path'
import type { CoreContext } from '../../../shared/games/types'

export const serversDir = (ctx: CoreContext) => join(ctx.dataDir, 'servers')
export const serverDir = (ctx: CoreContext, id: string) => join(serversDir(ctx), id)
export const serverFile = (ctx: CoreContext, id: string) => join(serverDir(ctx, id), 'server.json')
export const logFileOf = (ctx: CoreContext, id: string) => join(serverDir(ctx, id), 'logs', 'server.log')
export const snapshotsRoot = (ctx: CoreContext, id: string) => join(ctx.dataDir, 'snapshots', id)
export const downloadsDir = (ctx: CoreContext) => join(ctx.dataDir, 'downloads')
export const backupsDir = (ctx: CoreContext) => join(ctx.dataDir, 'backups')
export const settingsFile = (ctx: CoreContext) => join(ctx.dataDir, 'terraria.json')

export const serversInstallRoot = (ctx: CoreContext) => join(dirname(ctx.steamcmdDir || join(ctx.dataDir, 'steamcmd')), 'servers', 'terraria')
export const defaultInstallDir = (ctx: CoreContext, id: string) => join(serversInstallRoot(ctx), id)
