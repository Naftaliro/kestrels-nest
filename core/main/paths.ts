// Where the app keeps its own files. Electron's userData (%APPDATA%\<data folder> on
// Windows, ~/.config/<data folder> on Linux) holds the core's settings; each game gets
// <userData>/games/<id> for its own (Project Zomboid: profiles.json, settings.json...).

import { app } from 'electron'
import { join } from 'path'
import { mkdirSync } from 'fs'
import { BRAND } from '../../shared/brand'

// Before the app is ready: the data folder is named after the brand, not Electron's default
// (the productName, which has spaces and "(working name)" in it). A --user-data-dir on the
// command line (test runs) wins
export function setUserDataFolder(): void {
  if (app.commandLine.hasSwitch('user-data-dir')) return
  app.setPath('userData', join(app.getPath('appData'), BRAND.dataFolderName))
}

export function userDataDir(): string {
  return app.getPath('userData')
}

export function gameDataDir(gameId: string): string {
  if (!/^[a-z0-9][a-z0-9-]{0,31}$/.test(gameId)) throw new Error(`bad game id ${gameId}`)
  const dir = join(userDataDir(), 'games', gameId)
  mkdirSync(dir, { recursive: true })
  return dir
}
