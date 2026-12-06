import { describe, it, expect } from 'vitest'
import { join } from 'path'
import { defaultBackupDir, BACKUP_FOLDER, LEGACY_BACKUP_FOLDER } from './backupFolder'

describe('the default mod backups folder', () => {
  const data = join('home', 'alex', 'Zomboid')

  it('keeps using the Knox-era folder when it is there, so nothing moves', () => {
    expect(defaultBackupDir(data, p => p === join(data, LEGACY_BACKUP_FOLDER))).toBe(join(data, 'Knox mod backups'))
  })

  it('otherwise has no brand in its name', () => {
    expect(defaultBackupDir(data, () => false)).toBe(join(data, BACKUP_FOLDER))
    expect(BACKUP_FOLDER).not.toMatch(/knox|kestrel/i)
  })
})
