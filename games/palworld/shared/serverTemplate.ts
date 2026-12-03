// A data-only description of a SteamCMD dedicated server, written so the core could own the
// type later (docs/PALWORLD.md "Proposals"): the core already has appUpdateArgs, runSteamCmd and
// worthRetrying (core/main/steam/steamcmd.ts); what it lacks is one declarative place per game
// for "which app, which files prove it installed, which ports, how it stops, how it says ready".
// Palworld fills it in below; nothing here touches the disk.

import type { PortSpec } from '../../../shared/games/types'
import { parseAcf } from '../../../shared/steam/acf'
import { DEFAULT_PORTS, PALWORLD_SERVER_APP_ID, SERVER_REQUIRED_FILES, type ServerPlatform } from './constants'
import { joinPath, type FsProbe } from './paths'
import { READY_PATTERN } from './logParser'

export interface SteamServerTemplate {
  appId: number
  anonymous: boolean
  /** Host OSes SteamCMD has a depot for. */
  platforms: ServerPlatform[]
  /** Relative to the install folder; all must exist after a good install. */
  requiredFiles: Record<ServerPlatform, string[]>
  /** Rough download size in GB, for the "needs X GB free" check. */
  downloadGb: number
  ports: PortSpec[]
  /** How a graceful stop works; 'admin-api' = the game's own HTTP/RCON API, then kill after stopTimeoutMs. */
  stop: { method: 'admin-api' | 'stdin' | 'sigint' | 'ctrl-c'; stopTimeoutMs: number }
  /** A stdout line that means players can join. */
  readyPattern: RegExp
  /** What a first start creates (config files) that the app should wait for before editing. */
  firstRunCreates: Record<ServerPlatform, string[]>
}

export const PALWORLD_SERVER_TEMPLATE: SteamServerTemplate = {
  appId: PALWORLD_SERVER_APP_ID,
  anonymous: true,
  platforms: ['win32', 'linux'],
  requiredFiles: SERVER_REQUIRED_FILES,
  // measured: 5.5 GB on Windows, 4.6 GB on Linux (v1.0.5)
  downloadGb: 6,
  ports: [
    { port: DEFAULT_PORTS.game, protocol: 'udp', purpose: 'Players join on this port', public: true },
    { port: DEFAULT_PORTS.query, protocol: 'udp', purpose: 'Steam server list (community servers only)', public: true },
    { port: DEFAULT_PORTS.rest, protocol: 'tcp', purpose: 'Admin API the app uses (keep it closed to the internet)' },
  ],
  stop: { method: 'admin-api', stopTimeoutMs: 40_000 },
  readyPattern: READY_PATTERN,
  firstRunCreates: {
    win32: ['Pal/Saved/Config/WindowsServer/PalWorldSettings.ini', 'Pal/Saved/Config/WindowsServer/GameUserSettings.ini', 'Mods/PalModSettings.ini'],
    linux: ['Pal/Saved/Config/LinuxServer/PalWorldSettings.ini', 'Pal/Saved/Config/LinuxServer/GameUserSettings.ini'],
  },
}

export interface InstallCheck {
  ok: boolean
  missing: string[]
  buildId?: string
  /** Plain message when not ok. */
  message?: string
}

/** After SteamCMD: are the files there, and which build is it. */
export function checkInstall(t: SteamServerTemplate, platform: ServerPlatform, dir: string, fs: FsProbe): InstallCheck {
  const missing = t.requiredFiles[platform].filter(f => !fs.exists(joinPath(platform, dir, f)))
  const acf = fs.readText(joinPath(platform, dir, 'steamapps', `appmanifest_${t.appId}.acf`))
  const m = acf ? parseAcf(acf) : null
  const buildId = m?.buildId
  if (!missing.length) return { ok: true, missing, ...(buildId ? { buildId } : {}) }
  return {
    ok: false,
    missing,
    ...(buildId ? { buildId } : {}),
    message: missing.length === t.requiredFiles[platform].length
      ? 'The server isn\'t installed in this folder yet.'
      : 'The server download is incomplete. Install it again (the app checks every file and only fetches what\'s missing).',
  }
}

/** Reads SteamCMD's last words. Lines seen on the real install (2026-12-03). */
export function installOutcome(code: number | null, lines: string[], appId: number): { ok: boolean; message: string } {
  const all = lines.join('\n')
  if (new RegExp(`Success! App '${appId}' fully installed`).test(all)) return { ok: true, message: 'The server is installed.' }
  if (/Missing configuration/i.test(all) || code === 7) return { ok: false, message: 'SteamCMD needed a second go (it updated itself). Try again.' }
  if (/Not enough disk space|0x202/i.test(all)) return { ok: false, message: 'There isn\'t enough free space on that drive.' }
  if (/No subscription|0x6/i.test(all) && /ERROR/i.test(all)) return { ok: false, message: 'Steam wouldn\'t hand out this server anonymously right now. Try again later.' }
  if (/(No Connection|Timeout|connection)/i.test(all) && /ERROR|FAILED/i.test(all)) return { ok: false, message: 'SteamCMD couldn\'t reach Steam. Check the internet connection and try again.' }
  return { ok: false, message: `SteamCMD stopped without finishing (code ${code ?? 'none'}).` }
}
