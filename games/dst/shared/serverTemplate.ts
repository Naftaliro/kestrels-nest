// Don't Starve Together's dedicated server as a core SteamServerTemplate: SteamCMD app 343050,
// anonymous, Windows and Linux. One install serves all of the app's DST servers (each server
// is a cluster folder of its own), so the download happens once.

import type { SteamServerTemplate } from '../../../shared/steam/serverTemplate'
import { DEFAULT_PORTS, DST_SERVER_APP_ID, SERVER_REQUIRED_FILES } from './constants'
import { MASTER_READY } from './logParser'

export const DST_SERVER_TEMPLATE: SteamServerTemplate = {
  appId: DST_SERVER_APP_ID,
  anonymous: true,
  label: "the Don't Starve Together server",
  platforms: ['win32', 'linux'],
  requiredFiles: SERVER_REQUIRED_FILES,
  // measured (build 27075230): 4.6 GB on Windows, 4.4 GB on Linux (Workshop mods come on top)
  downloadGb: { win32: 5, linux: 5 },
  ports: [
    { port: DEFAULT_PORTS.master, protocol: 'udp', purpose: 'Players join the surface on this port', public: true },
    { port: DEFAULT_PORTS.caves, protocol: 'udp', purpose: 'Players go down to the caves on this port', public: true },
    { port: DEFAULT_PORTS.steamMaster, protocol: 'udp', purpose: 'Steam server list (surface)', public: true },
    { port: DEFAULT_PORTS.steamCaves, protocol: 'udp', purpose: 'Steam server list (caves)', public: true },
    { port: DEFAULT_PORTS.shard, protocol: 'udp', purpose: 'Link between the surface and the caves (this PC only)', localOnly: true },
  ],
  stop: { method: 'stdin', stopTimeoutMs: 90_000 },
  readyPattern: MASTER_READY,
}
