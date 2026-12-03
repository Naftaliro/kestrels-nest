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
  // native Linux builds of the game and the dedicated server; BepInEx has a Linux loader
  platforms: {
    win32: { client: 'native', server: 'native', mods: 'native' },
    linux: { client: 'native', server: 'native', mods: 'native' },
  },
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
    launch: 'Start Valheim with your mods from here, in one click.',
    server: 'Host your own world for friends: name, password, crossplay, public or friends only.',
    mods: 'Mods from Thunderstore with everything they need, the same list for the server and every player.',
    configs: 'Server and mod settings in simple forms instead of text files.',
    saves: 'Snapshots of your worlds you can go back to.',
    share: 'One code that gives friends the same mods and the server address.',
  },
  // The example of a labeled fix (a stub: nothing applies it until Valheim's main side exists).
  // Real problem: under Proton, Wine loads its own winhttp.dll, so the mod loader never starts
  compatFixes: [
    {
      id: 'proton-mod-loader',
      capability: 'mods',
      platforms: ['linux'],
      title: 'Load mods when Valheim runs through Proton',
      explanation: "If you play Valheim's Windows version through Proton, mods don't load: Wine skips the file the mod loader starts from. Our fix tells Proton to use that file.",
      status: 'experimental',
      changes: ["Adds WINEDLLOVERRIDES=\"winhttp=n,b\" to Valheim's launch options in Steam"],
      undo: 'Turning it off removes that launch option again; nothing else is changed.',
    },
  ],
}
