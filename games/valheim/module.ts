// Valheim: registered so it shows in the library, with "coming soon" tabs. Its pure logic is
// being written on the `valheim` branch under games/valheim/shared/ (arg builders, world
// files, config schemas) against this contract; the main side and screens come after.

import type { GameDescriptor } from '../../shared/games/types'

export const valheimGame: GameDescriptor = {
  id: 'valheim',
  name: 'Valheim',
  status: 'coming-soon',
  art: { accent: 'teal', initials: 'VH', tagline: 'A brutal exploration and survival game.' },
  steamAppId: 892970,
  serverSteamAppId: 896660,
  serverAnonymous: true,
  platforms: ['win32', 'linux'],
  capabilities: ['launch', 'server', 'mods', 'configs', 'saves', 'share'],
  detect: {
    steamFolder: 'Valheim',
    markers: { win32: ['valheim.exe'], linux: ['valheim.x86_64'] },
    serverMarkers: { win32: ['valheim_server.exe'], linux: ['valheim_server.x86_64'] },
  },
  server: {
    defaultPorts: [
      { port: 2456, protocol: 'udp', purpose: 'Game', public: true },
      { port: 2457, protocol: 'udp', purpose: 'Steam query', public: true },
    ],
  },
  mods: { sources: ['thunderstore'], loader: { id: 'bepinex', name: 'BepInEx' } },
  roadmap: {
    launch: 'Start Valheim with a mod profile (BepInEx) from here.',
    server: 'Host a dedicated server through SteamCMD (app 896660): world, password, crossplay, public or friends only.',
    mods: 'Thunderstore mods with BepInEx, dependencies resolved, the same list on the server and for every player.',
    configs: 'The server settings and BepInEx mod configs in friendly forms.',
    saves: 'World snapshots (.db and .fwl) with rollback.',
    share: 'One code that gives friends the same mods and the server address.',
  },
}
