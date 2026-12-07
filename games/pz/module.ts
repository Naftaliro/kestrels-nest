// Project Zomboid: the first game, ported from Knox Launcher. Pure data (see
// shared/games/types.ts): the main side is games/pz/main/index.ts, the screens games/pz/ui.

import type { GameDescriptor } from '../../shared/games/types'
import { PZ_SERVER_INI_SCHEMA } from './shared/serverIniSchema'
import { PZ_LISTING } from './shared/listing'

export const pzGame: GameDescriptor = {
  id: 'pz',
  name: 'Project Zomboid',
  shortName: 'Zomboid',
  status: 'ready',
  art: { accent: 'red', initials: 'PZ', tagline: 'This is how you died.' },
  steamAppId: 108600,
  wand: 'https://www.wemod.com/cheats/project-zomboid-trainers',
  serverSteamAppId: 380870,
  serverAnonymous: true,
  // the game runs on macOS too, but its dedicated server and Knox's code are Windows + Linux.
  // Both the game and the dedicated server have native Linux builds
  platforms: {
    win32: { client: 'native', server: 'native', mods: 'native' },
    linux: { client: 'native', server: 'native', mods: 'native' },
  },
  capabilities: ['launch', 'server', 'mods', 'configs', 'saves', 'share'],
  detect: {
    steamFolder: 'ProjectZomboid',
    markers: {
      win32: ['ProjectZomboid64.exe'],
      linux: ['ProjectZomboid64', 'projectzomboid.sh', 'ProjectZomboid64.exe'],
    },
    serverMarkers: {
      win32: ['StartServer64.bat', 'ProjectZomboidServer.bat'],
      linux: ['start-server.sh'],
    },
  },
  server: {
    defaultPorts: [
      { port: 16261, protocol: 'udp', purpose: 'Game', public: true },
      { port: 16262, protocol: 'udp', purpose: 'Game (second port)', public: true },
      { port: 27015, protocol: 'tcp', purpose: 'RCON (stays closed to the internet)' },
    ],
    listing: PZ_LISTING,
  },
  mods: { sources: ['workshop', 'local'] },
  configs: {
    files: [
      {
        id: 'server-ini',
        label: 'Server settings',
        format: 'ini',
        scope: 'server',
        schema: PZ_SERVER_INI_SCHEMA,
        help: "The server's <name>.ini in its data folder. The full list of settings, with the game's own descriptions, is in the Server tab's settings editor.",
      },
      {
        id: 'sandbox',
        label: 'World rules (sandbox)',
        format: 'lua',
        scope: 'server',
        help: 'Zombies, loot, time and the rest of the world rules. The Server tab has a full editor for these; here it opens as text.',
      },
    ],
  },
  // what doesn't work or needs care (shown on the Overview and the website). From docs/GAMES.md (client mod profiles, public listing); docs/LINUX_TEST.txt section 5
  knownLimits: [
    { id: 'workshop-no-versions', platforms: ['win32', 'linux'],
      text: "Workshop mods have no versions: Steam always gives you the newest. So a \"last working setup\" is which mods were on and in what order, not older copies of them.",
    },
    { id: 'steam-server-list', platforms: ['win32', 'linux'],
      text: "A \"Just friends\" server can still show up in Steam's own server list (in the Steam app, not the game), hosting guides say. A password keeps strangers out.",
    },
    { id: 'linux-server-untested', platforms: ['linux'],
      text: "Hosting a server on Linux hasn't been tried on a real Linux PC yet. Tell us how it goes.",
    },
  ],
}
