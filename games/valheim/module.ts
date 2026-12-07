// Valheim: dedicated servers (crossplay, join codes, snapshots), mod profiles from
// Thunderstore with BepInEx, configs and share codes. Pure logic in games/valheim/shared, the
// main side in games/valheim/main, the screens in games/valheim/ui.

import type { GameDescriptor } from '../../shared/games/types'
import { SERVER_FORM } from './shared/coreSchemas'
import { VALHEIM_LISTING } from './shared/listing'

export const valheimGame: GameDescriptor = {
  id: 'valheim',
  name: 'Valheim',
  status: 'ready',
  art: { accent: 'teal', initials: 'VH', tagline: 'A brutal exploration and survival game.' },
  steamAppId: 892970,
  wand: 'https://www.wemod.com/cheats/valheim-trainers',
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
    listing: VALHEIM_LISTING,
  },
  mods: { sources: ['thunderstore'], loader: { id: 'bepinex', name: 'BepInEx' } },
  // the server's settings (Valheim has none on disk: the app keeps them as JSON and starts the
  // server with them). Each mod's .cfg is added per server or profile by the main side
  configs: {
    files: [{
      id: 'server', label: 'Server settings', format: 'json', scope: 'server', schema: SERVER_FORM,
      help: 'Valheim has no settings file: these are what the app starts the server with.',
    }],
  },
  roadmap: {
    launch: 'Start Valheim with your mods from here, in one click.',
    server: 'Host your own world for friends: name, password, crossplay, public or friends only.',
    mods: 'Mods from Thunderstore with everything they need, the same list for the server and every player.',
    configs: 'Server and mod settings in simple forms instead of text files.',
    saves: 'Backups of your worlds you can go back to.',
    share: 'One code that gives friends the same mods and the server address.',
  },
  // The example of a labeled fix. Nothing applies it automatically: the app never edits Steam's
  // files, so the Play tab shows the launch option to paste instead (games/valheim/ui/PlayTab).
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
  // what doesn't work or needs care (shown on the Overview and the website). From docs/VALHEIM.md sections 2.3, 11 and 14
  knownLimits: [
    { id: 'crossplay-no-lan', platforms: ['win32', 'linux'],
      text: "With crossplay on, friends join with the join code or your public address. A home-network address (like 192.168.x.x) doesn't work with crossplay.",
    },
    { id: 'no-rollback', platforms: ['win32', 'linux'],
      text: 'Steam has no older Valheim to go back to. When an update breaks mods, roll the mods back to a setup that worked, or play without them until the mod authors catch up.',
    },
    { id: 'crossplay-linux-libraries', platforms: ['linux'],
      text: "A crossplay server on Linux needs two sound libraries, libpulse0 and libpulse-mainloop-glib0. The app tells you when they're missing.",
    },
    { id: 'proton-mods', platforms: ['linux'],
      text: "If you play the Windows version through Proton, mods don't load by themselves.",
      fixId: 'proton-mod-loader',
    },
    { id: 'flatpak-profiles', platforms: ['linux'],
      text: "Steam installed as a Flatpak has to be able to see the mod profile's folder. The Play tab warns you when it can't.",
    },
  ],
}
