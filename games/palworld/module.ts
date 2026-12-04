// Palworld: dedicated servers (install, start, stop through the admin API, players, kick and
// ban), the server's settings in six groups, world snapshots, co-op worlds brought onto a
// server, Windows server mods, and share codes. Pure logic in games/palworld/shared, the main
// side in games/palworld/main, the screens in games/palworld/ui. Research: docs/PALWORLD.md.

import type { GameDescriptor } from '../../shared/games/types'
import { SETTINGS_SCHEMA } from './shared/configSchema'
import { PALWORLD_CLIENT_APP_ID, PALWORLD_SERVER_APP_ID } from './shared/constants'
import { PALWORLD_SERVER_TEMPLATE } from './shared/serverTemplate'
import { PALWORLD_LISTING } from './shared/listing'

export const palworldGame: GameDescriptor = {
  id: 'palworld',
  name: 'Palworld',
  status: 'ready',
  art: { accent: 'sky', initials: 'PW', tagline: 'Catch Pals, build bases, survive together.' },
  steamAppId: PALWORLD_CLIENT_APP_ID,
  serverSteamAppId: PALWORLD_SERVER_APP_ID,
  serverAnonymous: true,
  // the game is Windows-only (Linux: Proton); the dedicated server has native Windows and Linux
  // builds; server mods only load on the Windows server for now ('mods' = the Mods tab here)
  platforms: {
    win32: { client: 'native', server: 'native', mods: 'native' },
    linux: {
      client: 'proton', server: 'native', mods: 'planned',
      note: 'Palworld only loads server mods on its Windows dedicated server for now (Pocketpair calls server mods experimental). Your Linux server runs fine without them; mod support here is planned for when the Linux server gets it.',
    },
  },
  capabilities: ['launch', 'server', 'mods', 'configs', 'saves', 'share'],
  detect: {
    steamFolder: 'Palworld',
    markers: { win32: ['Palworld.exe'], linux: ['Palworld.exe'] },
    serverMarkers: { win32: ['PalServer.exe'], linux: ['PalServer.sh'] },
  },
  server: { defaultPorts: PALWORLD_SERVER_TEMPLATE.ports, listing: PALWORLD_LISTING },
  mods: { sources: ['workshop'] },
  configs: {
    files: [{
      id: 'settings', label: 'Server settings', format: 'ini', scope: 'server', schema: SETTINGS_SCHEMA, writeWhen: 'stopped',
      help: "The server's rules: rates, Pals, death, building, players. The server only reads them when it starts, and writes them back when it stops, so change them while it's stopped.",
    }],
  },
  roadmap: {
    launch: 'Start Palworld and join your friends in one click.',
    server: 'Host your own Palworld world for friends.',
    mods: 'Server mods from the Steam Workshop.',
    configs: 'All the server rules in simple forms.',
    saves: 'Snapshots of your world you can go back to.',
    share: 'One code with the address and the rules for your friends.',
  },
}
