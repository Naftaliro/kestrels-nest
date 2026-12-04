// WorldBox facts the descriptor, the main side and the screens share. Pure: no Node, Electron
// or DOM (the window bundle imports this).

export const WORLDBOX_APP_ID = 1206560
export const STEAM_FOLDER = 'worldbox'
export const STEAM_RUN_URL = `steam://rungameid/${WORLDBOX_APP_ID}`

// WorldBox Studio, the user's own app for WorldBox (github.com/Naftaliro/worldbox-suite, app/).
// Its Electron userData folder is named after its package ("worldbox-studio"), its Windows
// installer is per-user NSIS (%LOCALAPPDATA%\Programs\worldbox-studio), and it ships the suite
// mods it installs in resources/mod-packs/{mods,expansions}
export const STUDIO = {
  name: 'WorldBox Studio',
  dataFolder: 'worldbox-studio',
  programFolder: 'worldbox-studio',
  exe: { win32: 'WorldBox Studio.exe', linux: 'worldbox-studio' },
  // where the Linux .deb puts it (electron-builder: /opt/<productName>)
  linuxOpt: '/opt/WorldBox Studio',
  packsFolder: 'mod-packs',
  // the label of its switch in Settings (said to the user word for word)
  autoUpdateLabel: 'Keep the WorldBox Suite mods up to date',
} as const

// The old PowerShell install of the suite (before Studio): a scheduled task that pulls the
// repo's main branch every 4 hours and copies the mods into the game
export const LEGACY_TASK = 'WorldBoxSuiteAutoUpdater'

// Where the suite's releases are (the same place Studio updates itself from)
export const SUITE_REPO = 'Naftaliro/worldbox-suite'

// The test hook: a folder that stands in for the whole PC (game, game data, Studio, the old
// updater, a "running" game). Used by the checks with a fake game tree; see main/env.ts
export const TEST_ROOT_ENV = 'KESTRELS_NEST_WORLDBOX_TEST_ROOT'

// Slots the game's load screen shows
export const MAX_SLOTS = 30
