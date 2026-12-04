// The main-process side of each game (GameMain), for core/main. Games marked 'coming-soon'
// in games/index.ts have no main side yet: the core shows their tabs as "coming soon".

import type { GameMain } from '../shared/games/types'
import { pzMain } from './pz/main'
import { valheimMain } from './valheim/main'
import { palworldMain } from './palworld/main'
import { lethalCompanyMain } from './lethalcompany/main'
import { repoMain } from './repo/main'
import { terrariaMain } from './terraria/main'
import { worldboxMain } from './worldbox/main'
import { sevenDaysMain } from './sevendays/main'
import { satisfactoryMain } from './satisfactory/main'
import { dstMain } from './dst/main'

export const GAME_MAINS: readonly GameMain[] = [pzMain, valheimMain, palworldMain, lethalCompanyMain, repoMain, terrariaMain, worldboxMain, sevenDaysMain, satisfactoryMain, dstMain]
