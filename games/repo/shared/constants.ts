// R.E.P.O.'s facts, checked 2026-12-03 against Steam (app 3241660), the Thunderstore community
// "repo" (its package index and ecosystem schema) and the game's files.

import { BEPINEX_ROUTES, GENERIC_BEPINEX_ALIASES, GENERIC_BEPINEX_PACK, type ThunderstoreCommunity } from '../../../shared/mods/thunderstore/community'
import type { SteamClientGame } from '../../../shared/mods/thunderstore/launch'

export const REPO_APP_ID = 3241660

// Windows only: Linux plays it through Proton. Steam's folder is "REPO"
export const REPO_STEAM: SteamClientGame = { appId: REPO_APP_ID, installDir: 'REPO', exe: { win32: 'REPO.exe' }, name: 'R.E.P.O.' }

export const REPO_COMMUNITY: ThunderstoreCommunity = {
  id: 'repo',
  gameName: 'R.E.P.O.',
  // the generic pack (Thunderstore lists BepInEx-BepInExPack for this community); some mods
  // still name bbepis' old one
  loader: GENERIC_BEPINEX_PACK,
  loaderAliases: GENERIC_BEPINEX_ALIASES,
  routes: BEPINEX_ROUTES,
  sideCategories: { client: 'Client-side', server: 'Server-side' },
}

export const REPO_PROCESSES = ['REPO.exe']

// %USERPROFILE%\AppData\LocalLow\semiwork\Repo\saves: one folder per save (.es3 files)
export const REPO_SAVE_FOLDER = ['AppData', 'LocalLow', 'semiwork', 'Repo', 'saves']
