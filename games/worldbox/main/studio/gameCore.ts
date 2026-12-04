// Starting WorldBox and telling whether it's running, without Electron, so the tests can
// check every platform's version on any machine.

import { win32, posix } from 'path'
import type { Platform } from '../../shared/mods/host'

export const STEAM_APP_ID = '1206560'
export const STEAM_RUN_URL = `steam://rungameid/${STEAM_APP_ID}`

const P = (platform: Platform) => (platform === 'win32' ? win32 : posix)

// The folder inside the game install that NeoModLoader and the game's data live under
export function streamingAssetsDir(gameDir: string, platform: Platform): string {
  const p = P(platform)
  return platform === 'darwin'
    ? p.join(gameDir, 'worldbox.app', 'Contents', 'Resources', 'Data', 'StreamingAssets')
    : p.join(gameDir, 'worldbox_Data', 'StreamingAssets')
}

export function looksLikeGameDir(gameDir: string, platform: Platform, exists: (p: string) => boolean): boolean {
  return !!gameDir && exists(streamingAssetsDir(gameDir, platform))
}

// The program to start when Steam isn't used, most likely first
export function gameExeCandidates(gameDir: string, platform: Platform): string[] {
  const p = P(platform)
  if (platform === 'win32') return [p.join(gameDir, 'worldbox.exe')]
  if (platform === 'darwin') return [p.join(gameDir, 'worldbox.app')]
  return [p.join(gameDir, 'worldbox.x86_64'), p.join(gameDir, 'worldbox')]
}

// How to list running programs: tasklist on Windows (only the game's name, CSV, no header),
// ps everywhere else (the command names)
export function processListCommand(platform: Platform): { file: string; args: string[] } {
  if (platform === 'win32') return { file: 'tasklist.exe', args: ['/FI', 'IMAGENAME eq worldbox.exe', '/FO', 'CSV', '/NH'] }
  return { file: 'ps', args: ['-A', '-o', 'comm='] }
}

export function gameRunningIn(stdout: string, platform: Platform): boolean {
  if (platform === 'win32') return /^"worldbox\.exe",/im.test(stdout)
  return stdout.split(/\r?\n/).some(line => {
    const name = posix.basename(line.trim())
    // Linux cuts command names at 15 characters: worldbox.x86_64 is exactly 15. The Windows
    // build under Proton/Wine shows up as worldbox.exe
    return /^worldbox(\.x86_64|\.exe)?$/i.test(name)
  })
}
