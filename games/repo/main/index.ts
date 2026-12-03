// R.E.P.O.'s main side: the core's Thunderstore client game with R.E.P.O.'s facts.

import type { GameMain } from '../../../shared/games/types'
import { makeThunderstoreClientGame } from '../../../core/main/mods/thunderstore/clientGame'
import { repoGame } from '../module'
import { REPO_COMMUNITY, REPO_PROCESSES, REPO_SAVE_FOLDER, REPO_STEAM } from '../shared/constants'

export const repoClient = makeThunderstoreClientGame({
  game: repoGame,
  community: REPO_COMMUNITY,
  steam: REPO_STEAM,
  processNames: REPO_PROCESSES,
  saves: { folder: REPO_SAVE_FOLDER, layout: 'subfolders', label: 'Your saves' },
  protonFixId: 'proton-mod-loader',
  updateAdvice: "Steam only offers the newest R.E.P.O., so the game itself can't go back to the old version. Rolling the mods back to the last working setup, or playing without mods, are the fixes until the mod authors catch up. Everyone in the lobby needs the same versions again afterwards: send a new code.",
})

export const repoMain: GameMain = repoClient
