// Valheim's dedicated server as a core SteamServerTemplate (shared/steam/serverTemplate.ts): the
// core installs, checks and updates it (core/main/steam/steamServer.ts) from this. Pure data.

import type { SteamServerTemplate } from '../../../shared/steam/serverTemplate'
import { VALHEIM_SERVER_APP_ID } from './constants'
import { SERVER_REQUIRED_FILES } from './platform'
import { READY_PATTERN } from './logParser'

export const VALHEIM_SERVER_TEMPLATE: SteamServerTemplate = {
  appId: VALHEIM_SERVER_APP_ID,
  anonymous: true,
  label: 'the Valheim server',
  platforms: ['win32', 'linux'],
  requiredFiles: SERVER_REQUIRED_FILES,
  // measured (build 27032955): 2.11 GB on Windows, 2.19 GB on Linux
  downloadGb: { win32: 2, linux: 2 },
  ports: [
    { port: 2456, protocol: 'udp', purpose: 'Game', public: true },
    { port: 2457, protocol: 'udp', purpose: 'Steam query', public: true },
  ],
  // Windows: Ctrl+C to its own console (it saves the world first); Linux: SIGINT (server.ts)
  stop: { method: 'ctrl-c', stopTimeoutMs: 90_000 },
  readyPattern: READY_PATTERN,
}
