// Where Valheim keeps its things in the app's data folder (<userData>/games/valheim):
//
//   servers/<id>/server.json        the server's settings (it has no config file of its own)
//   servers/<id>/save/              -savedir: worlds_local, adminlist.txt, ...
//   servers/<id>/logs/server.log    -logFile (the one before: server.prev.log)
//   servers/<id>/mods/              the server's mod set: BepInEx/ (r2modman layout)
//   snapshots/<id>/                 the server's world snapshots
//   profiles/<id>/                  client mod profiles: profile.json + BepInEx/
//   cache/                          Thunderstore index and package downloads
//   undo/                           what mod installs replaced, to undo them
//
// The dedicated server itself installs outside it (next to SteamCMD by default), since it
// is big and several servers can use one install.

import { join, dirname } from 'path'
import type { CoreContext } from '../../../shared/games/types'
import type { StoredServer } from '../shared/storedServer'

export const serversDir = (ctx: CoreContext) => join(ctx.dataDir, 'servers')
export const serverDir = (ctx: CoreContext, id: string) => join(serversDir(ctx), id)
export const serverFile = (ctx: CoreContext, id: string) => join(serverDir(ctx, id), 'server.json')
export const saveDirOf = (ctx: CoreContext, s: Pick<StoredServer, 'id' | 'saveDir'>) => s.saveDir || join(serverDir(ctx, s.id), 'save')
export const logFileOf = (ctx: CoreContext, id: string) => join(serverDir(ctx, id), 'logs', 'server.log')
export const serverModsDir = (ctx: CoreContext, id: string) => join(serverDir(ctx, id), 'mods')
export const snapshotsRoot = (ctx: CoreContext, id: string) => join(ctx.dataDir, 'snapshots', id)
export const profilesDir = (ctx: CoreContext) => join(ctx.dataDir, 'profiles')
export const profileDir = (ctx: CoreContext, id: string) => join(profilesDir(ctx), id)
export const cacheDir = (ctx: CoreContext) => join(ctx.dataDir, 'cache')
export const undoDir = (ctx: CoreContext) => join(ctx.dataDir, 'undo')
export const settingsFile = (ctx: CoreContext) => join(ctx.dataDir, 'valheim.json')

// next to SteamCMD: C:\KestrelsNest\steamcmd -> C:\KestrelsNest\servers\valheim
export const defaultInstallDir = (ctx: CoreContext) => join(dirname(ctx.steamcmdDir || join(ctx.dataDir, 'steamcmd')), 'servers', 'valheim')
