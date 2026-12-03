// Finding a Steam game's client install (Windows, native Linux, or the Windows build through
// Proton) and starting it through Steam with a BepInEx profile or without mods. Moved from the
// Valheim module (games/valheim/shared/platform.ts keeps its names) and parameterized by game.
//
// Pure: callers pass an FsProbe (core wraps fs) and the Steam roots.

import { parseVdf, vdfGet } from '../../steam/vdf'
import { FLATPAK_STEAM_ID, type SteamRoot } from '../../steam/roots'

export type OsPlatform = 'win32' | 'linux'

export interface FsProbe {
  exists(path: string): boolean
  /** File contents, or undefined if missing/unreadable. */
  readText(path: string): string | undefined
}

export interface SteamClientGame {
  appId: number
  // the folder under steamapps/common when the manifest doesn't say
  installDir: string
  // the game's program per build. No linux entry: Windows only (Linux plays it through Proton)
  exe: { win32: string; linux?: string }
  // for messages ("Set Steam launch options for Lethal Company to: ...")
  name: string
}

/** Joins with the target platform separator (not the host one): paths are planned for the machine that runs the game. */
export function joinPath(platform: OsPlatform | 'darwin', ...parts: string[]): string {
  const sep = platform === 'win32' ? '\\' : '/'
  return parts.map((p, i) => (i === 0 ? p.replace(/[\\/]+$/, '') : p.replace(/^[\\/]+|[\\/]+$/g, ''))).join(sep)
}

/** Library folders from steamapps/libraryfolders.vdf (new format with "path"/"apps", and the pre-2021 flat format). */
export function parseLibraryFolders(text: string): Array<{ path: string; apps: string[] }> {
  const root = vdfGet(parseVdf(text), 'libraryfolders')
  if (!root || typeof root === 'string') return []
  const out: Array<{ path: string; apps: string[] }> = []
  for (const [k, v] of Object.entries(root)) {
    if (!/^\d+$/.test(k)) continue
    if (typeof v === 'string') out.push({ path: v, apps: [] })
    else {
      const path = vdfGet(v, 'path')
      const apps = vdfGet(v, 'apps')
      if (typeof path === 'string') out.push({ path, apps: apps && typeof apps !== 'string' ? Object.keys(apps) : [] })
    }
  }
  return out
}

export interface AppManifest {
  appId: string
  name?: string
  installDir: string
  buildId?: string
  /** StateFlags 4 = fully installed. */
  stateFlags?: number
}

export function parseAppManifest(text: string): AppManifest | null {
  const st = vdfGet(parseVdf(text), 'AppState')
  if (!st || typeof st === 'string') return null
  const str = (k: string) => { const v = vdfGet(st, k); return typeof v === 'string' ? v : undefined }
  const installDir = str('installdir')
  const appId = str('appid')
  if (!installDir || !appId) return null
  const flags = str('StateFlags')
  return { appId, name: str('name'), installDir, buildId: str('buildid'), stateFlags: flags !== undefined ? Number(flags) : undefined }
}

export type ClientRuntime = 'windows' | 'linux-native' | 'proton'

export interface ClientInstall {
  steamRoot: SteamRoot
  library: string
  gameDir: string
  exe: string
  runtime: ClientRuntime
  buildId?: string
  /** False if the manifest says the app is not fully installed (updating, etc.). */
  fullyInstalled: boolean
}

/**
 * Finds every install of the game reachable from the candidate Steam roots (a Linux user can
 * have native and Flatpak Steam side by side). Libraries are de-duplicated by path because
 * ~/.steam/steam and ~/.local/share/Steam are normally the same folder.
 */
export function detectSteamClientInstalls(platform: OsPlatform, roots: SteamRoot[], fs: FsProbe, game: Pick<SteamClientGame, 'appId' | 'installDir' | 'exe'>): ClientInstall[] {
  const out: ClientInstall[] = []
  const seenLibs = new Set<string>()
  const norm = (p: string) => (platform === 'win32' ? p.replace(/\//g, '\\').replace(/\\+$/, '').toLowerCase() : p.replace(/\/+$/, ''))
  for (const root of roots) {
    if (!fs.exists(root.path)) continue
    const vdf = fs.readText(joinPath(platform, root.path, 'steamapps', 'libraryfolders.vdf'))
      ?? fs.readText(joinPath(platform, root.path, 'config', 'libraryfolders.vdf'))
    let libs: string[] = [root.path]
    if (vdf) {
      try { libs = [root.path, ...parseLibraryFolders(vdf).map((l) => l.path)] } catch { /* keep the root */ }
    }
    for (const lib of libs) {
      const key = norm(lib)
      if (seenLibs.has(key)) continue
      seenLibs.add(key)
      const manifestText = fs.readText(joinPath(platform, lib, 'steamapps', `appmanifest_${game.appId}.acf`))
      if (!manifestText) continue
      let m: AppManifest | null = null
      try { m = parseAppManifest(manifestText) } catch { m = null }
      const gameDir = joinPath(platform, lib, 'steamapps', 'common', m?.installDir ?? game.installDir)
      let runtime: ClientRuntime | null = null
      let exe = ''
      if (platform === 'win32') {
        exe = joinPath(platform, gameDir, game.exe.win32)
        if (fs.exists(exe)) runtime = 'windows'
      } else {
        const native = game.exe.linux ? joinPath(platform, gameDir, game.exe.linux) : null
        const win = joinPath(platform, gameDir, game.exe.win32)
        if (native && fs.exists(native)) { runtime = 'linux-native'; exe = native }
        else if (fs.exists(win)) { runtime = 'proton'; exe = win }
      }
      if (!runtime) continue
      out.push({
        steamRoot: root, library: lib, gameDir, exe, runtime, buildId: m?.buildId,
        fullyInstalled: m?.stateFlags === undefined ? true : (m.stateFlags & 4) === 4,
      })
    }
  }
  return out
}

/** Converts a Linux path to the path the Windows build sees under Proton (Wine maps / to Z:). */
export function toWinePath(posixPath: string): string {
  return 'Z:' + posixPath.replace(/\//g, '\\')
}

// The launch option that makes Wine load the mod loader's winhttp.dll (see protonFix.ts)
export const PROTON_LOADER_LAUNCH_OPTION = 'WINEDLLOVERRIDES="winhttp=n,b" %command%'

export interface ClientLaunchSpec {
  /** Starts (or signals) Steam with -applaunch; core resolves `steam` on PATH for native Linux. */
  exe: string
  args: string[]
  /**
   * Steam launch options the user must set once (Properties > General > Launch options) for
   * this to work. Undefined on Windows (winhttp.dll needs none).
   */
  launchOptions?: string
  warnings: string[]
}

export interface ClientLaunchOptions {
  /** true: load BepInEx; false: force vanilla even if BepInEx is installed in the game folder. */
  modded: boolean
  /** Profile folder holding BepInEx/ (r2modman style). Omit when BepInEx is in the game folder. */
  profileDir?: string
  extraArgs?: string[]
  /**
   * Proton: the winhttp override is already in the game's Proton prefix (our fix), so no
   * launch option is needed.
   */
  protonOverrideInPrefix?: boolean
}

/**
 * Launches through Steam (needed for Steam auth and overlay) and passes Doorstop 4 switches as
 * game arguments:
 *  - Windows: winhttp.dll in the game folder reads --doorstop-* from the command line.
 *  - Linux native: Steam must run start_game_bepinex.sh (launch option), which parses
 *    --doorstop-* and sets DOORSTOP_* / LD_PRELOAD.
 *  - Proton: Wine must load the native winhttp.dll (WINEDLLOVERRIDES, or the override in the
 *    prefix), and the profile path is given as a Z:\ path.
 */
export function clientLaunch(install: ClientInstall, game: Pick<SteamClientGame, 'appId' | 'name'>, o: ClientLaunchOptions): ClientLaunchSpec {
  const warnings: string[] = []
  const doorstop: string[] = []
  if (!o.modded) doorstop.push('--doorstop-enabled', 'false')
  else if (o.profileDir) {
    const target = install.runtime === 'windows'
      ? joinPath('win32', o.profileDir, 'BepInEx', 'core', 'BepInEx.Preloader.dll')
      : install.runtime === 'proton'
        ? toWinePath(joinPath('linux', o.profileDir, 'BepInEx', 'core', 'BepInEx.Preloader.dll'))
        : joinPath('linux', o.profileDir, 'BepInEx', 'core', 'BepInEx.Preloader.dll')
    doorstop.push('--doorstop-enabled', 'true', '--doorstop-target-assembly', target)
  }
  const gameArgs = [...doorstop, ...(o.extraArgs ?? [])]
  const applaunch = ['-applaunch', String(game.appId), ...gameArgs]

  let exe: string
  let args: string[]
  switch (install.steamRoot.flavor) {
    case 'windows': exe = joinPath('win32', install.steamRoot.path, 'steam.exe'); args = applaunch; break
    case 'flatpak': exe = 'flatpak'; args = ['run', FLATPAK_STEAM_ID, ...applaunch]; break
    case 'snap': exe = 'snap'; args = ['run', 'steam', ...applaunch]; break
    default: exe = 'steam'; args = applaunch
  }

  let launchOptions: string | undefined
  if (install.runtime === 'linux-native') {
    launchOptions = o.modded ? './start_game_bepinex.sh %command%' : undefined // vanilla works with or without the option set
  } else if (install.runtime === 'proton') {
    launchOptions = o.modded && !o.protonOverrideInPrefix ? PROTON_LOADER_LAUNCH_OPTION : undefined
  }
  if (o.modded && launchOptions) warnings.push(`Set Steam launch options for ${game.name} to: ${launchOptions}`)
  if (o.modded && o.profileDir && install.steamRoot.flavor === 'flatpak') {
    const fpHome = install.steamRoot.path.replace(/\/(\.local\/share|data)\/Steam$/, '')
    if (!o.profileDir.startsWith(fpHome + '/') && !o.profileDir.startsWith(install.library + '/')) {
      warnings.push(`Flatpak Steam cannot see ${o.profileDir} by default; keep profiles under ${fpHome} or grant access with: flatpak override --user --filesystem=${o.profileDir} ${FLATPAK_STEAM_ID}`)
    }
  }
  if (o.modded && !o.profileDir) warnings.push('No profile folder: BepInEx must be installed in the game folder.')
  return { exe, args, launchOptions, warnings }
}
