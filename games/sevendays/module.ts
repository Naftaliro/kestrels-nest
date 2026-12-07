// 7 Days to Die: dedicated servers (install from Steam, start, save and stop through the admin
// console, players), serverconfig.xml in plain words with the V3 game-rules code, world
// snapshots, modlets (zip or folder, on/off, who needs them, the anti-cheat), share codes that
// list the mods friends need. Pure logic in games/sevendays/shared, the main side in
// games/sevendays/main, the screens in games/sevendays/ui. Research: docs/SEVENDAYS.md.

import type { GameDescriptor } from '../../shared/games/types'
import { SERVERCONFIG_SCHEMA } from './shared/configSchema'
import { SEVENDAYS_CLIENT_APP_ID, SEVENDAYS_SERVER_APP_ID } from './shared/constants'
import { SEVENDAYS_SERVER_TEMPLATE } from './shared/serverTemplate'
import { SEVENDAYS_LISTING } from './shared/listing'

export const sevenDaysGame: GameDescriptor = {
  id: 'sevendays',
  name: '7 Days to Die',
  shortName: '7 Days',
  status: 'ready',
  art: { accent: 'red', initials: '7D', tagline: 'Scavenge by day, survive the horde by night.' },
  steamAppId: SEVENDAYS_CLIENT_APP_ID,
  wand: 'https://www.wemod.com/cheats/7-days-to-die-trainers',
  serverSteamAppId: SEVENDAYS_SERVER_APP_ID,
  serverAnonymous: true,
  // the game, its dedicated server and modlets all have native Windows and Linux builds
  platforms: {
    win32: { client: 'native', server: 'native', mods: 'native' },
    linux: { client: 'native', server: 'native', mods: 'native' },
  },
  capabilities: ['launch', 'server', 'mods', 'configs', 'saves', 'share'],
  detect: {
    steamFolder: '7 Days To Die',
    markers: { win32: ['7DaysToDie.exe', '7dLauncher.exe'], linux: ['7DaysToDie.x86_64', '7DaysToDie.sh'] },
    serverMarkers: { win32: ['7DaysToDieServer.exe'], linux: ['7DaysToDieServer.x86_64'] },
  },
  server: { defaultPorts: SEVENDAYS_SERVER_TEMPLATE.ports, listing: SEVENDAYS_LISTING },
  mods: { sources: ['local', 'nexus'] },
  configs: {
    files: [{
      id: 'serverconfig', label: 'Server settings', format: 'xml', gameCodec: true, scope: 'server', schema: SERVERCONFIG_SCHEMA,
      help: 'The server reads these when it starts: changes take effect at the next start. Difficulty and most game rules are one code since V3.0 (Game rules).',
    }],
  },
  roadmap: {
    launch: 'Start 7 Days to Die and join your friends in one click.',
    server: 'Host your own 7 Days to Die world for friends.',
    mods: 'Modlets from a zip or folder, with who needs them.',
    configs: 'All the server settings in simple forms.',
    saves: 'Backups of your world you can go back to.',
    share: 'One code with the address and the mods your friends need.',
  },
  // what doesn't work or needs care (shown on the Overview and the website). From docs/SEVENDAYS.md sections 0, 2, 5 and 8
  knownLimits: [
    { id: 'code-mods-need-eac-off', platforms: ['win32', 'linux'],
      text: "Mods with program code (.dll files) only load with EasyAntiCheat off on the server. Players then start the game with \"Launch game without EAC\", and console players and crossplay can't join.",
    },
    { id: 'crossplay-rules', platforms: ['win32', 'linux'],
      text: 'Crossplay needs EasyAntiCheat on, no mods, and at most 8 players.',
    },
    { id: 'same-version', platforms: ['win32', 'linux'],
      text: 'Players need the same game version (Steam branch) as the server.',
    },
    { id: 'who-needs-mods', platforms: ['win32', 'linux'],
      text: 'Only mods that change game rules (XML) reach players by themselves. Anything with pictures, sounds, models or code has to be installed by every player. The Mods tab says which is which.',
    },
  ],
}
