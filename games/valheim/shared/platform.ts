// OS-specific discovery for Windows and Linux (macOS is out of scope for gamehub).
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
import { parseVdf, vdfGet } from '../../../shared/steam/vdf';

// generic Steam pieces, now shared (re-exported so the Valheim code and tests read the same)
export { parseVdf } from '../../../shared/steam/vdf';
export type { VdfValue, VdfObject } from '../../../shared/steam/vdf';
export { steamRootCandidates, FLATPAK_STEAM_ID } from '../../../shared/steam/roots';
export type { HostEnv, SteamFlavor, SteamRoot } from '../../../shared/steam/roots';
import { FLATPAK_STEAM_ID } from '../../../shared/steam/roots';
import type { HostEnv, SteamRoot } from '../../../shared/steam/roots';

export type OsPlatform = 'win32' | 'linux';

export interface FsProbe {
  exists(path: string): boolean;
  /** File contents, or undefined if missing/unreadable. */
  readText(path: string): string | undefined;
}

// ------------------------------------------------------------------ VDF (Valve KeyValues text)

/** Library folders from steamapps/libraryfolders.vdf (new format with "path"/"apps", and the pre-2021 flat format). */
export function parseLibraryFolders(text: string): Array<{ path: string; apps: string[] }> {
  const root = vdfGet(parseVdf(text), 'libraryfolders');
  if (!root || typeof root === 'string') return [];
  const out: Array<{ path: string; apps: string[] }> = [];
  for (const [k, v] of Object.entries(root)) {
    if (!/^\d+$/.test(k)) continue;
    if (typeof v === 'string') out.push({ path: v, apps: [] });
    else {
      const path = vdfGet(v, 'path');
      const apps = vdfGet(v, 'apps');
      if (typeof path === 'string') out.push({ path, apps: apps && typeof apps !== 'string' ? Object.keys(apps) : [] });
    }
  }
  return out;
}

export interface AppManifest {
  appId: string;
  name?: string;
  installDir: string;
  buildId?: string;
  /** StateFlags 4 = fully installed. */
  stateFlags?: number;
}

export function parseAppManifest(text: string): AppManifest | null {
  const st = vdfGet(parseVdf(text), 'AppState');
  if (!st || typeof st === 'string') return null;
  const str = (k: string) => { const v = vdfGet(st, k); return typeof v === 'string' ? v : undefined; };
  const installDir = str('installdir');
  const appId = str('appid');
  if (!installDir || !appId) return null;
  const flags = str('StateFlags');
  return { appId, name: str('name'), installDir, buildId: str('buildid'), stateFlags: flags !== undefined ? Number(flags) : undefined };
}

// ------------------------------------------------------------------ client detection

export type ClientRuntime = 'windows' | 'linux-native' | 'proton';

export interface ClientInstall {
  steamRoot: SteamRoot;
  library: string;
  gameDir: string;
  exe: string;
  runtime: ClientRuntime;
  buildId?: string;
  /** False if the manifest says the app is not fully installed (updating, etc.). */
  fullyInstalled: boolean;
}

/**
 * Finds every Valheim client install reachable from the candidate Steam roots
 * (a Linux user can have native and Flatpak Steam side by side).
 * Libraries are de-duplicated by path because ~/.steam/steam and
 * ~/.local/share/Steam are normally the same folder.
 */
export function detectClientInstalls(platform: OsPlatform, roots: SteamRoot[], fs: FsProbe, appId = VALHEIM_CLIENT_APP_ID): ClientInstall[] {
  const out: ClientInstall[] = [];
  const seenLibs = new Set<string>();
  const norm = (p: string) => (platform === 'win32' ? p.replace(/\//g, '\\').replace(/\\+$/, '').toLowerCase() : p.replace(/\/+$/, ''));
  for (const root of roots) {
    if (!fs.exists(root.path)) continue;
    const vdf = fs.readText(joinPath(platform, root.path, 'steamapps', 'libraryfolders.vdf'))
      ?? fs.readText(joinPath(platform, root.path, 'config', 'libraryfolders.vdf'));
    let libs: string[] = [root.path];
    if (vdf) {
      try { libs = [root.path, ...parseLibraryFolders(vdf).map((l) => l.path)]; } catch { /* keep the root */ }
    }
    for (const lib of libs) {
      const key = norm(lib);
      if (seenLibs.has(key)) continue;
      seenLibs.add(key);
      const manifestText = fs.readText(joinPath(platform, lib, 'steamapps', `appmanifest_${appId}.acf`));
      if (!manifestText) continue;
      let m: AppManifest | null = null;
      try { m = parseAppManifest(manifestText); } catch { m = null; }
      const gameDir = joinPath(platform, lib, 'steamapps', 'common', m?.installDir ?? STEAM_INSTALL_DIR.client);
      let runtime: ClientRuntime | null = null;
      let exe = '';
      if (platform === 'win32') {
        exe = joinPath(platform, gameDir, CLIENT_EXE.win32);
        if (fs.exists(exe)) runtime = 'windows';
      } else {
        const native = joinPath(platform, gameDir, CLIENT_EXE.linux);
        const win = joinPath(platform, gameDir, CLIENT_EXE.win32);
        if (fs.exists(native)) { runtime = 'linux-native'; exe = native; }
        else if (fs.exists(win)) { runtime = 'proton'; exe = win; }
      }
      if (!runtime) continue;
      out.push({
        steamRoot: root, library: lib, gameDir, exe, runtime, buildId: m?.buildId,
        fullyInstalled: m?.stateFlags === undefined ? true : (m.stateFlags & 4) === 4,
      });
    }
  }
  return out;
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

/** Converts a Linux path to the path the Windows build sees under Proton (Wine maps / to Z:). */
export function toWinePath(posixPath: string): string {
  return 'Z:' + posixPath.replace(/\//g, '\\');
}

export interface ClientLaunchSpec {
  /** Starts (or signals) Steam with -applaunch; core resolves `steam` on PATH for native Linux. */
  exe: string;
  args: string[];
  /**
   * Steam launch options the user must set once (Properties > General > Launch
   * options) for this to work. Undefined on Windows (winhttp.dll needs none).
   */
  launchOptions?: string;
  warnings: string[];
}

export interface ClientLaunchOptions {
  /** true: load BepInEx; false: force vanilla even if BepInEx is installed in the game folder. */
  modded: boolean;
  /**
   * Profile folder holding BepInEx/ (r2modman style). Omit when BepInEx is
   * installed in place in the game folder.
   */
  profileDir?: string;
  extraArgs?: string[];
}

/**
 * Launches through Steam (needed for Steam auth and overlay) and passes
 * Doorstop 4 switches as game arguments:
 *  - Windows: winhttp.dll in the game folder reads --doorstop-* from the command line.
 *  - Linux native: Steam must run start_game_bepinex.sh (launch option), which
 *    parses --doorstop-* and sets DOORSTOP_* / LD_PRELOAD.
 *  - Proton: Wine must load the native winhttp.dll (WINEDLLOVERRIDES), and the
 *    profile path is given as a Z:\ path.
 */
export function clientLaunch(install: ClientInstall, o: ClientLaunchOptions): ClientLaunchSpec {
  const warnings: string[] = [];
  const doorstop: string[] = [];
  if (!o.modded) doorstop.push('--doorstop-enabled', 'false');
  else if (o.profileDir) {
    const target = install.runtime === 'windows'
      ? joinPath('win32', o.profileDir, 'BepInEx', 'core', 'BepInEx.Preloader.dll')
      : install.runtime === 'proton'
        ? toWinePath(joinPath('linux', o.profileDir, 'BepInEx', 'core', 'BepInEx.Preloader.dll'))
        : joinPath('linux', o.profileDir, 'BepInEx', 'core', 'BepInEx.Preloader.dll');
    doorstop.push('--doorstop-enabled', 'true', '--doorstop-target-assembly', target);
  }
  const gameArgs = [...doorstop, ...(o.extraArgs ?? [])];
  const applaunch = ['-applaunch', String(VALHEIM_CLIENT_APP_ID), ...gameArgs];

  let exe: string;
  let args: string[];
  switch (install.steamRoot.flavor) {
    case 'windows': exe = joinPath('win32', install.steamRoot.path, 'steam.exe'); args = applaunch; break;
    case 'flatpak': exe = 'flatpak'; args = ['run', FLATPAK_STEAM_ID, ...applaunch]; break;
    case 'snap': exe = 'snap'; args = ['run', 'steam', ...applaunch]; break;
    default: exe = 'steam'; args = applaunch;
  }

  let launchOptions: string | undefined;
  if (install.runtime === 'linux-native') {
    launchOptions = './start_game_bepinex.sh %command%';
    if (!o.modded) launchOptions = undefined; // vanilla works with or without the option set
  } else if (install.runtime === 'proton') {
    launchOptions = o.modded ? 'WINEDLLOVERRIDES="winhttp=n,b" %command%' : undefined;
  }
  if (o.modded && launchOptions) warnings.push(`Set Steam launch options for Valheim to: ${launchOptions}`);
  if (o.modded && o.profileDir && install.steamRoot.flavor === 'flatpak') {
    const fpHome = install.steamRoot.path.replace(/\/(\.local\/share|data)\/Steam$/, '');
    if (!o.profileDir.startsWith(fpHome + '/') && !o.profileDir.startsWith(install.library + '/')) {
      warnings.push(`Flatpak Steam cannot see ${o.profileDir} by default; keep profiles under ${fpHome} or grant access with: flatpak override --user --filesystem=${o.profileDir} ${FLATPAK_STEAM_ID}`);
    }
  }
  if (o.modded && !o.profileDir) warnings.push('No profile folder: BepInEx must be installed in the game folder.');
  return { exe, args, launchOptions, warnings };
}

/** Where to keep mod profiles so the game can read them (matters for Flatpak). */
export function suggestedProfilesRoot(platform: OsPlatform, env: HostEnv, install?: ClientInstall, appDataDir?: string): string {
  if (install?.steamRoot.flavor === 'flatpak') {
    return `${install.steamRoot.path.replace(/\/(\.local\/share|data)\/Steam$/, '')}/gamehub-profiles/valheim`;
  }
  if (appDataDir) return joinPath(platform, appDataDir, 'profiles', 'valheim');
  if (platform === 'win32') {
    if (!env.USERPROFILE) throw new Error('USERPROFILE is not set');
    return `${env.USERPROFILE}\\AppData\\Roaming\\gamehub\\profiles\\valheim`;
  }
  if (!env.HOME) throw new Error('HOME is not set');
  return `${env.XDG_DATA_HOME || `${env.HOME.replace(/\/+$/, '')}/.local/share`}/gamehub/profiles/valheim`;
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
