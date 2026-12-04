// Where the suite mods keep the player's own files (settings, chronicles, the portal queue).
//
// Since 1.2 each mod uses <persistentDataPath>/mods_config/<UID>/: NeoModLoader's own folder for
// mod settings (BasicMod configs live there as <UID>.config), keyed by the mod's UID so it's the
// same folder whether the mod came from this app, a zip or the Steam Workshop. Up to 1.1 the files
// were in the mod folder; on its first 1.2 start each mod copies them over and moves the originals
// into <mod folder>/.pre-1.2/ (see Code/SuiteData.cs in any suite mod). Until a mod has started
// once, its files are still in the mod folder, so everything here reads the data folder first and
// falls back to the mod folder, and always writes to the data folder (the mod does the same).

import { promises as fs } from 'fs'
import path from 'path'
import type { FoundMod } from './discovery'

/** NML's settings folder inside persistentDataPath; the suite's folders sit in it, one per UID. */
export const MODS_CONFIG_FOLDER = 'mods_config'
/** Where a 1.2 mod moved its old files inside its own folder (a dot folder: nothing reads it). */
export const LEGACY_BACKUP_FOLDER = '.pre-1.2'
/** Written into the data folder once a mod has moved its old files over. */
export const MIGRATION_MARKER = 'migrated.json'

/**
 * Where one mod's player files are. `dataDir` is where they're written; `legacyDir`, if set, is
 * the mod folder, read when the data folder has no copy yet (old files not moved yet, or
 * defaults the mod ships).
 */
export interface ModDataLocation {
  dataDir: string
  legacyDir?: string
}

export type DataLocationArg = string | ModDataLocation

/** A plain folder means "everything is in this folder" (how 1.1 kept them). */
export function asLocation(loc: DataLocationArg): ModDataLocation {
  return typeof loc === 'string' ? { dataDir: loc } : loc
}

export function suiteDataDir(modsConfigDir: string, uid: string): string {
  return path.join(modsConfigDir, uid)
}

/**
 * Where a mod's files are. Without `modsConfigDir` (the game's data folder wasn't found) they're
 * read and written in the mod folder, like 1.1.
 */
export function modDataLocation(mod: Pick<FoundMod, 'uid' | 'declDir'>, modsConfigDir?: string): ModDataLocation {
  if (!modsConfigDir) return { dataDir: mod.declDir }
  return { dataDir: suiteDataDir(modsConfigDir, mod.uid), legacyDir: mod.declDir }
}

async function isFile(p: string): Promise<boolean> {
  try { return (await fs.stat(p)).isFile() } catch { return false }
}

export type DataFileWhere = 'data' | 'mod-folder' | 'none'

/** The file that holds a setting's current values: the data folder's copy, else the mod folder's. */
export async function resolveDataFile(loc: DataLocationArg, rel: string): Promise<{ path: string; where: DataFileWhere }> {
  const l = asLocation(loc)
  const own = path.join(l.dataDir, rel)
  if (await isFile(own)) return { path: own, where: 'data' }
  if (l.legacyDir && path.resolve(l.legacyDir) !== path.resolve(l.dataDir)) {
    const old = path.join(l.legacyDir, rel)
    if (await isFile(old)) return { path: old, where: 'mod-folder' }
  }
  return { path: own, where: 'none' }
}

/** Where to write a file (the folder is created). */
export async function dataWritePath(loc: DataLocationArg, rel: string): Promise<string> {
  const p = path.join(asLocation(loc).dataDir, rel)
  await fs.mkdir(path.dirname(p), { recursive: true })
  return p
}

/** Folders to read a mod's subfolder (e.g. chronicles) from, data folder first. */
export function dataSubfolders(loc: DataLocationArg, sub: string): string[] {
  const l = asLocation(loc)
  const out = [path.join(l.dataDir, sub)]
  if (l.legacyDir && path.resolve(l.legacyDir) !== path.resolve(l.dataDir)) out.push(path.join(l.legacyDir, sub))
  return out
}

export const ERACHRONICLE_UID = 'DEV_3HZ_WORLDBOX_ERACHRONICLE'

/**
 * Where EraChronicle's chronicles can be, newest home first: its data folder (1.2+), then its
 * 1.1 folder in Mods and the old Studio's Mods_Disabled. A chronicle in an earlier folder wins
 * over one with the same file name in a later one.
 */
export function eraChronicleDirs(userDataDir: string | null, install: { modsDir: string; legacyDisabledDir: string } | null): string[] {
  const out: string[] = []
  if (userDataDir) out.push(path.join(suiteDataDir(path.join(userDataDir, MODS_CONFIG_FOLDER), ERACHRONICLE_UID), 'chronicles'))
  if (install) out.push(path.join(install.modsDir, 'EraChronicle', 'chronicles'), path.join(install.legacyDisabledDir, 'EraChronicle', 'chronicles'))
  return out
}

/** Has the mod moved its old files over (it writes a marker when done)? */
export async function migrated(loc: DataLocationArg): Promise<boolean> {
  return isFile(path.join(asLocation(loc).dataDir, MIGRATION_MARKER))
}
