// WorldBox (Super Worldbox, Steam app 1206560): the god-sandbox, with NeoModLoader mods and the
// WorldBox Suite. Brought over from WorldBox Studio (github.com/Naftaliro/worldbox-suite, app/),
// which keeps shipping on its own: its libraries are copied into games/worldbox/shared (mods,
// wbox) and games/worldbox/main/studio, never imported across repos. See docs/WORLDBOX.md.
//
// Play through Steam; NeoModLoader and the suite mods (on/off with NML's own switch), other NML
// mods, mod profiles and share codes; the suite mods' settings in forms, Performance mode and
// presets; save slots with world facts, snapshots, restores and Check & repair. Who keeps the
// suite mods up to date (Kestrel's Nest, WorldBox Studio or the old updater) is decided in
// shared/manager.ts so two apps never fight over the same files.

import type { GameDescriptor } from '../../shared/games/types'
import { STEAM_FOLDER, WORLDBOX_APP_ID } from './shared/constants'

export const worldboxGame: GameDescriptor = {
  id: 'worldbox',
  name: 'WorldBox',
  shortName: 'WorldBox',
  status: 'ready',
  art: { accent: 'teal', initials: 'WB', tagline: 'Play god: build worlds, watch kingdoms rise. Mods, settings and world backups.' },
  steamAppId: WORLDBOX_APP_ID,
  platforms: {
    win32: { client: 'native', server: 'unsupported', mods: 'native', note: 'WorldBox has no dedicated server.' },
    linux: { client: 'native', server: 'unsupported', mods: 'native', note: 'Both the Linux build and the Windows build through Proton work: the app finds the game\'s data in either place. WorldBox has no dedicated server.' },
  },
  capabilities: ['launch', 'mods', 'configs', 'saves', 'share'],
  detect: {
    steamFolder: STEAM_FOLDER,
    markers: { win32: ['worldbox.exe'], linux: ['worldbox', 'worldbox.x86_64', 'worldbox.exe'] },
  },
  mods: { sources: ['local', 'workshop'], loader: { id: 'nml', name: 'NeoModLoader' } },
  configs: {
    // the suite's own settings (SuiteHub). Every installed suite mod's settings are added by the
    // main side (one file per settings class, read from the mod's code)
    files: [{
      id: 'suite-settings', label: 'WorldBox Suite (SuiteHub)', format: 'json', scope: 'client',
      help: "SuiteHub's settings file in the game's data folder. The Configs tab shows each suite mod's settings in a form.",
    }],
  },
  roadmap: {
    launch: 'Start WorldBox through Steam.',
    mods: 'NeoModLoader, the WorldBox Suite and other mods, with profiles and share codes.',
    configs: 'Suite mod settings in plain forms, Performance mode and presets.',
    saves: 'Your worlds with backups you can go back to, and Check & repair.',
    share: 'One code with your mod list.',
  },
  // what doesn't work or needs care (shown on the Overview and the website). From docs/WORLDBOX.md (save safety, checks 7 and 13)
  knownLimits: [
    { id: 'close-for-settings', platforms: ['win32', 'linux'],
      text: 'Mod settings and switching mods need WorldBox closed: the game reads them when it starts and writes some back.',
    },
    { id: 'steam-cloud-slots', platforms: ['win32', 'linux'],
      text: 'Steam Cloud brings deleted save slots back, so a backup only goes back into a slot that still has a world in it.',
    },
    { id: 'coop-needs-game', platforms: ['win32', 'linux'],
      text: "There's no dedicated server: co-op runs from the host's game through the CoopHost suite mod. While the host's game is closed, the world stops changing for everyone.",
    },
  ],
}
