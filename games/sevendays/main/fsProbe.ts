// The real disk as the shared code's probes (install checks, save lookups).

import { existsSync, readFileSync, readdirSync, statSync } from 'fs'
import type { TemplateProbe } from '../../../shared/steam/serverTemplate'
import type { SaveProbe } from '../shared/saves'

export const realProbe: TemplateProbe & SaveProbe = {
  exists: p => existsSync(p),
  readText: p => { try { return readFileSync(p, 'utf-8') } catch { return undefined } },
  dirs: p => { try { return readdirSync(p, { withFileTypes: true }).filter(e => e.isDirectory()).map(e => e.name) } catch { return [] } },
  mtime: p => { try { return statSync(p).mtimeMs } catch { return null } },
}

/** Total bytes under a folder (best effort, stops counting at 200 000 files). */
export function folderBytes(dir: string): number {
  let total = 0
  let files = 0
  const walk = (d: string) => {
    let entries
    try { entries = readdirSync(d, { withFileTypes: true }) } catch { return }
    for (const e of entries) {
      if (files > 200_000) return
      const p = `${d}/${e.name}`
      if (e.isDirectory()) walk(p)
      else { files++; try { total += statSync(p).size } catch { /* gone */ } }
    }
  }
  walk(dir)
  return total
}
