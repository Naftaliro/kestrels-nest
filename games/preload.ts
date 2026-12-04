// Each game's preload API, for core/main/preload.ts. The core hands every game an ipcRenderer
// scoped to game:<id>:* and exposes what it returns as window.hub.games.<id>.

import type { GameIpcRenderer } from '../shared/games/types'
import { pzPreload } from './pz/preload'
import { valheimPreload } from './valheim/preload'
import { palworldPreload } from './palworld/preload'
import { lethalCompanyPreload } from './lethalcompany/preload'
import { repoPreload } from './repo/preload'
import { terrariaPreload } from './terraria/preload'
import { worldboxPreload } from './worldbox/preload'
import { sevenDaysPreload } from './sevendays/preload'
import { satisfactoryPreload } from './satisfactory/preload'
import { dstPreload } from './dst/preload'

export const GAME_PRELOADS: Record<string, (ipc: GameIpcRenderer) => unknown> = {
  pz: pzPreload,
  valheim: valheimPreload,
  palworld: palworldPreload,
  lethalcompany: lethalCompanyPreload,
  repo: repoPreload,
  terraria: terrariaPreload,
  worldbox: worldboxPreload,
  sevendays: sevenDaysPreload,
  satisfactory: satisfactoryPreload,
  dst: dstPreload,
}
