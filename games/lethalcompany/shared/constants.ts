// Lethal Company's facts, checked 2026-12-03 against Steam (app 1966720), the Thunderstore
// community "lethal-company" (its package index and ecosystem schema) and the game's files.

import { BEPINEX_ROUTES, GENERIC_BEPINEX_ALIASES, GENERIC_BEPINEX_PACK, type ThunderstoreCommunity } from '../../../shared/mods/thunderstore/community'
import type { SteamClientGame } from '../../../shared/mods/thunderstore/launch'

export const LC_APP_ID = 1966720

// Windows only: Linux plays it through Proton
export const LC_STEAM: SteamClientGame = { appId: LC_APP_ID, installDir: 'Lethal Company', exe: { win32: 'Lethal Company.exe' }, name: 'Lethal Company' }

export const LC_COMMUNITY: ThunderstoreCommunity = {
  id: 'lethal-company',
  gameName: 'Lethal Company',
  // the generic pack (BepInExPack/ in the zip); hundreds of mods still name bbepis' old one
  loader: GENERIC_BEPINEX_PACK,
  loaderAliases: GENERIC_BEPINEX_ALIASES,
  routes: BEPINEX_ROUTES,
  sideCategories: { client: 'Client-side', server: 'Server-side' },
}

// The game's process (Windows, and under Proton: Wine shows the Windows program's name)
export const LC_PROCESSES = ['Lethal Company.exe']

// %USERPROFILE%\AppData\LocalLow\ZeekerssRBLX\Lethal Company: the save files and the game's
// settings; Unity's Player.log is there too and isn't a save
export const LC_SAVE_FOLDER = ['AppData', 'LocalLow', 'ZeekerssRBLX', 'Lethal Company']
