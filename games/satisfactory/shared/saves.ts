// Where a dedicated server keeps its worlds, and which files are one world's.
//
// NOT in the install folder: in the user's own folder, shared by every Satisfactory server this
// user runs on the PC (checked on a real 1.2.5 server; the wiki says the same):
//   Windows  %LOCALAPPDATA%\FactoryGame\Saved\SaveGames      (no option moves it)
//   Linux    ~/.config/Epic/FactoryGame/Saved/SaveGames      (follows $HOME)
//     server/<save name>.sav          every world's saves, side by side ("<session>_autosave_0.sav")
//     ServerSettings.<port>.sav        per game port: claimed or not, name, admin and join password,
//                                      the certificate, which world loads at start
//     blueprints/<session>/            blueprints (when used)
// So a world (session) is the unit the app snapshots and restores, never the whole folder, and
// two servers of ours never play worlds with the same name. Pure.

import type { SaveFileHeader } from './saveHeader'
import type { ServerPlatform } from './constants'
import { joinPath } from './launch'

export function saveGamesDir(platform: ServerPlatform, env: { LOCALAPPDATA?: string; HOME?: string; USERPROFILE?: string }): string | null {
  if (platform === 'win32') {
    const local = env.LOCALAPPDATA || (env.USERPROFILE ? joinPath('win32', env.USERPROFILE, 'AppData/Local') : '')
    return local ? joinPath('win32', local, 'FactoryGame/Saved/SaveGames') : null
  }
  return env.HOME ? joinPath('linux', env.HOME, '.config/Epic/FactoryGame/Saved/SaveGames') : null
}

export const SERVER_SAVES = 'server'
export const settingsFileName = (port: number) => `ServerSettings.${port}.sav`

/** A save file the app found in the server saves folder, with its header (null: unreadable). */
export interface SaveFileInfo {
  file: string
  sizeBytes: number
  mtimeMs: number
  header: SaveFileHeader | null
}

export interface WorldInfo {
  session: string
  saves: Array<{ file: string; saveName: string; sizeBytes: number; savedAtMs: number; playSeconds: number; autosave: boolean }>
  newestAtMs: number
  playSeconds: number
  sizeBytes: number
}

const AUTOSAVE = /_autosave_\d+$/i

/** Session of a save: its header's, or for an unreadable one the name before "_autosave_N". */
export function sessionOfFile(f: SaveFileInfo): string | null {
  if (f.header?.sessionName) return f.header.sessionName
  return null
}

/** Saves grouped into worlds (sessions), newest world first; each world's saves newest first. */
export function groupWorlds(files: SaveFileInfo[]): WorldInfo[] {
  const by = new Map<string, WorldInfo>()
  for (const f of files) {
    if (!/\.sav$/i.test(f.file)) continue
    const session = sessionOfFile(f)
    if (!session) continue
    let w = by.get(session.toLowerCase())
    if (!w) { w = { session, saves: [], newestAtMs: 0, playSeconds: 0, sizeBytes: 0 }; by.set(session.toLowerCase(), w) }
    const saveName = f.file.replace(/\.sav$/i, '')
    const at = f.header?.savedAtMs && Number.isFinite(f.header.savedAtMs) ? f.header.savedAtMs : f.mtimeMs
    w.saves.push({ file: f.file, saveName, sizeBytes: f.sizeBytes, savedAtMs: at, playSeconds: f.header?.playDurationSeconds ?? 0, autosave: AUTOSAVE.test(saveName) })
    w.sizeBytes += f.sizeBytes
  }
  const out = [...by.values()]
  for (const w of out) {
    w.saves.sort((a, b) => b.savedAtMs - a.savedAtMs)
    w.newestAtMs = w.saves[0]?.savedAtMs ?? 0
    w.playSeconds = Math.max(0, ...w.saves.map(s => s.playSeconds))
  }
  return out.sort((a, b) => b.newestAtMs - a.newestAtMs)
}

export function worldOf(files: SaveFileInfo[], session: string): WorldInfo | undefined {
  return groupWorlds(files).find(w => w.session.toLowerCase() === session.toLowerCase())
}

/** What a snapshot of one world holds, relative to the SaveGames folder (forward slashes). */
export function snapshotEntries(world: WorldInfo | undefined, blueprintsExist: boolean): string[] {
  if (!world) return []
  return [...world.saves.map(s => `${SERVER_SAVES}/${s.file}`), ...(blueprintsExist ? [`blueprints/${world.session}`] : [])]
}

/** After a restore: the world's save files that weren't in the snapshot (newer ones), which would load instead. */
export function filesToClearAfterRestore(worldNow: WorldInfo | undefined, restoredEntries: string[]): string[] {
  if (!worldNow) return []
  const keep = new Set(restoredEntries.map(e => e.toLowerCase()))
  return worldNow.saves.map(s => `${SERVER_SAVES}/${s.file}`).filter(e => !keep.has(e.toLowerCase()))
}

/** A save name the server accepts and that is a safe file name. */
export function cleanSaveName(v: unknown): string {
  return typeof v === 'string' ? v.replace(/[\\/:*?"<>|\x00-\x1f]/g, '').replace(/\s+/g, ' ').trim().replace(/\.sav$/i, '').replace(/^[. ]+/, '').slice(0, 64) : ''
}

export function playTime(seconds: number): string {
  const h = Math.floor(seconds / 3600)
  const m = Math.floor((seconds % 3600) / 60)
  if (h) return `${h} h ${m} min played`
  if (m) return `${m} min played`
  return 'just started'
}
