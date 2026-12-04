// A fake PC for the WorldBox main-side tests (not a test file itself): the layout env.ts reads
// when KESTRELS_NEST_WORLDBOX_TEST_ROOT is set. Game, game data, WorldBox Studio (program and
// data), the old updater's task and "game running" markers, all in one temp folder.

import { cpSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'fs'
import os from 'os'
import path from 'path'
import type { CoreContext } from '../../../shared/games/types'
import { TEST_ROOT_ENV } from '../shared/constants'
import { SUITE_FIXTURE } from '../shared/mods/testUtil'

export interface Tree {
  root: string
  env: NodeJS.ProcessEnv
  game: string
  modsDir: string
  nmlDir: string
  userData: string
  saves: string
  studioData: string
  studioProgram: string
  ctx: CoreContext
  cleanup(): void
}

export function makeTree(opts: { studio?: boolean; studioPack?: boolean; nml?: boolean } = {}): Tree {
  const root = mkdtempSync(path.join(os.tmpdir(), 'wbtree-'))
  const game = path.join(root, 'steam', 'steamapps', 'common', 'worldbox')
  const data = process.platform === 'darwin' ? path.join(game, 'worldbox.app', 'Contents', 'Resources', 'Data') : path.join(game, 'worldbox_Data')
  const nativeMods = path.join(data, 'StreamingAssets', 'mods')
  mkdirSync(path.join(data, 'Managed'), { recursive: true })
  mkdirSync(nativeMods, { recursive: true })
  mkdirSync(path.join(game, 'Mods'), { recursive: true })
  writeFileSync(path.join(game, process.platform === 'win32' ? 'worldbox.exe' : 'worldbox'), '')
  if (opts.nml) writeFileSync(path.join(nativeMods, 'NeoModLoader.dll'), 'not really a dll')
  const userData = path.join(root, 'LocalLow', 'mkarpenko', 'WorldBox')
  mkdirSync(path.join(userData, 'saves'), { recursive: true })
  mkdirSync(path.join(userData, 'mods_config'), { recursive: true })
  const studioData = path.join(root, 'studio', 'appdata', 'worldbox-studio')
  const studioProgram = path.join(root, 'studio', 'programs', 'worldbox-studio')
  if (opts.studio) {
    mkdirSync(studioData, { recursive: true })
    mkdirSync(studioProgram, { recursive: true })
    writeFileSync(path.join(studioProgram, process.platform === 'win32' ? 'WorldBox Studio.exe' : 'worldbox-studio'), '')
  }
  if (opts.studioPack) cpSync(SUITE_FIXTURE, path.join(studioProgram, 'resources', 'mod-packs'), { recursive: true })
  const dataDir = path.join(root, 'kn-data')
  mkdirSync(dataDir, { recursive: true })
  const log = { info: () => undefined, warn: () => undefined, error: () => undefined }
  return {
    root, env: { [TEST_ROOT_ENV]: root }, game, modsDir: path.join(game, 'Mods'), nmlDir: path.join(nativeMods, 'NML'),
    userData, saves: path.join(userData, 'saves'), studioData, studioProgram,
    ctx: { os: process.platform === 'win32' ? 'win32' : process.platform === 'darwin' ? 'darwin' : 'linux', dataDir, steamcmdDir: '', log },
    cleanup: () => rmSync(root, { recursive: true, force: true }),
  }
}
