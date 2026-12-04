// Where Satisfactory keeps its things in the app's data folder (<userData>/games/satisfactory):
//
//   servers/<id>/server.json      how the app runs the server (storedServer.ts)
//   servers/<id>/mods.json        the mods asked for on this server (the rest are dependencies)
//   servers/<id>/logs/server.log  what the server printed (the one before: server.prev.log)
//   snapshots/<id>/               snapshots of the server's world (its saves only)
//   undo/                         what mod changes replaced, to undo them
//   downloads/                    mod files from ficsit.app (checked by sha256), reused
//   satisfactory.json             the module's own settings (friends' servers from codes)
//
// The dedicated server installs outside it, one folder per server, next to SteamCMD by default.
// Its worlds are NOT in its folder: see shared/saves.ts (one save folder per user, shared).

import { join, dirname } from 'path'
import type { CoreContext } from '../../../shared/games/types'
import { CONFIG_PLATFORM_DIR, MODS_DIR, SERVER_LOG_FILE, SERVER_VERSION_FILE, type ServerPlatform } from '../shared/constants'
import { joinPath } from '../shared/launch'
import { saveGamesDir } from '../shared/saves'

export const platformOf = (ctx: CoreContext): ServerPlatform => (ctx.os === 'win32' ? 'win32' : 'linux')

export const serversDir = (ctx: CoreContext) => join(ctx.dataDir, 'servers')
export const serverDir = (ctx: CoreContext, id: string) => join(serversDir(ctx), id)
export const serverFile = (ctx: CoreContext, id: string) => join(serverDir(ctx, id), 'server.json')
export const modsFile = (ctx: CoreContext, id: string) => join(serverDir(ctx, id), 'mods.json')
export const logFileOf = (ctx: CoreContext, id: string) => join(serverDir(ctx, id), 'logs', 'server.log')
export const snapshotsRoot = (ctx: CoreContext, id: string) => join(ctx.dataDir, 'snapshots', id)
export const undoDir = (ctx: CoreContext) => join(ctx.dataDir, 'undo')
export const downloadsDir = (ctx: CoreContext) => join(ctx.dataDir, 'downloads')
export const settingsFile = (ctx: CoreContext) => join(ctx.dataDir, 'satisfactory.json')

// next to SteamCMD: C:\KestrelsNest\steamcmd -> C:\KestrelsNest\servers\satisfactory\<id>
export const serversInstallRoot = (ctx: CoreContext) => join(dirname(ctx.steamcmdDir || join(ctx.dataDir, 'steamcmd')), 'servers', 'satisfactory')
export const defaultInstallDir = (ctx: CoreContext, id: string) => join(serversInstallRoot(ctx), id)

/** The folder every Satisfactory server of this user saves into (null: no home folder). */
export const saveRootOf = (ctx: CoreContext) => saveGamesDir(platformOf(ctx), process.env)

export function installPaths(ctx: CoreContext, installDir: string) {
  const p = platformOf(ctx)
  const config = joinPath(p, installDir, 'FactoryGame/Saved/Config', CONFIG_PLATFORM_DIR[p])
  return {
    configDir: config,
    engineIni: joinPath(p, config, 'Engine.ini'),
    gameIni: joinPath(p, config, 'Game.ini'),
    serverLog: joinPath(p, installDir, SERVER_LOG_FILE),
    modsDir: joinPath(p, installDir, MODS_DIR),
    versionFile: joinPath(p, installDir, SERVER_VERSION_FILE[p]),
  }
}
