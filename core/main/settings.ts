// The app's own settings, shared by every game: where SteamCMD lives, the optional Steam Web
// API key, playit.gg, hiding the public IP. Each game keeps its own next to them (see
// games/<id>/main), and reads these through the CoreContext.

import { ipcMain } from 'electron'
import { join } from 'path'
import os from 'os'
import { existsSync, readFileSync, writeFileSync, mkdirSync } from 'fs'
import { platform, IS_WINDOWS } from './platform'
import { userDataDir } from './paths'
import { BRAND } from '../../shared/brand'

export interface CoreSettings {
  // SteamCMD's folder (one copy for every game)
  steamcmdDir: string
  // optional, the user's own key from steamcommunity.com/dev/apikey. Lets mod installs find
  // the mods each mod requires (Steam only shares that with a key)
  steamApiKey?: string
  // "Works with playit.gg" turned on
  playitEnabled: boolean
  // pages show dots instead of the public IP (streams, screenshots)
  hidePublicIp?: boolean
  // the game page that was open last, opened again on start
  lastGameId?: string
  // the library sidebar's "installed only" filter
  libraryInstalledOnly?: boolean
  // the first-run setup guide was finished or skipped (Settings can open it again)
  setupGuideDone?: boolean
  // forward a game's server ports on the router (UPnP) while its servers run (net/routerPorts.ts)
  routerPorts?: boolean
  // a game controller works the app (Settings > Controller). Missing = on
  controllerSupport?: boolean
  // the controller's button hints along the bottom (Settings > Controller). Missing = on
  controllerHints?: boolean
}

export const CORE_SETTING_KEYS: Array<keyof CoreSettings> = ['steamcmdDir', 'steamApiKey', 'playitEnabled', 'hidePublicIp', 'lastGameId', 'libraryInstalledOnly', 'setupGuideDone', 'controllerSupport', 'controllerHints', 'routerPorts']

const home = () => process.env.HOME || os.homedir()
const dataHome = () => process.env.XDG_DATA_HOME || join(home(), '.local', 'share')

export function defaultCoreSettings(): CoreSettings {
  return {
    steamcmdDir: IS_WINDOWS ? `${BRAND.windowsToolsFolder}\\steamcmd` : join(dataHome(), BRAND.dataFolderName, 'steamcmd'),
    playitEnabled: false,
  }
}

const settingsPath = () => join(userDataDir(), 'settings.json')

export function loadCoreSettings(): CoreSettings {
  try {
    if (existsSync(settingsPath())) {
      const raw = JSON.parse(readFileSync(settingsPath(), 'utf-8'))
      const picked = Object.fromEntries(CORE_SETTING_KEYS.filter(k => k in raw).map(k => [k, raw[k]]))
      return { ...defaultCoreSettings(), ...picked }
    }
  } catch { /* fall through to defaults */ }
  return defaultCoreSettings()
}

// Only known keys of the right type get in: the window sends these
export function cleanCorePatch(patch: unknown): Partial<CoreSettings> {
  if (!patch || typeof patch !== 'object') return {}
  const p = patch as Record<string, unknown>
  const out: Partial<CoreSettings> = {}
  if (typeof p.steamcmdDir === 'string' && p.steamcmdDir.trim()) out.steamcmdDir = p.steamcmdDir
  if (typeof p.steamApiKey === 'string') out.steamApiKey = p.steamApiKey.trim().slice(0, 64)
  if (typeof p.playitEnabled === 'boolean') out.playitEnabled = p.playitEnabled
  if (typeof p.hidePublicIp === 'boolean') out.hidePublicIp = p.hidePublicIp
  if (typeof p.lastGameId === 'string' && /^[a-z0-9-]{1,32}$/.test(p.lastGameId)) out.lastGameId = p.lastGameId
  if (typeof p.libraryInstalledOnly === 'boolean') out.libraryInstalledOnly = p.libraryInstalledOnly
  if (typeof p.setupGuideDone === 'boolean') out.setupGuideDone = p.setupGuideDone
  if (typeof p.controllerSupport === 'boolean') out.controllerSupport = p.controllerSupport
  if (typeof p.controllerHints === 'boolean') out.controllerHints = p.controllerHints
  if (typeof p.routerPorts === 'boolean') out.routerPorts = p.routerPorts
  return out
}

// told after every save (the router ports service acts when its setting changes)
const savedListeners: Array<(s: CoreSettings) => void> = []
export function onCoreSettingsSaved(fn: (s: CoreSettings) => void): void { savedListeners.push(fn) }

export function saveCoreSettings(patch: Partial<CoreSettings>): CoreSettings {
  const next = { ...loadCoreSettings(), ...cleanCorePatch(patch) }
  mkdirSync(userDataDir(), { recursive: true })
  writeFileSync(settingsPath(), JSON.stringify(next, null, 2), 'utf-8')
  for (const fn of savedListeners) { try { fn(next) } catch { /* a listener never breaks a save */ } }
  return next
}

// Takes keys out of the settings file, so they read as never set (the defaults). Used by the
// undo of an import that set them
export function removeCoreSettings(keys: Array<keyof CoreSettings>): CoreSettings {
  try {
    if (!existsSync(settingsPath())) return loadCoreSettings()
    const raw = JSON.parse(readFileSync(settingsPath(), 'utf-8'))
    if (!keys.some(k => k in raw)) return loadCoreSettings()
    for (const k of keys) delete raw[k]
    writeFileSync(settingsPath(), JSON.stringify(raw, null, 2), 'utf-8')
  } catch { /* unreadable: nothing to take out */ }
  return loadCoreSettings()
}

export function steamcmdExePath(settings = loadCoreSettings()): string {
  return join(settings.steamcmdDir, platform.steamcmd.exeName)
}

export function setupCoreSettingsHandlers() {
  ipcMain.handle('hub:settings:get', async () => loadCoreSettings())
  ipcMain.handle('hub:settings:set', async (_event, patch: unknown) => saveCoreSettings(cleanCorePatch(patch)))
}
