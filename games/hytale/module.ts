// Hytale: coming soon. The plan (docs/HYTALE.md): the official dedicated server, downloaded
// with Hypixel's own hytale-downloader on the owner's account, run on a Java 25 runtime the app
// manages, device login shown in the app, updates applied the way the server asks (exit code
// 8, after a snapshot), server mods (plugins and packs) only: Hytale has no client mods, by
// design. Until then the page shows what's coming and the server the app's maker recommends.

import type { GameDescriptor } from '../../shared/games/types'

export const hytaleGame: GameDescriptor = {
  id: 'hytale',
  name: 'Hytale',
  status: 'coming-soon',
  art: { accent: 'sky', initials: 'HY', tagline: 'Host your own Hytale server, with server mods. No client mods needed.' },
  // not on Steam: Hypixel's own launcher
  getGame: { url: 'https://hytale.com', label: 'Get Hytale' },
  platforms: {
    win32: { client: 'native', server: 'native', mods: 'unsupported', note: 'Hytale has no client mods: players get a modded server\'s content by joining.' },
    linux: { client: 'native', server: 'native', mods: 'unsupported', note: 'Hytale has no client mods: players get a modded server\'s content by joining.' },
  },
  capabilities: ['server', 'configs', 'saves', 'share'],
  server: {
    // QUIC over UDP only (the official server manual)
    defaultPorts: [{ port: 5520, protocol: 'udp', purpose: 'Players join on this port', public: true }],
  },
  roadmap: {
    server: "The official Hytale server, downloaded with Hypixel's own tool on your account, Java set up for you, updates when nobody's on.",
    configs: 'Server and world settings in simple forms, changed while the server is stopped.',
    saves: 'World backups before every update and on a schedule.',
    share: 'One code with your address, for friends to join.',
  },
  // from the official server manual and Hypixel's posts (docs/HYTALE.md)
  knownLimits: [
    { id: 'exact-version', platforms: ['win32', 'linux'],
      text: "Players and the server must be on exactly the same Hytale version, so the server has to update as soon as Hytale does. The app will update it when nobody's on.",
    },
    { id: 'udp-only', platforms: ['win32', 'linux'],
      text: 'The server uses UDP port 5520 only. A tunnel for friends outside your home has to carry UDP.',
    },
    { id: 'no-public-list', platforms: ['win32', 'linux'],
      text: "Hytale has no public server list yet, so friends join with your address.",
    },
    { id: 'own-account', platforms: ['win32', 'linux'],
      text: 'A Hytale server signs in with your own Hytale account (a code you approve on hytale.com). Each account can run up to 500 servers.',
    },
  ],
  recommendedServers: [{
    id: 'histatu',
    name: 'Histatu Network',
    address: 'play.histatu.net',
    blurb: 'A legacy Minecraft network reborn for Hytale. Competitive survival, MMO progression, and the first custom co-op raid bosses on Hytale.',
    website: 'https://histatu.net',
    discord: 'https://discord.gg/A6erMb9eBS',
    color: '#89130b',
  }],
}
