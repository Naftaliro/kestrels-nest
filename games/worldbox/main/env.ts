// Where WorldBox's things are on this PC, and the test hook that swaps the whole PC for a fake
// tree. Everything WorldBox's main side reads or writes outside the app's own data folder comes
// from here, so a check with KESTRELS_NEST_WORLDBOX_TEST_ROOT set can never reach the real game,
// the real saves, the real WorldBox Studio or the real scheduled task.
//
// The fake tree (made by main/__tests__/fakeTree.ts and the dev checks):
//   <root>/steam/steamapps/common/worldbox/              the game (worldbox_Data/StreamingAssets/...)
//   <root>/steam/steamapps/appmanifest_1206560.acf       optional
//   <root>/LocalLow/mkarpenko/WorldBox/                   the game's data (saves, autosaves, mods_config, Player.log)
//   <root>/studio/appdata/worldbox-studio/               WorldBox Studio's data (settings.json, mod-profiles.json, slot-snapshots/)
//   <root>/studio/programs/worldbox-studio/               WorldBox Studio's program (resources/mod-packs/{mods,expansions})
//   <root>/legacy/WorldBoxSuiteAutoUpdater.task           present = the old scheduled task exists
//   <root>/legacy/WorldBoxSuite/                          the old install's folder
//   <root>/game-running                                   present = WorldBox is running
//   <root>/suite-release/release.json + <tag>.zip         stands in for the suite's GitHub release

import { existsSync } from 'fs'
import os from 'os'
import path from 'path'
import { TEST_ROOT_ENV } from '../shared/constants'
import type { Platform } from '../shared/mods/host'

export function hostPlatform(): Platform {
  return process.platform === 'win32' || process.platform === 'darwin' ? process.platform : 'linux'
}

// the fake PC's folder, when the test hook is on (and the folder exists)
export function testRoot(env: NodeJS.ProcessEnv = process.env): string | null {
  const v = env[TEST_ROOT_ENV]
  if (!v || !v.trim()) return null
  const p = path.resolve(v.trim())
  return existsSync(p) ? p : null
}

export interface WbPaths {
  platform: Platform
  home: string
  env: NodeJS.ProcessEnv
  test: string | null
  // the fake Steam library (test mode only)
  testLibrary: string | null
  // the game's data folder in test mode
  testUserData: string | null
  // WorldBox Studio's userData folders to look in, most likely first
  studioDataDirs: string[]
  // WorldBox Studio's program folders (each may hold resources/mod-packs)
  studioProgramDirs: string[]
  // the old install's folder
  legacyDir: string | null
  // test mode: the file that stands for the scheduled task
  testLegacyTask: string | null
  testGameRunning: string | null
  testRelease: string | null
}

export function wbPaths(env: NodeJS.ProcessEnv = process.env, platform: Platform = hostPlatform(), home: string = os.homedir()): WbPaths {
  const test = testRoot(env)
  if (test) {
    return {
      platform, home, env, test,
      testLibrary: path.join(test, 'steam'),
      testUserData: path.join(test, 'LocalLow', 'mkarpenko', 'WorldBox'),
      studioDataDirs: [path.join(test, 'studio', 'appdata', 'worldbox-studio')],
      studioProgramDirs: [path.join(test, 'studio', 'programs', 'worldbox-studio')],
      legacyDir: path.join(test, 'legacy', 'WorldBoxSuite'),
      testLegacyTask: path.join(test, 'legacy', 'WorldBoxSuiteAutoUpdater.task'),
      testGameRunning: path.join(test, 'game-running'),
      testRelease: path.join(test, 'suite-release'),
    }
  }
  const p = platform === 'win32' ? path.win32 : path.posix
  let studioDataDirs: string[] = []
  let studioProgramDirs: string[] = []
  let legacyDir: string | null = null
  if (platform === 'win32') {
    const appData = env.APPDATA || p.join(home, 'AppData', 'Roaming')
    const local = env.LOCALAPPDATA || p.join(home, 'AppData', 'Local')
    studioDataDirs = [p.join(appData, 'worldbox-studio'), p.join(appData, 'WorldBox Studio')]
    studioProgramDirs = [p.join(local, 'Programs', 'worldbox-studio')]
    legacyDir = p.join(local, 'WorldBoxSuite')
  } else if (platform === 'linux') {
    const cfg = env.XDG_CONFIG_HOME || p.join(home, '.config')
    studioDataDirs = [p.join(cfg, 'worldbox-studio'), p.join(cfg, 'WorldBox Studio')]
    studioProgramDirs = ['/opt/WorldBox Studio', '/opt/worldbox-studio']
  } else {
    studioDataDirs = [p.join(home, 'Library', 'Application Support', 'worldbox-studio')]
    studioProgramDirs = ['/Applications/WorldBox Studio.app/Contents']
  }
  return { platform, home, env, test: null, testLibrary: null, testUserData: null, studioDataDirs, studioProgramDirs, legacyDir, testLegacyTask: null, testGameRunning: null, testRelease: null }
}
