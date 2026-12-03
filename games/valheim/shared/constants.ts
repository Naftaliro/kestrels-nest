// Valheim facts used across the module. Sources are listed in docs/VALHEIM.md.

export const VALHEIM_GAME_ID = 'valheim';
export const VALHEIM_CLIENT_APP_ID = 892970;
export const VALHEIM_SERVER_APP_ID = 896660;
/** The dedicated server reads SteamAppId from the environment; the shipped scripts set it to the client id. */
export const VALHEIM_STEAM_APP_ID_ENV = '892970';

export const THUNDERSTORE_COMMUNITY = 'valheim';
export const BEPINEX_PACK_FULL_NAME = 'denikson-BepInExPack_Valheim';
export const BEPINEX_PACK_ROOT = 'BepInExPack_Valheim';

export const DEFAULT_SERVER_PORT = 2456;

export type Platform = 'win32' | 'linux' | 'darwin';

export const SERVER_EXE: Record<'win32' | 'linux', string> = {
  win32: 'valheim_server.exe',
  linux: 'valheim_server.x86_64',
};

export const CLIENT_EXE: Record<Platform, string> = {
  win32: 'valheim.exe',
  linux: 'valheim.x86_64',
  darwin: 'Valheim.app',
};

/** Folder names under steamapps/common (from the app manifests' installdir). */
export const STEAM_INSTALL_DIR = {
  client: 'Valheim',
  server: 'Valheim dedicated server',
} as const;

/** Files the server creates in its save dir, one platform user id per line. */
export const PERMISSION_LIST_FILES = ['adminlist.txt', 'bannedlist.txt', 'permittedlist.txt'] as const;
export type PermissionListFile = (typeof PERMISSION_LIST_FILES)[number];

export const WORLDS_LOCAL_DIR = 'worlds_local';
export const CHARACTERS_LOCAL_DIR = 'characters_local';
/** Steam Cloud copies of client saves live under <Steam>/userdata/<accountId>/892970/remote/{worlds,characters}. */
export const STEAM_CLOUD_REMOTE_DIRS = { worlds: 'worlds', characters: 'characters' } as const;
