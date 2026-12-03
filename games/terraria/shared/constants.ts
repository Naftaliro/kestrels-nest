// Terraria facts used across the module. Sources and how each was checked: docs/TERRARIA.md.

export const TERRARIA_GAME_ID = 'terraria'
/** The game on Steam (detection, launching, the Steam store page). */
export const TERRARIA_APP_ID = 105600
/**
 * tModLoader on Steam: a free app of its own (needs Terraria owned to install it in Steam).
 * Also the Workshop app id of every tModLoader mod. SteamCMD's anonymous login does NOT get
 * the program (it says "Success! App '1281930' fully installed." with no files: checked
 * 2026-12-03), but it does download Workshop mods anonymously.
 */
export const TMODLOADER_APP_ID = 1281930

export type ServerPlatform = 'win32' | 'linux'

/** The two kinds of server. People see "Vanilla" and "Modded (tModLoader)". */
export type Variant = 'vanilla' | 'tmodloader'

export const VARIANT_LABEL: Record<Variant, string> = {
  vanilla: 'Vanilla',
  tmodloader: 'Modded (tModLoader)',
}

/** Terraria listens on TCP 7777 (one port for everything). */
export const DEFAULT_PORT = 7777
export const MAX_PLAYERS = 255
export const DEFAULT_PLAYERS = 8

/** Folders under steamapps/common. */
export const STEAM_FOLDER = { game: 'Terraria', tmodloader: 'tModLoader' } as const

// ── Where the server programs come from ─────────────────────────────────────

/** Re-Logic's own list of dedicated server zips: ["terraria-server-1462.zip", ...]. */
export const VANILLA_INDEX_URL = 'https://terraria.org/api/get/dedicated-servers-names'
export const VANILLA_DOWNLOAD_BASE = 'https://terraria.org/api/download/pc-dedicated-server/'
/** Only these hosts may answer (the zip is served by terraria.org itself). */
export const VANILLA_HOSTS = /^(www\.)?terraria\.org$/i

/** tModLoader's releases (the same builds as Steam). Each asset carries a sha256 digest. */
export const TML_RELEASES_URL = 'https://api.github.com/repos/tModLoader/tModLoader/releases?per_page=20'
export const TML_HOSTS = /^(api\.github\.com|github\.com|objects\.githubusercontent\.com|release-assets\.githubusercontent\.com)$/i

/** Microsoft's release list for the .NET runtime tModLoader asks for (sha512 per file). */
export const DOTNET_METADATA_URL = (channel: string) => `https://builds.dotnet.microsoft.com/dotnet/release-metadata/${channel}/releases.json`
export const DOTNET_HOSTS = /^(builds\.dotnet\.microsoft\.com|dotnetcli\.azureedge\.net|dotnetcli\.blob\.core\.windows\.net)$/i

/**
 * The .NET runtime tModLoader 1.4.4 pins (tModLoader.runtimeconfig.json: 8.0.0, roll forward
 * off), with Microsoft's sha512 from releases.json (checked 2026-12-03). Used when the
 * metadata can't be fetched; anything else is looked up.
 */
export const KNOWN_DOTNET: Record<string, Partial<Record<ServerPlatform, { url: string; sha512: string }>>> = {
  '8.0.0': {
    win32: {
      url: 'https://builds.dotnet.microsoft.com/dotnet/Runtime/8.0.0/dotnet-runtime-8.0.0-win-x64.zip',
      sha512: 'b786869739c87ea286ee494fbf72cc92cf0cd91c1f22ede0133a523aa150740dd89cdca6a1530bd1f39d24db4f34939e17e2b0dce3d7efd06e4eced30b530643',
    },
    linux: {
      url: 'https://builds.dotnet.microsoft.com/dotnet/Runtime/8.0.0/dotnet-runtime-8.0.0-linux-x64.tar.gz',
      sha512: '16a93af328bcf61775875f4007c23081e2cb7aa8e2fba724aea6a61bc7ecf7466cc368121b08b58ac3b72f68cb67801c68c6505591eb35f18461db856bb08b37',
    },
  },
}

/** World file versions: 1.4.4.9 (what tModLoader is on) writes 279, 1.4.6.2 writes 329. */
export const WORLD_VERSION = { tml144: 279, vanilla1462: 329 } as const

/** Microsoft XNA Framework 4.0 Refresh: the Windows vanilla server needs it (Steam installs it with the game). */
export const XNA_DOWNLOAD_PAGE = 'https://www.microsoft.com/en-us/download/details.aspx?id=27598'
