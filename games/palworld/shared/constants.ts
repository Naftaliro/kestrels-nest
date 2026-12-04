// Palworld facts used across the module. Sources and how each was checked: docs/PALWORLD.md.

export const PALWORLD_GAME_ID = 'palworld'
/** The game (Steam). Also the Workshop app id and the breakpad AppID the server prints. */
export const PALWORLD_CLIENT_APP_ID = 1623730
/** Palworld Dedicated Server (SteamCMD, anonymous login works). */
export const PALWORLD_SERVER_APP_ID = 2394010

export type ServerPlatform = 'win32' | 'linux'

/** Folder under steamapps/common (from the app manifests' installdir). */
export const STEAM_INSTALL_DIR = { client: 'Palworld', server: 'PalServer' } as const

/** The launcher scripts/exes in the server root. the app never starts these (see launch.ts). */
export const SERVER_LAUNCHER: Record<ServerPlatform, string> = {
  win32: 'PalServer.exe',
  linux: 'PalServer.sh',
}

/**
 * The real server binary, relative to the server root. PalServer.exe / PalServer.sh only
 * start this with "Pal" as the first argument; starting it directly gives the core the
 * server's own PID (PalServer.exe would leave a parent that dies separately, and
 * PalServer.sh does not `exec`, so a signal to it never reaches the server).
 */
export const SERVER_BINARY: Record<ServerPlatform, string> = {
  win32: 'Pal/Binaries/Win64/PalServer-Win64-Shipping-Cmd.exe',
  linux: 'Pal/Binaries/Linux/PalServer-Linux-Shipping',
}

/** First argument the launchers pass (the UE project name). */
export const SERVER_PROJECT_ARG = 'Pal'

/** Files that prove a folder is a dedicated server install, per OS (checked against both real depots). */
export const SERVER_REQUIRED_FILES: Record<ServerPlatform, string[]> = {
  win32: ['PalServer.exe', 'DefaultPalWorldSettings.ini', 'Pal/Binaries/Win64/PalServer-Win64-Shipping-Cmd.exe'],
  linux: ['PalServer.sh', 'DefaultPalWorldSettings.ini', 'Pal/Binaries/Linux/PalServer-Linux-Shipping', 'linux64/steamclient.so'],
}

/** PalServer.sh copies this before every start; the app does the same as a pre-launch step on Linux. */
export const LINUX_STEAMCLIENT = { from: 'linux64/steamclient.so', to: 'Pal/Binaries/Linux/steamclient.so' } as const

/** Folder name under Pal/Saved/Config. */
export const CONFIG_PLATFORM_DIR: Record<ServerPlatform, string> = {
  win32: 'WindowsServer',
  linux: 'LinuxServer',
}

export const SETTINGS_FILE = 'PalWorldSettings.ini'
export const DEFAULT_SETTINGS_FILE = 'DefaultPalWorldSettings.ini'
export const GAME_USER_SETTINGS_FILE = 'GameUserSettings.ini'
export const SETTINGS_SECTION = '[/Script/Pal.PalGameWorldSettings]'
export const OPTION_SETTINGS_KEY = 'OptionSettings'

/** Saves: <server>/Pal/Saved/SaveGames/0/<world id>/ on a dedicated server. */
export const SERVER_SAVE_ROOT = 'Pal/Saved/SaveGames/0'
/** Written by the server when someone is banned (REST /ban, /BanPlayer). One user id per line. */
export const SERVER_BANLIST = 'Pal/Saved/SaveGames/banlist.txt'
export const WORLD_OPTION_FILE = 'WorldOption.sav'

export const DEFAULT_PORTS = {
  game: 8211, // UDP, the only port friends need forwarded
  query: 27015, // UDP, Steam query (community server list)
  rest: 8212, // TCP, REST admin API (keep it on the LAN, never forward it)
  rcon: 25575, // TCP, deprecated
} as const

export const MAX_PLAYERS = 32

/** Server-side Workshop / mod layout (Windows dedicated server only, experimental). */
export const MODS_DIR = 'Mods'
export const MOD_SETTINGS_FILE = 'Mods/PalModSettings.ini'
export const WORKSHOP_DIR = 'Mods/Workshop'
export const MANAGED_MODS_DIR = 'Mods/ManagedMods'
export const NATIVE_MODS_DIR = 'Mods/NativeMods'
