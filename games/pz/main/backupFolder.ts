import { join } from 'path'
import { existsSync } from 'fs'

// The folder when none is set. Knox Launcher keeps its copies in "Knox mod backups" in the same
// Zomboid folder (and this app did too at first): if that's there it's used, so nothing moves
// and both apps share the copies; otherwise a name without a brand in it
export const LEGACY_BACKUP_FOLDER = 'Knox mod backups'
export const BACKUP_FOLDER = 'Server mod backups'

export function defaultBackupDir(dataPath: string, exists: (p: string) => boolean = existsSync): string {
  const legacy = join(dataPath, LEGACY_BACKUP_FOLDER)
  return exists(legacy) ? legacy : join(dataPath, BACKUP_FOLDER)
}
