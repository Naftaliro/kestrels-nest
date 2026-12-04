// Where Palworld keeps its things in the app's data folder (<userData>/games/palworld):
//
//   servers/<id>/server.json      how the app starts the server (storedServer.ts)
//   servers/<id>/logs/server.log  what the server printed (the one before: server.prev.log)
//   snapshots/<id>/               the server's world snapshots
//   undo/                         what mod and world-import changes replaced, to undo them
//   palworld.json                 the module's own settings (friends' servers from codes)
//
// The dedicated server installs outside it, one folder per server (its worlds and its
// settings file live inside the install), next to SteamCMD by default.

import { join, dirname } from 'path'
import type { CoreContext } from '../../../shared/games/types'

export const serversDir = (ctx: CoreContext) => join(ctx.dataDir, 'servers')
export const serverDir = (ctx: CoreContext, id: string) => join(serversDir(ctx), id)
export const serverFile = (ctx: CoreContext, id: string) => join(serverDir(ctx, id), 'server.json')
export const logFileOf = (ctx: CoreContext, id: string) => join(serverDir(ctx, id), 'logs', 'server.log')
export const snapshotsRoot = (ctx: CoreContext, id: string) => join(ctx.dataDir, 'snapshots', id)
export const undoDir = (ctx: CoreContext) => join(ctx.dataDir, 'undo')
export const settingsFile = (ctx: CoreContext) => join(ctx.dataDir, 'palworld.json')

// next to SteamCMD: C:\KestrelsNest\steamcmd -> C:\KestrelsNest\servers\palworld\<id>
export const serversInstallRoot = (ctx: CoreContext) => join(dirname(ctx.steamcmdDir || join(ctx.dataDir, 'steamcmd')), 'servers', 'palworld')
export const defaultInstallDir = (ctx: CoreContext, id: string) => join(serversInstallRoot(ctx), id)
