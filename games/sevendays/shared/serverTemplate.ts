// The 7 Days to Die dedicated server as a core SteamServerTemplate (shared/steam/serverTemplate.ts).

import type { SteamServerTemplate } from '../../../shared/steam/serverTemplate'
import { DEFAULT_PORTS, SERVER_REQUIRED_FILES, SEVENDAYS_SERVER_APP_ID } from './constants'
import { READY_PATTERN } from './logParser'

export const SEVENDAYS_SERVER_TEMPLATE: SteamServerTemplate = {
  appId: SEVENDAYS_SERVER_APP_ID,
  anonymous: true,
  label: 'the 7 Days to Die server',
  platforms: ['win32', 'linux'],
  requiredFiles: SERVER_REQUIRED_FILES,
  // measured (V3.4.0, build 26310339): 17.9 GB on Windows, about 17 GB on Linux
  downloadGb: { win32: 18, linux: 18 },
  ports: [
    { port: DEFAULT_PORTS.game, protocol: 'tcp', purpose: 'Players join on this port (TCP and UDP)', public: true },
    { port: DEFAULT_PORTS.game, protocol: 'udp', purpose: 'Players join on this port (TCP and UDP)', public: true },
    { port: DEFAULT_PORTS.game + 1, protocol: 'udp', purpose: 'Game traffic', public: true },
    { port: DEFAULT_PORTS.game + 2, protocol: 'udp', purpose: 'Game traffic', public: true },
    { port: DEFAULT_PORTS.game + 3, protocol: 'udp', purpose: 'Game traffic', public: true },
    { port: DEFAULT_PORTS.telnet, protocol: 'tcp', purpose: 'Admin console the app uses (keep it closed to the internet)', localOnly: true },
  ],
  // the app asks over the admin console: warning, save, shutdown (about 5 s on a small world)
  stop: { method: 'admin-api', stopTimeoutMs: 120_000 },
  readyPattern: READY_PATTERN,
}
