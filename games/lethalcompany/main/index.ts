// Lethal Company's main side: the core's Thunderstore client game with Lethal Company's facts.

import type { GameMain } from '../../../shared/games/types'
import { makeThunderstoreClientGame } from '../../../core/main/mods/thunderstore/clientGame'
import { lethalCompanyGame } from '../module'
import { LC_COMMUNITY, LC_PROCESSES, LC_SAVE_FOLDER, LC_STEAM } from '../shared/constants'

export const lethalCompanyClient = makeThunderstoreClientGame({
  game: lethalCompanyGame,
  community: LC_COMMUNITY,
  steam: LC_STEAM,
  processNames: LC_PROCESSES,
  saves: { folder: LC_SAVE_FOLDER, layout: 'folder', label: 'Your save files', skip: /\.log$|^Unity$/i },
  protonFixId: 'proton-mod-loader',
  updateAdvice: "Steam only offers the newest Lethal Company, so the game itself can't go back to the old version. Rolling the mods back to the last working setup, or playing without mods, are the fixes until the mod authors catch up. Everyone in the lobby needs the same versions again afterwards: send a new code.",
})

export const lethalCompanyMain: GameMain = lethalCompanyClient
