// Terraria: dedicated servers in two kinds, picked when the server is made: "Vanilla" (Re-Logic's
// own server from terraria.org, Terraria 1.4.5+) and "Modded (tModLoader)" (tModLoader's own
// release from GitHub, still on Terraria 1.4.4, with the .NET runtime it asks for). New worlds
// (size, difficulty, evil, seed) or one from your game; start, stop with "exit" (saves first),
// players from the console; serverconfig.txt in forms; world snapshots (.wld and .twld);
// tModLoader Workshop mods on the server, your own tModLoader matched to it; share codes with
// the exact mod list. Pure logic in games/terraria/shared, the main side in
// games/terraria/main, the screens in games/terraria/ui. Research: docs/TERRARIA.md.

import type { GameDescriptor } from '../../shared/games/types'
import { SERVERCONFIG_SCHEMA } from './shared/configSchema'
import { DEFAULT_PORT, TERRARIA_APP_ID } from './shared/constants'

export const terrariaGame: GameDescriptor = {
  id: 'terraria',
  name: 'Terraria',
  status: 'ready',
  art: { accent: 'green', initials: 'TR', tagline: 'Dig, fight, explore, build. Vanilla or modded with tModLoader.' },
  steamAppId: TERRARIA_APP_ID,
  wand: 'https://www.wemod.com/cheats/terraria-trainers',
  // neither server comes from SteamCMD (see docs/TERRARIA.md): no serverSteamAppId
  platforms: {
    win32: { client: 'native', server: 'native', mods: 'native' },
    linux: { client: 'native', server: 'native', mods: 'native' },
  },
  capabilities: ['launch', 'server', 'mods', 'configs', 'saves', 'share'],
  detect: {
    steamFolder: 'Terraria',
    markers: { win32: ['Terraria.exe'], linux: ['Terraria.bin.x86_64', 'Terraria'] },
  },
  server: {
    defaultPorts: [{ port: DEFAULT_PORT, protocol: 'tcp', purpose: 'Players join on this port', public: true }],
    // vanilla and tModLoader servers have no public list (the app starts tModLoader with -nosteam)
    listing: {
      kind: 'none',
      friendsJoin: 'Friends join with Multiplayer, Join via IP and your address (a share code fills it in), and the password.',
      why: 'Terraria has no public server list: only people you give your address to can join (Multiplayer, Join via IP).',
    },
  },
  mods: { sources: ['workshop'], loader: { id: 'tmodloader', name: 'tModLoader' } },
  configs: {
    files: [{
      id: 'serverconfig', label: 'Server settings', format: 'kv', scope: 'server', schema: SERVERCONFIG_SCHEMA,
      help: "The server's serverconfig.txt: join password, message of the day, Journey powers and more. The server reads it when it starts. World, port and players are on the Server tab.",
    }],
  },
  compatFixes: [{
    id: 'portable-server',
    capability: 'server',
    platforms: ['win32'],
    title: 'Run the vanilla server without Microsoft XNA',
    explanation: "Terraria's Windows server needs Microsoft XNA Framework 4.0, which Steam installs with the game. On a PC without it the server can't start. Our fix runs the build Re-Logic ships for Linux (it doesn't need XNA, and comes in the same official download) on Windows.",
    status: 'experimental',
    changes: ['Starts portable\\TerrariaServer.exe (from the official download) instead of TerrariaServer.exe, with -nogns (the older networking: players join by IP as usual; Steam and crossplay joining are not available)'],
    undo: 'Turning it off starts the normal Windows server again. Nothing else is changed.',
  }, {
    id: 'no-icu',
    capability: 'server',
    platforms: ['linux'],
    title: 'Run modded servers without the ICU library',
    explanation: "tModLoader runs on .NET, which stops right away on a Linux system without ICU (libicu), a common library some minimal systems leave out. Installing ICU is the normal way. Our fix starts tModLoader in .NET's invariant mode instead, which doesn't need it.",
    status: 'tested',
    changes: ['Starts modded servers with DOTNET_SYSTEM_GLOBALIZATION_INVARIANT=1 and DOTNET_SYSTEM_GLOBALIZATION_PREDEFINED_CULTURES_ONLY=0 (dates and numbers in the server\'s own messages use one neutral format; the game works the same)'],
    undo: 'Turning it off starts modded servers the normal way again (they need ICU then). Nothing else is changed.',
  }],
  roadmap: {
    launch: 'Start Terraria or tModLoader and join your friends.',
    server: 'Host a vanilla or modded world for friends.',
    mods: 'tModLoader mods from the Steam Workshop, on the server and for your friends.',
    configs: 'Server settings in simple forms.',
    saves: 'Backups of your world you can go back to.',
    share: 'One code with the address and the exact mod list.',
  },
  // what doesn't work or needs care (shown on the Overview and the website). From docs/TERRARIA.md sections 1, 2 and 3
  knownLimits: [
    { id: 'client-matches-server', platforms: ['win32', 'linux'],
      text: 'Vanilla Terraria and tModLoader are two separate games on Steam. Players need the one that matches the server.',
    },
    { id: 'tml-new-worlds', platforms: ['win32', 'linux'],
      text: "tModLoader can't load worlds made with Terraria 1.4.5 or newer. The app won't start a modded server with one, and says why.",
    },
    { id: 'steam-cloud-worlds', platforms: ['win32', 'linux'],
      text: "Worlds kept only in Steam Cloud aren't seen until the game copies them down to this PC.",
    },
    { id: 'xna', platforms: ['win32'],
      text: "The vanilla server on Windows needs Microsoft XNA Framework 4.0, which Steam installs along with the game. Without it, the server can't start.",
      fixId: 'portable-server',
    },
    { id: 'icu', platforms: ['linux'],
      text: "tModLoader servers need the ICU library (libicu). Desktop Linux usually has it; minimal and server installs often don't. The app shows the install command for your distro.",
      fixId: 'no-icu',
    },
  ],
}
