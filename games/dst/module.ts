// Don't Starve Together: dedicated servers made of two worlds (the surface and the caves, each
// its own program, run together), cluster settings and world settings in plain words, Workshop
// mods with their options, snapshots and share codes that tell friends which mods they need.
// Pure logic in games/dst/shared, the main side in games/dst/main, the screens in
// games/dst/ui. Research: docs/DST.md.

import type { GameDescriptor } from '../../shared/games/types'
import { CLUSTER_SCHEMA, SERVER_INI_SCHEMA } from './shared/cluster'
import { DST_CLIENT_APP_ID, DST_SERVER_APP_ID } from './shared/constants'
import { DST_SERVER_TEMPLATE } from './shared/serverTemplate'

export const dstGame: GameDescriptor = {
  id: 'dst',
  name: "Don't Starve Together",
  status: 'ready',
  art: { accent: 'yellow', initials: 'DS', tagline: 'Survive the Constant together, above ground and in the caves.' },
  steamAppId: DST_CLIENT_APP_ID,
  serverSteamAppId: DST_SERVER_APP_ID,
  serverAnonymous: true,
  // the game, its dedicated server and Workshop mods are native on both
  platforms: {
    win32: { client: 'native', server: 'native', mods: 'native' },
    linux: { client: 'native', server: 'native', mods: 'native' },
  },
  capabilities: ['launch', 'server', 'mods', 'configs', 'saves', 'share'],
  detect: {
    steamFolder: "Don't Starve Together",
    markers: { win32: ['bin64/dontstarve_steam_x64.exe'], linux: ['bin64/dontstarve_steam_x64'] },
    serverMarkers: { win32: ['bin64/dontstarve_dedicated_server_nullrenderer_x64.exe'], linux: ['bin64/dontstarve_dedicated_server_nullrenderer_x64'] },
  },
  server: { defaultPorts: DST_SERVER_TEMPLATE.ports },
  mods: { sources: ['workshop'] },
  configs: {
    files: [
      {
        id: 'cluster', label: 'Server settings (cluster.ini)', format: 'ini', scope: 'server', schema: CLUSTER_SCHEMA, writeWhen: 'stopped',
        help: 'Name, password, players, PvP and saving, for both worlds. The worlds read it when they start, so change it while the server is stopped.',
      },
      {
        id: 'master', label: 'Surface world (Master/server.ini)', format: 'ini', scope: 'server', schema: SERVER_INI_SCHEMA, writeWhen: 'stopped',
        help: "The surface world's ports. The app sets them; they're here to look at.",
      },
      {
        id: 'caves', label: 'Caves world (Caves/server.ini)', format: 'ini', scope: 'server', schema: SERVER_INI_SCHEMA, writeWhen: 'stopped',
        help: "The caves world's ports (only when caves are on).",
      },
    ],
  },
  roadmap: {
    launch: "Start Don't Starve Together and join your friends.",
    server: 'Host your own world, with the caves, for friends.',
    mods: 'Workshop mods with their options, in plain forms.',
    configs: 'Server and world settings in simple forms.',
    saves: 'Snapshots of both worlds you can go back to.',
    share: 'One code that tells friends where to join and which mods to get.',
  },
}
