// OS-specific discovery for Windows and Linux (macOS is out of scope).
//
// Covers: Steam roots (Windows, Linux native, Flatpak, Snap), libraryfolders.vdf,
// appmanifest_892970.acf, the Valheim client install (Windows, Linux native,
// Linux running the Windows build through Proton), client save folders for each
// of those, and how to launch the client through Steam with or without BepInEx.
//
// Pure: callers pass an FsProbe (core wraps fs) and the environment.
// Linux facts marked "unverified" in docs/VALHEIM.md were not checked on a real
// Linux machine; the candidate lists include every known location and detection
// keeps the ones that exist.

import { CLIENT_EXE, STEAM_INSTALL_DIR, VALHEIM_CLIENT_APP_ID } from './constants';
import { defaultSaveDir, joinPath } from './worlds';
import { detectSteamClientInstalls, clientLaunch as coreClientLaunch, type ClientInstall, type ClientLaunchOptions, type ClientLaunchSpec } from '../../../shared/mods/thunderstore/launch';

// generic Steam pieces, now shared (re-exported so the Valheim code and tests read the same)
export { parseVdf } from '../../../shared/steam/vdf';
export type { VdfValue, VdfObject } from '../../../shared/steam/vdf';
export { steamRootCandidates, FLATPAK_STEAM_ID } from '../../../shared/steam/roots';
export type { HostEnv, SteamFlavor, SteamRoot } from '../../../shared/steam/roots';
import { FLATPAK_STEAM_ID } from '../../../shared/steam/roots';
import type { HostEnv, SteamRoot } from '../../../shared/steam/roots';

export type OsPlatform = 'win32' | 'linux';

export type { FsProbe } from '../../../shared/mods/thunderstore/launch';
import type { FsProbe } from '../../../shared/mods/thunderstore/launch';

// ------------------------------------------------------------------ libraries, manifests, client detection
// The generic code moved to the core Thunderstore provider (shared/mods/thunderstore/launch.ts).

export { parseLibraryFolders, parseAppManifest } from '../../../shared/mods/thunderstore/launch';
export type { AppManifest, ClientRuntime, ClientInstall } from '../../../shared/mods/thunderstore/launch';

/** Every Valheim client install reachable from the candidate Steam roots. */
export function detectClientInstalls(platform: OsPlatform, roots: SteamRoot[], fs: FsProbe, appId = VALHEIM_CLIENT_APP_ID): ClientInstall[] {
  return detectSteamClientInstalls(platform, roots, fs, { appId, installDir: STEAM_INSTALL_DIR.client, exe: { win32: CLIENT_EXE.win32, linux: CLIENT_EXE.linux } });
}

// ------------------------------------------------------------------ client save folders

export type SaveDirKind = 'windows' | 'linux-native' | 'flatpak' | 'snap' | 'proton';

export interface SaveDirCandidate {
  path: string;
  kind: SaveDirKind;
  /** True if this location was confirmed on a real machine (see docs/VALHEIM.md). */
  verified: boolean;
}

/** Proton prefix save folder for a library that holds the game. */
export function protonSaveDir(library: string, appId = VALHEIM_CLIENT_APP_ID): string {
  return `${library.replace(/\/+$/, '')}/steamapps/compatdata/${appId}/pfx/drive_c/users/steamuser/AppData/LocalLow/IronGate/Valheim`;
}

/**
 * Every place the client may keep characters_local / worlds_local. Detection
 * should keep the ones that exist; more than one can exist (e.g. a player who
 * switched between native and Proton).
 */
export function clientSaveDirCandidates(platform: OsPlatform, env: HostEnv, installs: ClientInstall[] = []): SaveDirCandidate[] {
  if (platform === 'win32') return [{ path: defaultSaveDir('win32', env), kind: 'windows', verified: true }];
  if (!env.HOME) throw new Error('HOME is not set');
  const h = env.HOME.replace(/\/+$/, '');
  const fp = `${h}/.var/app/${FLATPAK_STEAM_ID}`;
  const out: SaveDirCandidate[] = [
    { path: defaultSaveDir('linux', env), kind: 'linux-native', verified: false },
    // Flatpak Steam: HOME is ~/.var/app/<id>; Unity uses $XDG_CONFIG_HOME, else $HOME/.config.
    { path: `${fp}/.config/unity3d/IronGate/Valheim`, kind: 'flatpak', verified: false },
    { path: `${fp}/config/unity3d/IronGate/Valheim`, kind: 'flatpak', verified: false },
    { path: `${h}/snap/steam/common/.config/unity3d/IronGate/Valheim`, kind: 'snap', verified: false },
  ];
  if (env.XDG_CONFIG_HOME && env.XDG_CONFIG_HOME !== `${h}/.config`) {
    out.splice(1, 0, { path: `${h}/.config/unity3d/IronGate/Valheim`, kind: 'linux-native', verified: false });
  }
  for (const i of installs) if (i.runtime === 'proton') out.push({ path: protonSaveDir(i.library), kind: 'proton', verified: false });
  const seen = new Set<string>();
  return out.filter((c) => (seen.has(c.path) ? false : (seen.add(c.path), true)));
}

/** Candidates that exist and contain a worlds_local or characters_local folder. */
export function existingClientSaveDirs(cands: SaveDirCandidate[], fs: FsProbe, platform: OsPlatform): SaveDirCandidate[] {
  return cands.filter((c) => fs.exists(joinPath(platform, c.path, 'worlds_local')) || fs.exists(joinPath(platform, c.path, 'characters_local')));
}

// ------------------------------------------------------------------ client launch (through Steam)

export { toWinePath } from '../../../shared/mods/thunderstore/launch';
export type { ClientLaunchSpec, ClientLaunchOptions } from '../../../shared/mods/thunderstore/launch';

/** Starts Valheim through Steam with or without BepInEx (see the core's clientLaunch). */
export function clientLaunch(install: ClientInstall, o: ClientLaunchOptions): ClientLaunchSpec {
  return coreClientLaunch(install, { appId: VALHEIM_CLIENT_APP_ID, name: 'Valheim' }, o);
}

/** Where to keep mod profiles so the game can read them (matters for Flatpak). */
export function suggestedProfilesRoot(platform: OsPlatform, env: HostEnv, install?: ClientInstall, appDataDir?: string): string {
  if (install?.steamRoot.flavor === 'flatpak') {
    return `${install.steamRoot.path.replace(/\/(\.local\/share|data)\/Steam$/, '')}/kestrels-nest-profiles/valheim`;
  }
  if (appDataDir) return joinPath(platform, appDataDir, 'profiles', 'valheim');
  if (platform === 'win32') {
    if (!env.USERPROFILE) throw new Error('USERPROFILE is not set');
    return `${env.USERPROFILE}\\AppData\\Roaming\\kestrels-nest\\profiles\\valheim`;
  }
  if (!env.HOME) throw new Error('HOME is not set');
  return `${env.XDG_DATA_HOME || `${env.HOME.replace(/\/+$/, '')}/.local/share`}/kestrels-nest/profiles/valheim`;
}

// ------------------------------------------------------------------ dedicated server install check

/** Files a working server install must have (checked against real SteamCMD depots 2026-12-03). */
export const SERVER_REQUIRED_FILES: Record<OsPlatform, string[]> = {
  win32: ['valheim_server.exe', 'UnityPlayer.dll', 'steamclient64.dll', 'valheim_server_Data'],
  linux: ['valheim_server.x86_64', 'UnityPlayer.so', 'linux64/steamclient.so', 'valheim_server_Data'],
};

export function checkServerInstall(platform: OsPlatform, exists: (rel: string) => boolean): { ok: boolean; missing: string[] } {
  const missing = SERVER_REQUIRED_FILES[platform].filter((f) => !exists(f));
  return { ok: missing.length === 0, missing };
}

/** SteamCMD arguments for installing/updating the server (core runs steamcmd.exe / steamcmd.sh). */
export function steamCmdServerArgs(installDir: string, o: { validate?: boolean; platformOverride?: OsPlatform } = {}): string[] {
  return [
    ...(o.platformOverride ? ['+@sSteamCmdForcePlatformType', o.platformOverride === 'win32' ? 'windows' : 'linux'] : []),
    '+force_install_dir', installDir,
    '+login', 'anonymous',
    '+app_update', '896660', ...(o.validate ? ['validate'] : []),
    '+quit',
  ];
}

/** Apt packages the Linux server needs (from the Dockerfile Iron Gate ships in the server depot). */
export const LINUX_SERVER_PACKAGES = ['libatomic1', 'libpulse-dev', 'libpulse0'];
