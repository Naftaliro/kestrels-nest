// The Satisfactory dedicated server as a core SteamServerTemplate (shared/steam/serverTemplate.ts):
// which app, which files prove it installed, which ports, how it stops, how it says ready.
// The core installs, checks and updates it from this; nothing here touches the disk.

import { checkServerInstall, installOutcome as coreOutcome, type InstallCheck, type SteamServerTemplate, type TemplateProbe } from '../../../shared/steam/serverTemplate'
import { CONFIG_PLATFORM_DIR, DEFAULT_PORTS, SATISFACTORY_SERVER_APP_ID, SERVER_REQUIRED_FILES, type ServerPlatform } from './constants'
import { READY_PATTERN } from './logParser'
import { serverPorts } from './storedServer'

export type { SteamServerTemplate, InstallCheck } from '../../../shared/steam/serverTemplate'

export const SATISFACTORY_SERVER_TEMPLATE: SteamServerTemplate = {
  appId: SATISFACTORY_SERVER_APP_ID,
  anonymous: true,
  label: 'the Satisfactory server',
  platforms: ['win32', 'linux'],
  requiredFiles: SERVER_REQUIRED_FILES,
  // measured (build 27064768, game 1.2.5.2): 15.6 GB on Windows, 2.8 GB on Linux (WSL2 Ubuntu)
  downloadGb: { win32: 16, linux: 3 },
  ports: serverPorts({ port: DEFAULT_PORTS.game, reliablePort: DEFAULT_PORTS.reliable }),
  // the app saves through the API first, then asks it to shut down (about 5 s on a new world)
  stop: { method: 'admin-api', stopTimeoutMs: 90_000 },
  readyPattern: READY_PATTERN,
  firstRunCreates: {
    win32: [`FactoryGame/Saved/Config/${CONFIG_PLATFORM_DIR.win32}/Engine.ini`],
    linux: [`FactoryGame/Saved/Config/${CONFIG_PLATFORM_DIR.linux}/Engine.ini`],
  },
}

/** After SteamCMD: are the files there, and which build is it. */
export function checkInstall(platform: ServerPlatform, dir: string, fs: TemplateProbe): InstallCheck {
  return checkServerInstall(SATISFACTORY_SERVER_TEMPLATE, platform, dir, fs)
}

/** Reads SteamCMD's last words. */
export function installOutcome(code: number | null, lines: string[]): { ok: boolean; message: string } {
  return coreOutcome({ appId: SATISFACTORY_SERVER_APP_ID, label: SATISFACTORY_SERVER_TEMPLATE.label }, code, lines)
}
