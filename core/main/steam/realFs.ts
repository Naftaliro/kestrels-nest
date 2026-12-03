// steam/locations.ts's view of the real disk
import { existsSync, readFileSync, realpathSync } from 'fs'
import type { FsLike } from './locations'

export const realFs: FsLike = {
  exists: p => existsSync(p),
  readText: p => { try { return readFileSync(p, 'utf-8') } catch { return null } },
  realPath: p => realpathSync.native(p),
}
