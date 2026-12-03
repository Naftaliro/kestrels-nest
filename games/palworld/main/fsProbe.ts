// The real disk as the shared code's FsProbe (exists, read, list with sizes and times).

import { existsSync, readFileSync, readdirSync, statSync } from 'fs'
import { join } from 'path'
import type { FsProbe } from '../shared/paths'

export const realProbe: FsProbe = {
  exists: p => existsSync(p),
  readText: p => { try { return readFileSync(p, 'utf-8') } catch { return undefined } },
  list: dir => {
    try {
      return readdirSync(dir, { withFileTypes: true }).map(e => {
        let size: number | undefined
        let mtimeMs: number | undefined
        try { const st = statSync(join(dir, e.name)); size = st.size; mtimeMs = st.mtimeMs } catch { /* gone */ }
        return { name: e.name, isDirectory: e.isDirectory(), ...(size !== undefined ? { size } : {}), ...(mtimeMs !== undefined ? { mtimeMs } : {}) }
      })
    } catch { return [] }
  },
}
