// The PC as WorldBox's main side sees it: the game's folder, the game's data folder (saves,
// Player.log, mods_config), whether WorldBox is running, the old scheduled task. Built on
// Studio's shared/mods detection; with the test hook on, everything points into the fake tree
// (env.ts) and nothing here looks at the real PC.

import { existsSync } from 'fs'
import path from 'path'
import {
  defaultHost, detectUserData, findGameInstalls, gameInstallFromPath, layoutFromRoot, runCommand,
  type GameInstall, type Host, type UserDataPaths,
} from '../shared/mods'
import { LEGACY_TASK } from '../shared/constants'
import { wbPaths, type WbPaths } from './env'

export interface WbHost {
  paths: WbPaths
  host: Host
  // the game's folder, or null when WorldBox isn't found
  game(): Promise<GameInstall | null>
  // the game's data folder (saves etc.); `exists` false before the game ran once
  userData(): Promise<UserDataPaths>
  isGameRunning(): Promise<boolean>
  // the old scheduled task: true, false, or 'unknown' when Windows didn't answer
  legacyTask(): Promise<boolean | 'unknown'>
}

let cached: { key: string; game: GameInstall | null; at: number } | null = null

// a folder the user picked in Studio's or our settings wins over Steam's
export function makeWbHost(opts: { gameDir?: () => string | undefined; userDataDir?: () => string | undefined } = {}, env: NodeJS.ProcessEnv = process.env): WbHost {
  const paths = wbPaths(env)
  const real = defaultHost()
  const host: Host = paths.test
    ? {
        platform: paths.platform,
        home: path.join(paths.test, 'home'),
        env: {},
        readRegistry: async () => null,
        isGameRunning: async () => existsSync(paths.testGameRunning!),
      }
    : real

  async function game(): Promise<GameInstall | null> {
    const picked = opts.gameDir?.()
    const key = `${paths.test || ''}|${picked || ''}`
    if (cached && cached.key === key && Date.now() - cached.at < 15_000) return cached.game
    let found: GameInstall | null = null
    if (picked) found = await gameInstallFromPath(paths.platform, picked).catch(() => null)
    if (!found && paths.test) {
      const root = path.join(paths.testLibrary!, 'steamapps', 'common', 'worldbox')
      if (existsSync(root)) found = { ...layoutFromRoot(paths.platform, root), libraryDir: paths.testLibrary!, steamRoot: paths.testLibrary! }
    } else if (!found) {
      found = (await findGameInstalls(host).catch(() => []))[0] ?? null
    }
    cached = { key, game: found, at: Date.now() }
    return found
  }

  async function userData(): Promise<UserDataPaths> {
    const picked = opts.userDataDir?.()
    const base = paths.test ? paths.testUserData! : picked
    if (base) {
      return {
        dir: base, saves: path.join(base, 'saves'), autosaves: path.join(base, 'autosaves'),
        playerLog: path.join(base, 'Player.log'), prevPlayerLog: path.join(base, 'Player-prev.log'),
        errorLogsDir: path.join(base, 'logs'), modsConfigDir: path.join(base, 'mods_config'), exists: existsSync(base),
      }
    }
    const g = await game()
    return detectUserData(host, g ? [g] : [])
  }

  async function legacyTask(): Promise<boolean | 'unknown'> {
    if (paths.test) return existsSync(paths.testLegacyTask!)
    if (paths.platform !== 'win32') return false
    // schtasks: 0 = the task is there, 1 = it isn't. Anything else, or no answer: unknown
    const r = await runCommand('schtasks', ['/Query', '/TN', LEGACY_TASK]).catch(() => null)
    if (!r) return 'unknown'
    if (r.code === 0) return true
    if (r.code === 1) return false
    return 'unknown'
  }

  return { paths, host, game, userData, isGameRunning: () => host.isGameRunning(), legacyTask }
}

export function forgetGame(): void { cached = null }
