// Don't Starve Together facts, checked against the real dedicated server (build 27075230,
// version 765779, installed 2026-12-04) and Klei's own scripts. Research: docs/DST.md.

export const DST_CLIENT_APP_ID = 322330
export const DST_SERVER_APP_ID = 343050

export type ServerPlatform = 'win32' | 'linux'

// The 64-bit server in bin64 (Windows and Linux); it's started from its own folder
export const SERVER_BIN_DIR = 'bin64'
export const SERVER_EXE: Record<ServerPlatform, string> = {
  win32: 'dontstarve_dedicated_server_nullrenderer_x64.exe',
  linux: 'dontstarve_dedicated_server_nullrenderer_x64',
}
export const SERVER_REQUIRED_FILES: Record<ServerPlatform, string[]> = {
  win32: [`${SERVER_BIN_DIR}/${SERVER_EXE.win32}`, 'data/databundles/scripts.zip', 'mods/dedicated_server_mods_setup.lua'],
  linux: [`${SERVER_BIN_DIR}/${SERVER_EXE.linux}`, 'data/databundles/scripts.zip', 'mods/dedicated_server_mods_setup.lua'],
}
export const MODS_SETUP_FILE = 'mods/dedicated_server_mods_setup.lua'

// -conf_dir under -persistent_storage_root; the app always passes both, so the server never
// reads or writes the player's own Documents/Klei folder
export const CONF_DIR = 'DoNotStarveTogether'
export const SHARDS = { master: 'Master', caves: 'Caves' } as const
export type ShardId = keyof typeof SHARDS

// Ports. Klei's defaults are 10999 (+10998 for caves), 10888 for the shards, and Steam's
// 27016/8766 per shard; the app moves the Steam ones off 27015-27016 and 8766-8767, which other
// servers (Project Zomboid, Steam's own) often use. LAN-only servers must use 10998-11018
export const DEFAULT_PORTS = {
  master: 10999,
  caves: 11000,
  shard: 10888,
  steamMaster: 27018,
  steamCaves: 27019,
  authMaster: 8768,
  authCaves: 8769,
}
export const LAN_PORT_RANGE: [number, number] = [10998, 11018]
export const AVOID_PORTS = [27015, 27016, 8766, 8767]

// Klei's account page where a server token is made ("Add New Server")
export const TOKEN_PAGE = 'https://accounts.klei.com/account/game/servers?game=DontStarveTogether'

// Where the game itself keeps a player's things (read only: the app never writes there)
export const CLIENT_DATA = {
  win32: ['Documents', 'Klei', 'DoNotStarveTogether'],
  linux: ['.klei', 'DoNotStarveTogether'],
} as const

export const WORKSHOP_URL = (id: string) => `https://steamcommunity.com/sharedfiles/filedetails/?id=${id}`
