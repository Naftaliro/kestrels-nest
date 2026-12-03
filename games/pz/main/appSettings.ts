import { ipcMain } from './ipc'
import { join } from 'path'
import os from 'os'
import { existsSync, readFileSync, writeFileSync, mkdirSync } from 'fs'
import { platform, IS_WINDOWS } from '../../../core/main/platform/index'
import { gameDataDir } from '../../../core/main/paths'
import { loadCoreSettings, saveCoreSettings, type CoreSettings } from '../../../core/main/settings'

// App-wide settings (one server install shared by every profile)
export interface AppSettings {
  setupComplete: boolean
  steamcmdDir: string
  serverInstallPath: string
  buildVersion: 'b41' | 'b42'
  advancedMode: boolean
  // server came from the user's Steam library, so Steam keeps it updated (not steamcmd)
  steamManaged: boolean
  // "Works with playit.gg" turned on
  playitEnabled: boolean
  // optional, the user's own key from steamcommunity.com/dev/apikey. Lets modpack
  // installs find the mods each mod requires (Steam only shares that with a key)
  steamApiKey?: string
  // Play mode: where the game is if Steam's list doesn't say, and the player's Zomboid folder
  gameDir?: string
  clientDataDir?: string
  // what the first-run screen picked: hosting servers, or just playing on friends' servers
  role?: 'host' | 'player'
  // keep a copy of every Workshop mod after it downloads (modBackups.ts), and where
  modBackups?: boolean
  modBackupDir?: string
  // a Steam branch picked per server install (lowercased folder) that the next update switches to
  serverBranches?: Record<string, string>
  // "Ask before updating the game server", on unless turned off
  askBeforeServerUpdate?: boolean
  // "Not now" on an update: install folder (lowercased) -> the build that was skipped
  skippedServerUpdate?: Record<string, string>
  // the Overview shows dots instead of the public IP (streams, screenshots)
  hidePublicIp?: boolean
}

// Linux: the server in ~/PZServer where people can find it. SteamCMD's folder is the core's
// (one copy for every game)
const home = () => process.env.HOME || os.homedir()

export const DEFAULTS: Omit<AppSettings, keyof Pick<AppSettings, 'steamcmdDir' | 'playitEnabled'>> = {
  setupComplete: false,
  serverInstallPath: IS_WINDOWS ? 'C:\\PZServer' : join(home(), 'PZServer'),
  buildVersion: 'b42',
  advancedMode: false,
  steamManaged: false,
}

// The settings the core keeps for every game (CORE_SETTING_KEYS): read from and written to
// the core's settings, so the SteamCMD folder or the playit switch is the same in every game
const SHARED_KEYS = ['steamcmdDir', 'steamApiKey', 'playitEnabled', 'hidePublicIp'] as const
type SharedKey = typeof SHARED_KEYS[number]

// <userData>/games/pz/settings.json (Knox Launcher kept these in its own settings.json)
function settingsPath(): string {
  return join(gameDataDir('pz'), 'settings.json')
}

function loadOwn(): Record<string, unknown> {
  try {
    if (existsSync(settingsPath())) return JSON.parse(readFileSync(settingsPath(), 'utf-8'))
  } catch { /* fall through to defaults */ }
  return {}
}

export function loadSettings(): AppSettings {
  const own = loadOwn()
  for (const k of SHARED_KEYS) delete own[k]
  const core = loadCoreSettings()
  return {
    ...DEFAULTS,
    ...own,
    steamcmdDir: core.steamcmdDir,
    playitEnabled: core.playitEnabled,
    ...(core.steamApiKey !== undefined ? { steamApiKey: core.steamApiKey } : {}),
    ...(core.hidePublicIp !== undefined ? { hidePublicIp: core.hidePublicIp } : {}),
  } as AppSettings
}

export function saveSettings(patch: Partial<AppSettings>): AppSettings {
  const shared: Partial<Record<SharedKey, unknown>> = {}
  const own: Record<string, unknown> = { ...loadOwn() }
  for (const [k, v] of Object.entries(patch || {})) {
    if ((SHARED_KEYS as readonly string[]).includes(k)) shared[k as SharedKey] = v
    else own[k] = v
  }
  for (const k of SHARED_KEYS) delete own[k]
  if (Object.keys(shared).length) saveCoreSettings(shared as Partial<CoreSettings>)
  mkdirSync(gameDataDir('pz'), { recursive: true })
  writeFileSync(settingsPath(), JSON.stringify(own, null, 2), 'utf-8')
  return loadSettings()
}

// The settings file as it is (only what was ever set), and taking keys out of it: the Knox
// import's undo puts back "never set"
export function loadOwnSettings(): Record<string, unknown> {
  const own = loadOwn()
  for (const k of SHARED_KEYS) delete own[k]
  return own
}

export function removeOwnSettings(keys: string[]): void {
  const own = loadOwn()
  if (!keys.some(k => k in own)) return
  for (const k of keys) delete own[k]
  mkdirSync(gameDataDir('pz'), { recursive: true })
  writeFileSync(settingsPath(), JSON.stringify(own, null, 2), 'utf-8')
}

export function steamcmdExe(settings = loadSettings()): string {
  return join(settings.steamcmdDir, platform.steamcmd.exeName)
}

export function setupAppSettingsHandlers() {
  ipcMain.handle('settings:get', async () => loadSettings())
  ipcMain.handle('settings:set', async (_event, patch: Partial<AppSettings>) => saveSettings(patch))
}
