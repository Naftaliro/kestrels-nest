// Finding WorldBox: Steam roots and libraries, the game folder (Windows/Linux worldbox_Data,
// macOS worldbox.app), and the Unity persistent data folder with saves and Player.log.
//
// The folder layout mirrors NeoModLoader's constants/Paths.cs:
//   GamePath          = <steamapps>/common/worldbox  (on macOS the folder holding worldbox.app)
//   Mods              = GamePath/Mods                 (NML mods, source compiled at startup)
//   NativeModsPath    = StreamingAssets/mods          (NeoModLoader.dll lives here)
//   NML cache         = StreamingAssets/mods/NML      (CompiledMods/, mod_compile_records.json)
//   Workshop          = GamePath/../../workshop/content/1206560

import { promises as fs } from 'fs'
import path from 'path'
import type { Host, Platform } from './host'
import { libraryPathsFromVdf, librariesWithApp, parseAppManifest, type AppManifest } from './vdf'

export const WORLDBOX_APP_ID = '1206560'
export const UNITY_COMPANY = 'mkarpenko'
export const UNITY_PRODUCT = 'WorldBox'

export function pathFor(platform: Platform): path.PlatformPath {
  return platform === 'win32' ? path.win32 : path.posix
}

export async function exists(p: string): Promise<boolean> {
  try { await fs.access(p); return true } catch { return false }
}

async function isDir(p: string): Promise<boolean> {
  try { return (await fs.stat(p)).isDirectory() } catch { return false }
}

async function readText(p: string): Promise<string | null> {
  try { return await fs.readFile(p, 'utf8') } catch { return null }
}

export interface GameInstall {
  platform: Platform
  /** NML's GamePath: steamapps/common/worldbox */
  root: string
  /** worldbox_Data (Win/Linux) or worldbox.app/Contents/Resources/Data (macOS) */
  dataDir: string
  streamingAssets: string
  managedDir: string
  /** StreamingAssets/mods: NeoModLoader.dll goes here */
  nativeModsDir: string
  nmlDll: string
  /** StreamingAssets/mods/NML: NML's caches and records */
  nmlDir: string
  compiledModsDir: string
  compileRecordsPath: string
  /** GamePath/Mods */
  modsDir: string
  /** Where the old Python Studio moved disabled mods. NML never looks here. */
  legacyDisabledDir: string
  /** steamapps/workshop/content/1206560 */
  workshopDir: string
  executable: string
  steamRoot?: string
  libraryDir?: string
  manifest?: AppManifest
}

/** Build the full layout from the game root folder. */
export function layoutFromRoot(platform: Platform, root: string): GameInstall {
  const p = pathFor(platform)
  const dataDir = platform === 'darwin'
    ? p.join(root, 'worldbox.app', 'Contents', 'Resources', 'Data')
    : p.join(root, 'worldbox_Data')
  const streamingAssets = p.join(dataDir, 'StreamingAssets')
  const nativeModsDir = p.join(streamingAssets, 'mods')
  const nmlDir = p.join(nativeModsDir, 'NML')
  return {
    platform,
    root,
    dataDir,
    streamingAssets,
    managedDir: p.join(dataDir, 'Managed'),
    nativeModsDir,
    nmlDll: p.join(nativeModsDir, 'NeoModLoader.dll'),
    nmlDir,
    compiledModsDir: p.join(nmlDir, 'CompiledMods'),
    compileRecordsPath: p.join(nmlDir, 'mod_compile_records.json'),
    modsDir: p.join(root, 'Mods'),
    legacyDisabledDir: p.join(root, 'Mods_Disabled'),
    workshopDir: p.join(root, '..', '..', 'workshop', 'content', WORLDBOX_APP_ID),
    executable: platform === 'win32'
      ? p.join(root, 'worldbox.exe')
      : platform === 'darwin'
        ? p.join(root, 'worldbox.app')
        : p.join(root, 'worldbox'),
  }
}

/**
 * Turn any folder the user might pick (game root, worldbox_Data, StreamingAssets, Mods,
 * worldbox.app, Data) into the game root. Purely path-based; validate with isGameRoot.
 */
export function gameRootFromPicked(platform: Platform, picked: string): string {
  const p = pathFor(platform)
  let cur = picked.replace(/[\\/]+$/, '')
  const base = () => p.basename(cur).toLowerCase()
  if (base() === 'mods' || base() === 'mods_disabled') {
    const parentIsSa = p.basename(p.dirname(cur)).toLowerCase() === 'streamingassets'
    cur = p.dirname(cur)
    if (!parentIsSa) return cur // GamePath/Mods
  }
  if (base() === 'streamingassets') cur = p.dirname(cur)
  if (base() === 'worldbox_data') return p.dirname(cur)
  if (base() === 'data' && p.basename(p.dirname(cur)).toLowerCase() === 'resources') {
    cur = p.dirname(p.dirname(p.dirname(cur))) // Data -> Resources -> Contents -> worldbox.app
  }
  if (base() === 'contents') cur = p.dirname(cur)
  if (base().endsWith('.app')) return p.dirname(cur)
  return cur
}

export async function isGameRoot(platform: Platform, root: string): Promise<boolean> {
  return isDir(layoutFromRoot(platform, root).streamingAssets)
}

/** Candidate Steam root folders for this platform, most likely first. */
export async function steamRootCandidates(host: Host): Promise<string[]> {
  const p = pathFor(host.platform)
  const out: string[] = []
  if (host.platform === 'win32') {
    const reg = await host.readRegistry('HKCU\\Software\\Valve\\Steam', 'SteamPath')
    if (reg) out.push(p.normalize(reg.replace(/\//g, '\\')))
    const regLm = await host.readRegistry('HKLM\\SOFTWARE\\WOW6432Node\\Valve\\Steam', 'InstallPath')
    if (regLm) out.push(p.normalize(regLm))
    const pf86 = host.env['ProgramFiles(x86)'] ?? 'C:\\Program Files (x86)'
    const pf = host.env['ProgramFiles'] ?? 'C:\\Program Files'
    out.push(p.join(pf86, 'Steam'), p.join(pf, 'Steam'))
  } else if (host.platform === 'darwin') {
    out.push(p.join(host.home, 'Library', 'Application Support', 'Steam'))
  } else {
    const xdgData = host.env.XDG_DATA_HOME || p.join(host.home, '.local', 'share')
    out.push(
      p.join(xdgData, 'Steam'),
      p.join(host.home, '.steam', 'steam'),
      p.join(host.home, '.steam', 'root'),
      p.join(host.home, '.steam', 'debian-installation'),
      // Flatpak Steam
      p.join(host.home, '.var', 'app', 'com.valvesoftware.Steam', '.local', 'share', 'Steam'),
      p.join(host.home, '.var', 'app', 'com.valvesoftware.Steam', 'data', 'Steam'),
      // Snap Steam
      p.join(host.home, 'snap', 'steam', 'common', '.local', 'share', 'Steam'),
    )
  }
  return dedupePaths(host.platform, out)
}

function dedupePaths(platform: Platform, paths: string[]): string[] {
  const seen = new Set<string>()
  const out: string[] = []
  for (const raw of paths) {
    const key = platform === 'win32' ? raw.toLowerCase().replace(/[\\/]+$/, '') : raw.replace(/\/+$/, '')
    if (seen.has(key)) continue
    seen.add(key)
    out.push(raw)
  }
  return out
}

export interface SteamLibraryInfo {
  steamRoot: string
  libraries: string[]
  /** Libraries libraryfolders.vdf says hold WorldBox */
  withWorldBox: string[]
}

export async function readSteamLibraries(platform: Platform, steamRoot: string): Promise<SteamLibraryInfo | null> {
  const p = pathFor(platform)
  if (!(await isDir(p.join(steamRoot, 'steamapps')))) return null
  const libs = [steamRoot]
  let withWb: string[] = []
  for (const vdfPath of [p.join(steamRoot, 'steamapps', 'libraryfolders.vdf'), p.join(steamRoot, 'config', 'libraryfolders.vdf')]) {
    const text = await readText(vdfPath)
    if (!text) continue
    try {
      libs.push(...libraryPathsFromVdf(text))
      withWb = withWb.concat(librariesWithApp(text, WORLDBOX_APP_ID))
    } catch { /* broken vdf: keep the root library */ }
  }
  return { steamRoot, libraries: dedupePaths(platform, libs), withWorldBox: dedupePaths(platform, withWb) }
}

/** Every WorldBox install we can find through Steam, best guess first. */
export async function findGameInstalls(host: Host): Promise<GameInstall[]> {
  const p = pathFor(host.platform)
  const found: GameInstall[] = []
  const seen = new Set<string>()
  const add = async (root: string, extra: Partial<GameInstall>) => {
    const key = host.platform === 'win32' ? root.toLowerCase() : root
    if (seen.has(key) || !(await isGameRoot(host.platform, root))) return
    seen.add(key)
    found.push({ ...layoutFromRoot(host.platform, root), ...extra })
  }

  for (const steamRoot of await steamRootCandidates(host)) {
    const info = await readSteamLibraries(host.platform, steamRoot)
    if (!info) continue
    const ordered = dedupePaths(host.platform, [...info.withWorldBox, ...info.libraries])
    for (const lib of ordered) {
      const steamapps = p.join(lib, 'steamapps')
      const manifestText = await readText(p.join(steamapps, `appmanifest_${WORLDBOX_APP_ID}.acf`))
      let manifest: AppManifest | undefined
      if (manifestText) {
        try { manifest = parseAppManifest(manifestText) ?? undefined } catch { /* ignore */ }
      }
      const dirName = manifest?.installDir || 'worldbox'
      await add(p.join(steamapps, 'common', dirName), { steamRoot, libraryDir: lib, manifest })
    }
  }

  if (host.platform === 'win32') {
    // Libraries Steam forgot about (old installs, a re-installed Windows)
    for (const drive of ['C', 'D', 'E', 'F', 'G', 'H']) {
      for (const lib of [`${drive}:\\SteamLibrary`, `${drive}:\\Steam`, `${drive}:\\Games\\Steam`, `${drive}:\\Games\\SteamLibrary`]) {
        await add(p.join(lib, 'steamapps', 'common', 'worldbox'), { libraryDir: lib })
      }
    }
  }
  return found
}

/** Use a folder the user picked (or one saved in settings). Null if it isn't a WorldBox folder. */
export async function gameInstallFromPath(platform: Platform, picked: string): Promise<GameInstall | null> {
  const root = gameRootFromPicked(platform, picked)
  if (!(await isGameRoot(platform, root))) return null
  const install = layoutFromRoot(platform, root)
  const p = pathFor(platform)
  const steamapps = p.dirname(p.dirname(root))
  if (p.basename(steamapps).toLowerCase() === 'steamapps') {
    const text = await readText(p.join(steamapps, `appmanifest_${WORLDBOX_APP_ID}.acf`))
    if (text) {
      try { install.manifest = parseAppManifest(text) ?? undefined } catch { /* ignore */ }
    }
    install.libraryDir = p.dirname(steamapps)
  }
  return install
}

export interface UserDataPaths {
  /** Unity persistentDataPath */
  dir: string
  saves: string
  autosaves: string
  playerLog: string
  prevPlayerLog: string
  /** WorldBox's own error_*.log crash reports */
  errorLogsDir: string
  /** NML BasicMod configs (<UID>.config) */
  modsConfigDir: string
  exists: boolean
}

function userDataLayout(platform: Platform, dir: string, logDir: string): Omit<UserDataPaths, 'exists'> {
  const p = pathFor(platform)
  return {
    dir,
    saves: p.join(dir, 'saves'),
    autosaves: p.join(dir, 'autosaves'),
    playerLog: p.join(logDir, 'Player.log'),
    prevPlayerLog: p.join(logDir, 'Player-prev.log'),
    errorLogsDir: p.join(dir, 'logs'),
    modsConfigDir: p.join(dir, 'mods_config'),
  }
}

/** Candidate persistent data folders; the first existing one wins in detectUserData. */
export function userDataCandidates(host: Host, installs: GameInstall[] = []): Omit<UserDataPaths, 'exists'>[] {
  const p = pathFor(host.platform)
  const out: Omit<UserDataPaths, 'exists'>[] = []
  if (host.platform === 'win32') {
    const profile = host.env.USERPROFILE || host.home
    const dir = p.join(profile, 'AppData', 'LocalLow', UNITY_COMPANY, UNITY_PRODUCT)
    out.push(userDataLayout('win32', dir, dir))
  } else if (host.platform === 'darwin') {
    const logs = p.join(host.home, 'Library', 'Logs', UNITY_COMPANY, UNITY_PRODUCT)
    const support = p.join(host.home, 'Library', 'Application Support')
    out.push(userDataLayout('darwin', p.join(support, UNITY_COMPANY, UNITY_PRODUCT), logs))
    // Older Unity builds used these
    out.push(userDataLayout('darwin', p.join(support, `unity.${UNITY_COMPANY}.${UNITY_PRODUCT}`), logs))
    out.push(userDataLayout('darwin', p.join(host.home, 'Library', 'Caches', UNITY_COMPANY, UNITY_PRODUCT), logs))
  } else {
    const cfg = host.env.XDG_CONFIG_HOME || p.join(host.home, '.config')
    const dir = p.join(cfg, 'unity3d', UNITY_COMPANY, UNITY_PRODUCT)
    out.push(userDataLayout('linux', dir, dir))
    // Windows build through Proton keeps its data inside the prefix
    for (const inst of installs) {
      if (!inst.libraryDir) continue
      const pfx = p.join(inst.libraryDir, 'steamapps', 'compatdata', WORLDBOX_APP_ID, 'pfx', 'drive_c', 'users', 'steamuser', 'AppData', 'LocalLow', UNITY_COMPANY, UNITY_PRODUCT)
      out.push(userDataLayout('linux', pfx, pfx))
    }
  }
  return out
}

/**
 * Linux: the game folder holds the Windows build (worldbox.exe, no Linux program), so Steam runs
 * it through Proton. Its data is then in the prefix, even when an older ~/.config/unity3d folder
 * from the Linux build is still there (Steam's "Force compatibility tool" swaps the build, not
 * the data).
 */
export async function runsThroughProton(install: GameInstall): Promise<boolean> {
  if (install.platform !== 'linux') return false
  const p = pathFor('linux')
  if (!(await exists(p.join(install.root, 'worldbox.exe')))) return false
  for (const native of ['worldbox.x86_64', 'worldbox']) if (await exists(p.join(install.root, native))) return false
  return true
}

export async function detectUserData(host: Host, installs: GameInstall[] = []): Promise<UserDataPaths> {
  let cands = userDataCandidates(host, installs)
  if (host.platform === 'linux' && installs.length && (await runsThroughProton(installs[0]))) {
    // the prefix first (also when nothing is there yet: that is where the game will write)
    cands = [...cands.slice(1), cands[0]]
  }
  for (const c of cands) {
    if (await isDir(c.dir)) return { ...c, exists: true }
  }
  return { ...cands[0], exists: false }
}

/** steam:// link that launches WorldBox through Steam (needed for Steam overlay/workshop). */
export const STEAM_LAUNCH_URI = `steam://rungameid/${WORLDBOX_APP_ID}`
