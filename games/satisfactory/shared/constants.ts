// Satisfactory facts used across the module. How each was checked: docs/SATISFACTORY.md
// (real Windows server build 27064768 = game 1.2.5.2, CL 523335, 2026-12-04).

export const SATISFACTORY_GAME_ID = 'satisfactory'
/** The game on Steam (Epic is out of scope). */
export const SATISFACTORY_CLIENT_APP_ID = 526870
/** Satisfactory Dedicated Server (SteamCMD, anonymous login works, Windows and Linux depots). */
export const SATISFACTORY_SERVER_APP_ID = 1690800

export type ServerPlatform = 'win32' | 'linux'

/** Folder under steamapps/common. */
export const STEAM_INSTALL_DIR = { client: 'Satisfactory', server: 'SatisfactoryDedicatedServer' } as const

/** The launchers in the server root. The app never starts these (see launch.ts). */
export const SERVER_LAUNCHER: Record<ServerPlatform, string> = {
  win32: 'FactoryServer.exe',
  linux: 'FactoryServer.sh',
}

/**
 * The real server program. FactoryServer.exe starts this as a child and FactoryServer.sh doesn't
 * `exec` it, so starting it directly gives the core the server's own PID (a stop by PID reaches
 * it, and nothing is left behind). The -Cmd build writes its log to stdout.
 */
export const SERVER_BINARY: Record<ServerPlatform, string> = {
  win32: 'Engine/Binaries/Win64/FactoryServer-Win64-Shipping-Cmd.exe',
  linux: 'Engine/Binaries/Linux/FactoryServer-Linux-Shipping',
}

/** The UE project name, the first argument the launchers pass. */
export const PROJECT_ARG = 'FactoryGame'

/** JSON with "Changelist" (the game build mods are checked against) and "GameVersion". */
export const SERVER_VERSION_FILE: Record<ServerPlatform, string> = {
  win32: 'Engine/Binaries/Win64/FactoryServer-Win64-Shipping.version',
  linux: 'Engine/Binaries/Linux/FactoryServer-Linux-Shipping.version',
}

export const SERVER_REQUIRED_FILES: Record<ServerPlatform, string[]> = {
  win32: ['FactoryServer.exe', SERVER_BINARY.win32],
  linux: ['FactoryServer.sh', SERVER_BINARY.linux],
}

/** Folder name under FactoryGame/Saved/Config (Engine.ini, Game.ini, GameUserSettings.ini). */
export const CONFIG_PLATFORM_DIR: Record<ServerPlatform, string> = {
  win32: 'WindowsServer',
  linux: 'LinuxServer',
}

/** The server's own log (full verbosity, timestamps), inside the install. */
export const SERVER_LOG_FILE = 'FactoryGame/Saved/Logs/FactoryGame.log'

/** Mods (SML and everything on top) live here, one folder per mod reference. */
export const MODS_DIR = 'FactoryGame/Mods'

export const DEFAULT_PORTS = {
  /** UDP: the game. TCP: the HTTPS API (the game's Server Manager uses it too, so it's public). */
  game: 7777,
  /** TCP: reliable messaging (1.0+). Players can't get past the loading screen without it. */
  reliable: 8888,
} as const

/** Game.ini's default when MaxPlayers isn't set. */
export const DEFAULT_MAX_PLAYERS = 4
export const MAX_PLAYERS = 64

export const STARTING_LOCATIONS = ['Grass Fields', 'Rocky Desert', 'Northern Forest', 'Dune Desert'] as const
export type StartingLocation = typeof STARTING_LOCATIONS[number]

/** The only map (CreateNewGame's mapName). */
export const MAP_NAME = '/Game/FactoryGame/Map/GameLevel01/Persistent_Level'

/** ficsit.app's targets: what a mod version ships for. */
export type ModTargetName = 'Windows' | 'WindowsServer' | 'LinuxServer'
export const SERVER_MOD_TARGET: Record<ServerPlatform, ModTargetName> = { win32: 'WindowsServer', linux: 'LinuxServer' }
/** The game itself (Steam on Windows, and through Proton on Linux). */
export const CLIENT_MOD_TARGET: ModTargetName = 'Windows'
