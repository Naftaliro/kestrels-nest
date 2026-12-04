// Satisfactory's Configs tab, file side: a few lines of the server's Engine.ini in the core's
// form editor (UE's ini read and written by our own codec: section names have dots). The
// server writes its ini files back when it stops, so they're only saved while it's stopped
// (writeWhen 'stopped' in the descriptor).
//
// Not Game.ini: the server deletes it when it stops (checked on 1.2.5: MaxPlayers is read at
// start but not written back), so the player limit is the app's own setting (Server tab) and is
// written into Game.ini before every start (server.ts syncMaxPlayers). The server's options and
// the world's game settings go through its API instead (index.ts, settings:*).

import type { ConfigProvider } from '../../../shared/games/types'
import { UE_INI_CODEC } from '../shared/ueIni'
import { getServer, listServers } from './store'
import { installPaths } from './paths'

export const ENGINE_FILE_ID = 'engine'

export const satisfactoryConfigs: ConfigProvider = {
  resolve: async (fileId, scopeId, ctx) => {
    if (!scopeId || fileId !== ENGINE_FILE_ID) return null
    return installPaths(ctx, getServer(ctx, scopeId).installDir).engineIni
  },
  scopes: async (ctx) => listServers(ctx).map(s => ({ id: s.id, label: s.name })),
  codec: (fileId) => (fileId === ENGINE_FILE_ID ? UE_INI_CODEC : null),
}
