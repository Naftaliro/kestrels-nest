// Where 7 Days to Die keeps its things in the app's data folder (<userData>/games/sevendays):
//
//   servers/<id>/server.json       how the app starts the server (storedServer.ts)
//   servers/<id>/logs/server.log   the server's own log (-logfile); the one before: server.prev.log
//   snapshots/<id>/                the server's world snapshots
//   undo/                          what mod changes replaced, to undo them
//   sevendays.json                 the module's own settings (friends' servers from codes)
//
// The server program installs outside it, one folder per Steam branch shared by the servers on
// that branch (C:\KestrelsNest\servers\sevendays\game), and each server's own data folder
// (-UserDataFolder: serverconfig.xml, worlds, serveradmin.xml, Mods) sits next to it
// (C:\KestrelsNest\servers\sevendays\<id>).

import { join, dirname } from 'path'
import type { CoreContext } from '../../../shared/games/types'
import { installFolderFor } from '../shared/storedServer'

export const serversDir = (ctx: CoreContext) => join(ctx.dataDir, 'servers')
export const serverDir = (ctx: CoreContext, id: string) => join(serversDir(ctx), id)
export const serverFile = (ctx: CoreContext, id: string) => join(serverDir(ctx, id), 'server.json')
export const logFileOf = (ctx: CoreContext, id: string) => join(serverDir(ctx, id), 'logs', 'server.log')
export const snapshotsRoot = (ctx: CoreContext, id: string) => join(ctx.dataDir, 'snapshots', id)
export const undoDir = (ctx: CoreContext) => join(ctx.dataDir, 'undo')
export const settingsFile = (ctx: CoreContext) => join(ctx.dataDir, 'sevendays.json')

// next to SteamCMD: C:\KestrelsNest\steamcmd -> C:\KestrelsNest\servers\sevendays
export const serversInstallRoot = (ctx: CoreContext) => join(dirname(ctx.steamcmdDir || join(ctx.dataDir, 'steamcmd')), 'servers', 'sevendays')
export const defaultInstallDir = (ctx: CoreContext, branch: string) => join(serversInstallRoot(ctx), installFolderFor(branch))
export const defaultDataDir = (ctx: CoreContext, id: string) => join(serversInstallRoot(ctx), id)
