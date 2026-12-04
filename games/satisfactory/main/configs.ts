// Satisfactory's Configs tab, file side: a few lines of the server's Engine.ini and Game.ini in
// the core's form editor (UE's ini read and written by our own codec: section names have dots).
// The server writes its ini files back when it stops, so they're only saved while it's stopped
// (writeWhen 'stopped' in the descriptor). Game.ini's MaxPlayers is kept in step with the
// app's own copy. The server's options and the world's game settings go through its API
// instead (index.ts, settings:*).

import type { ConfigProvider } from '../../../shared/games/types'
import { UE_INI_CODEC } from '../shared/ueIni'
import { MAX_PLAYERS_KEY } from '../shared/settings'
import { getServer, listServers, updateServer } from './store'
import { installPaths } from './paths'

export const ENGINE_FILE_ID = 'engine'
export const GAME_FILE_ID = 'game'

export const satisfactoryConfigs: ConfigProvider = {
  resolve: async (fileId, scopeId, ctx) => {
    if (!scopeId) return null
    const p = installPaths(ctx, getServer(ctx, scopeId).installDir)
    return fileId === ENGINE_FILE_ID ? p.engineIni : fileId === GAME_FILE_ID ? p.gameIni : null
  },
  scopes: async (ctx) => listServers(ctx).map(s => ({ id: s.id, label: s.name })),
  codec: (fileId) => (fileId === ENGINE_FILE_ID || fileId === GAME_FILE_ID ? UE_INI_CODEC : null),
  afterWrite: async (fileId, scopeId, values, ctx) => {
    if (fileId !== GAME_FILE_ID || !scopeId) return
    const n = Number(values[MAX_PLAYERS_KEY])
    if (values[MAX_PLAYERS_KEY] !== undefined && Number.isInteger(n) && n >= 1 && n <= 64) updateServer(ctx, scopeId, { maxPlayers: n })
  },
}
