// Palworld's dedicated server as a core SteamServerTemplate (shared/steam/serverTemplate.ts):
// which app, which files prove it installed, which ports, how it stops, how it says ready.
// The core installs, checks and updates it from this; nothing here touches the disk.

import { checkServerInstall, installOutcome as coreOutcome, type InstallCheck, type SteamServerTemplate } from '../../../shared/steam/serverTemplate'
import { DEFAULT_PORTS, PALWORLD_SERVER_APP_ID, SERVER_REQUIRED_FILES, type ServerPlatform } from './constants'
import type { FsProbe } from './paths'
import { READY_PATTERN } from './logParser'

export type { SteamServerTemplate, InstallCheck } from '../../../shared/steam/serverTemplate'

export const PALWORLD_SERVER_TEMPLATE: SteamServerTemplate = {
  appId: PALWORLD_SERVER_APP_ID,
  anonymous: true,
  label: 'the Palworld server',
  platforms: ['win32', 'linux'],
  requiredFiles: SERVER_REQUIRED_FILES,
  // measured: 5.5 GB on Windows, 4.6 GB on Linux (v1.0.5, build 25247047)
  downloadGb: { win32: 6, linux: 5 },
  ports: [
    { port: DEFAULT_PORTS.game, protocol: 'udp', purpose: 'Players join on this port', public: true },
    { port: DEFAULT_PORTS.query, protocol: 'udp', purpose: 'Steam server list (community servers only)', public: true },
    { port: DEFAULT_PORTS.rest, protocol: 'tcp', purpose: 'Admin API the app uses (keep it closed to the internet)', localOnly: true },
  ],
  stop: { method: 'admin-api', stopTimeoutMs: 40_000 },
  readyPattern: READY_PATTERN,
  firstRunCreates: {
    win32: ['Pal/Saved/Config/WindowsServer/PalWorldSettings.ini', 'Pal/Saved/Config/WindowsServer/GameUserSettings.ini', 'Mods/PalModSettings.ini'],
    linux: ['Pal/Saved/Config/LinuxServer/PalWorldSettings.ini', 'Pal/Saved/Config/LinuxServer/GameUserSettings.ini'],
  },
}

/** After SteamCMD: are the files there, and which build is it. */
export function checkInstall(t: SteamServerTemplate, platform: ServerPlatform, dir: string, fs: FsProbe): InstallCheck {
  return checkServerInstall(t, platform, dir, fs)
}

/** Reads SteamCMD's last words. Lines seen on the real install (2026-12-03). */
export function installOutcome(code: number | null, lines: string[], appId: number): { ok: boolean; message: string } {
  return coreOutcome({ appId, label: PALWORLD_SERVER_TEMPLATE.label }, code, lines)
}
