// Where Palworld keeps things, per OS. Pure: callers pass an FsProbe (the core's fs, or a
// fake tree in tests).
//
// Server (both OSes, relative to the install folder; checked on the real Windows and Linux depots):
//   Pal/Saved/Config/<WindowsServer|LinuxServer>/PalWorldSettings.ini   (created on first start)
//   Pal/Saved/Config/<...>/GameUserSettings.ini                         (DedicatedServerName = world id)
//   Pal/Saved/SaveGames/0/<world id>/                                   (the world)
//   Pal/Saved/SaveGames/banlist.txt
//   Mods/PalModSettings.ini, Mods/Workshop/<any>/Info.json              (Windows server only)
//
// Client saves (one folder per Steam account, then per world):
//   Windows: %LOCALAPPDATA%\Pal\Saved\SaveGames\<SteamID64>\<world id>\
//   Linux:   Palworld has no native Linux client; through Proton the same folder sits in
//            <library>/steamapps/compatdata/1623730/pfx/drive_c/users/steamuser/AppData/Local/...

import type { HostEnv } from '../../../shared/steam/roots'
import {
  CONFIG_PLATFORM_DIR, DEFAULT_SETTINGS_FILE, GAME_USER_SETTINGS_FILE, MANAGED_MODS_DIR, MOD_SETTINGS_FILE,
  PALWORLD_CLIENT_APP_ID, PALWORLD_SERVER_APP_ID, SERVER_BANLIST, SERVER_BINARY, SERVER_REQUIRED_FILES, SERVER_SAVE_ROOT,
  SETTINGS_FILE, STEAM_INSTALL_DIR, WORKSHOP_DIR, NATIVE_MODS_DIR, type ServerPlatform,
} from './constants'

export interface FsProbe {
  exists(path: string): boolean
  /** File contents, or undefined when missing/unreadable. */
  readText(path: string): string | undefined
  /** Entries of a folder, or [] when missing. */
  list?(dir: string): Array<{ name: string; isDirectory: boolean; size?: number; mtimeMs?: number }>
}

/** Joins with the OS separator; forward slashes inside parts are converted on Windows. */
export function joinPath(platform: ServerPlatform, ...parts: string[]): string {
  const sep = platform === 'win32' ? '\\' : '/'
  const cleaned = parts.filter(p => p !== '').map((p, i) => {
    let s = platform === 'win32' ? p.replace(/\//g, '\\') : p
    if (i > 0) s = s.replace(platform === 'win32' ? /^\\+/ : /^\/+/, '')
    if (i < parts.length - 1) s = s.replace(platform === 'win32' ? /\\+$/ : /\/+$/, '')
    return s
  })
  return cleaned.join(sep)
}

export interface ServerPaths {
  binary: string
  defaultSettings: string
  configDir: string
  settings: string
  gameUserSettings: string
  saveRoot: string
  banlist: string
  modSettings: string
  workshopDir: string
  managedModsDir: string
  nativeModsDir: string
  appManifest: string
}

export function serverPaths(platform: ServerPlatform, serverDir: string): ServerPaths {
  const j = (...p: string[]) => joinPath(platform, serverDir, ...p)
  const configDir = j('Pal/Saved/Config', CONFIG_PLATFORM_DIR[platform])
  return {
    binary: j(SERVER_BINARY[platform]),
    defaultSettings: j(DEFAULT_SETTINGS_FILE),
    configDir,
    settings: joinPath(platform, configDir, SETTINGS_FILE),
    gameUserSettings: joinPath(platform, configDir, GAME_USER_SETTINGS_FILE),
    saveRoot: j(SERVER_SAVE_ROOT),
    banlist: j(SERVER_BANLIST),
    modSettings: j(MOD_SETTINGS_FILE),
    workshopDir: j(WORKSHOP_DIR),
    managedModsDir: j(MANAGED_MODS_DIR),
    nativeModsDir: j(NATIVE_MODS_DIR),
    appManifest: j('steamapps', `appmanifest_${PALWORLD_SERVER_APP_ID}.acf`),
  }
}

export function checkServerInstall(platform: ServerPlatform, serverDir: string, fs: FsProbe): { ok: boolean; missing: string[] } {
  const missing = SERVER_REQUIRED_FILES[platform].filter(f => !fs.exists(joinPath(platform, serverDir, f)))
  return { ok: missing.length === 0, missing }
}

// ── Client ──────────────────────────────────────────────────────────────────

export type ClientRuntime = 'windows' | 'proton'

export interface ClientInstall {
  dir: string
  library: string
  runtime: ClientRuntime
}

/** Files of the Steam client install (Windows build; also what Proton runs). */
export const CLIENT_MARKERS = ['Palworld.exe', 'Pal/Binaries/Win64/Palworld-Win64-Shipping.exe']

export function clientInstallDir(platform: ServerPlatform, library: string): string {
  return joinPath(platform, library, 'steamapps/common', STEAM_INSTALL_DIR.client)
}

/** A client install in this Steam library, if there is one. Linux installs are always Proton. */
export function detectClientInstall(platform: ServerPlatform, library: string, fs: FsProbe): ClientInstall | null {
  const dir = clientInstallDir(platform, library)
  if (!CLIENT_MARKERS.some(m => fs.exists(joinPath(platform, dir, m)))) return null
  return { dir, library, runtime: platform === 'win32' ? 'windows' : 'proton' }
}

export interface ClientSaveRoot {
  /** The SaveGames folder that holds one folder per Steam account. */
  path: string
  kind: 'windows' | 'proton'
}

/** Where the client's SaveGames folder may be. Keep the ones that exist. */
export function clientSaveRoots(platform: ServerPlatform, env: HostEnv & { LOCALAPPDATA?: string }, installs: ClientInstall[] = []): ClientSaveRoot[] {
  if (platform === 'win32') {
    const local = env.LOCALAPPDATA ?? (env.USERPROFILE ? `${env.USERPROFILE}\\AppData\\Local` : undefined)
    return local ? [{ path: joinPath('win32', local, 'Pal/Saved/SaveGames'), kind: 'windows' }] : []
  }
  return installs
    .filter(i => i.runtime === 'proton')
    .map(i => ({ path: protonSaveRoot(i.library), kind: 'proton' as const }))
}

export function protonSaveRoot(library: string): string {
  return joinPath('linux', library, `steamapps/compatdata/${PALWORLD_CLIENT_APP_ID}/pfx/drive_c/users/steamuser/AppData/Local/Pal/Saved/SaveGames`)
}

/** Steam Workshop downloads for the game (client side; the server can point at this too). */
export function workshopContentDir(platform: ServerPlatform, library: string): string {
  return joinPath(platform, library, `steamapps/workshop/content/${PALWORLD_CLIENT_APP_ID}`)
}

/** Client mod folders the community tools use (for detection only). */
export function clientModDirs(platform: ServerPlatform, installDir: string) {
  const j = (p: string) => joinPath(platform, installDir, p)
  return {
    /** UE4SS (experimental Palworld build): dwmapi.dll + ue4ss/ next to the game binary. */
    ue4ssProxy: j('Pal/Binaries/Win64/dwmapi.dll'),
    ue4ssDir: j('Pal/Binaries/Win64/ue4ss'),
    /** Lua/C++ UE4SS mods. */
    ue4ssMods: j('Pal/Binaries/Win64/ue4ss/Mods'),
    /** Plain .pak mods. */
    paks: j('Pal/Content/Paks/~mods'),
    /** Blueprint mods loaded by UE4SS's BPModLoader. */
    logicMods: j('Pal/Content/Paks/LogicMods'),
    /** 1.0's own mod manager (same layout as the server). */
    modSettings: j(MOD_SETTINGS_FILE),
  }
}

/** Steam's "accounts" folders under the client's SaveGames: 17-digit SteamID64 names. */
export function listClientAccounts(saveRoot: string, fs: FsProbe): string[] {
  return (fs.list?.(saveRoot) ?? []).filter(e => e.isDirectory && /^\d{17}$/.test(e.name)).map(e => e.name)
}
