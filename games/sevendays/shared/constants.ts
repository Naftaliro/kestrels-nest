// 7 Days to Die facts used across the module. Sources and how each was checked: docs/SEVENDAYS.md.

export const SEVENDAYS_GAME_ID = 'sevendays'
/** The game (Steam). */
export const SEVENDAYS_CLIENT_APP_ID = 251570
/** 7 Days to Die Dedicated Server (SteamCMD, anonymous login works; Windows and Linux depots). */
export const SEVENDAYS_SERVER_APP_ID = 294420

export type ServerPlatform = 'win32' | 'linux'

/** Folders under steamapps/common (from the app manifests' installdir). */
export const STEAM_INSTALL_DIR = { client: '7 Days To Die', server: '7 Days to Die Dedicated Server' } as const

/**
 * The server program, relative to the install folder. The app starts it directly (never
 * startdedicated.bat / startserver.sh): the bat starts it with `start` and returns at once, and
 * the sh doesn't exec, so neither leaves the app the server's own PID.
 */
export const SERVER_BINARY: Record<ServerPlatform, string> = {
  win32: '7DaysToDieServer.exe',
  linux: '7DaysToDieServer.x86_64',
}

/** Files that prove a folder is a dedicated server install, per OS (checked on the real depots). */
export const SERVER_REQUIRED_FILES: Record<ServerPlatform, string[]> = {
  win32: ['7DaysToDieServer.exe', 'serverconfig.xml', '7DaysToDieServer_Data/Managed/Assembly-CSharp.dll'],
  linux: ['7DaysToDieServer.x86_64', 'serverconfig.xml', '7DaysToDieServer_Data/Managed/Assembly-CSharp.dll'],
}

/** The serverconfig.xml that ships with the server: the app copies it once per server and never edits the original. */
export const SHIPPED_CONFIG = 'serverconfig.xml'

/** What the app keeps per server, inside the server's own data folder (-UserDataFolder). */
export const SERVER_CONFIG_FILE = 'serverconfig.xml'
export const ADMIN_FILE = 'serveradmin.xml'
export const SAVES_DIR = 'Saves'
export const GENERATED_WORLDS_DIR = 'GeneratedWorlds'
export const MODS_DIR = 'Mods'
/** Where the app moves turned-off mods (the game loads every folder in Mods/, so they have to leave it). */
export const DISABLED_MODS_DIR = 'Mods.disabled-by-kestrels-nest'
export const MOD_INFO_FILE = 'ModInfo.xml'

export const DEFAULT_PORTS = {
  game: 26900, // TCP + UDP; the server also uses the next three UDP ports
  web: 8080, // TCP, web dashboard (off unless the user turns it on)
  telnet: 8081, // TCP, admin console the app uses (local only unless the user opts in)
} as const

export const MAX_PLAYERS = 64

/** The game's own worlds (folders under Data/Worlds in the install). Others are generated (RWG). */
export const BUILTIN_WORLDS = ['Navezgane', 'Pregen06k01', 'Pregen06k02', 'Pregen08k01', 'Pregen08k02'] as const

/** Steam branches of the server that people pick (all of them come from SteamCMD's app info). */
export const PUBLIC_BRANCH = 'public'
