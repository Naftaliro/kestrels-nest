// Satisfactory: dedicated servers (install, set up and claimed by the app, started, stopped
// by saving through the server's HTTPS API), the server's options and game settings, a few
// ini settings, snapshots of the server's world, save upload and download, ficsit.app server
// mods with their dependencies, and share codes that carry the mod list. Pure logic in
// games/satisfactory/shared, the main side in games/satisfactory/main, the screens in
// games/satisfactory/ui. Research: docs/SATISFACTORY.md.

import type { GameDescriptor } from '../../shared/games/types'
import { SATISFACTORY_CLIENT_APP_ID, SATISFACTORY_SERVER_APP_ID } from './shared/constants'
import { SATISFACTORY_SERVER_TEMPLATE } from './shared/serverTemplate'
import { ENGINE_INI_SCHEMA } from './shared/settings'

const PLAYER_MODS_NOTE = 'Server mods are installed here from ficsit.app. Players need the same mods: the share code lists them and the Play tab shows what each player is missing. Installing them on players\' PCs from the app is planned; until then players use the Satisfactory Mod Manager.'

export const satisfactoryGame: GameDescriptor = {
  id: 'satisfactory',
  name: 'Satisfactory',
  status: 'ready',
  art: { accent: 'yellow', initials: 'SF', tagline: 'Build factories on an alien planet, together.' },
  steamAppId: SATISFACTORY_CLIENT_APP_ID,
  wand: 'https://www.wemod.com/cheats/satisfactory-trainers',
  serverSteamAppId: SATISFACTORY_SERVER_APP_ID,
  serverAnonymous: true,
  // the game is Windows-only (Linux: Proton; the Epic version isn't supported); the dedicated
  // server has native Windows and Linux builds, and server mods (SML) run on both
  platforms: {
    win32: { client: 'native', server: 'native', mods: 'native', note: PLAYER_MODS_NOTE },
    linux: { client: 'proton', server: 'native', mods: 'native', note: PLAYER_MODS_NOTE },
  },
  capabilities: ['launch', 'server', 'mods', 'configs', 'saves', 'share'],
  detect: {
    steamFolder: 'Satisfactory',
    markers: { win32: ['FactoryGameSteam.exe', 'FactoryGame.exe'], linux: ['FactoryGameSteam.exe', 'FactoryGame.exe'] },
    serverMarkers: { win32: ['FactoryServer.exe'], linux: ['FactoryServer.sh'] },
  },
  server: {
    defaultPorts: SATISFACTORY_SERVER_TEMPLATE.ports,
    // the game has no public list: players add a server by address in its Server Manager
    listing: {
      kind: 'none',
      friendsJoin: "Friends add your server by its address in the game's Server Manager (a share code tells them the address), and the join password.",
      why: 'Satisfactory has no public server list: only people you give your address to can find it (Server Manager, Add Server).',
    },
  },
  mods: { sources: ['custom'] },
  configs: {
    files: [
      {
        id: 'engine', label: 'Saves and network (Engine.ini)', format: 'ini', scope: 'server', schema: ENGINE_INI_SCHEMA, writeWhen: 'stopped',
        help: 'How many autosaves are kept, and network timing. Change it while the server is stopped.',
      },
    ],
  },
  roadmap: {
    launch: 'Start Satisfactory and join your friends in one click.',
    server: 'Host your own factory for friends.',
    mods: 'Server mods from ficsit.app, with everything they need.',
    configs: 'The server\'s options and game settings in simple forms.',
    saves: 'Backups of your factory you can go back to.',
    share: 'One code with the address and the mod list for your friends.',
  },
  // what doesn't work or needs care (shown on the Overview and the website). From docs/SATISFACTORY.md sections 0, 1, 5, 6 and 8
  knownLimits: [
    { id: 'steam-only', platforms: ['win32', 'linux'],
      text: 'Only the Steam version of the game is found and started. Players on the Epic version can still join the same servers.',
    },
    { id: 'claim-and-world', platforms: ['win32', 'linux'],
      text: "A new server has to be claimed (a name and an admin password) and given a world in the game's Server Manager before anyone can play.",
      ourFix: "The app does both through the server's own API the first time it starts.",
    },
    { id: 'player-limit-reset', platforms: ['win32', 'linux'],
      text: 'The server deletes the file with its player limit (Game.ini) every time it stops.',
      ourFix: 'The app keeps the player limit itself and writes it back before every start.',
    },
    { id: 'shared-saves', platforms: ['win32', 'linux'],
      text: "Every Satisfactory server on a PC shares one saves folder, so two servers can't have worlds with the same name. The app checks this when you make or rename one.",
    },
    { id: 'trust-certificate', platforms: ['win32', 'linux'],
      text: "The first time a player joins, the game asks them to trust the server's certificate.",
    },
  ],
}
