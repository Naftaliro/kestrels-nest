// The window side of each game (GameUi), for core/ui. A game without an entry here (Valheim
// while it's coming soon) gets the core's generic panels and "coming soon" tabs.

import type { GameUi } from '../shared/games/ui'
import { pzUi } from './pz/ui'
import { valheimUi } from './valheim/ui'
import { palworldUi } from './palworld/ui'
import { lethalCompanyUi } from './lethalcompany/ui'
import { repoUi } from './repo/ui'
import { terrariaUi } from './terraria/ui'
import { worldboxUi } from './worldbox/ui'
import { sevenDaysUi } from './sevendays/ui'
import { satisfactoryUi } from './satisfactory/ui'
import { dstUi } from './dst/ui'

export const GAME_UIS: readonly GameUi[] = [pzUi, valheimUi, palworldUi, lethalCompanyUi, repoUi, terrariaUi, worldboxUi, sevenDaysUi, satisfactoryUi, dstUi]

export function gameUi(id: string): GameUi | undefined {
  return GAME_UIS.find(g => g.id === id)
}

// starts loading a game's screens (their own chunk) before its page opens: pointing at the
// game in the sidebar or the library is enough of a hint
export function preloadGameUi(id: string): void {
  void gameUi(id)?.preload?.().catch(() => undefined)
}
