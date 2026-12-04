// The real disk for the shared code's file checks.

import { existsSync, readFileSync } from 'fs'
import type { TemplateProbe } from '../../../shared/steam/serverTemplate'

export const realProbe: TemplateProbe = {
  exists: p => existsSync(p),
  readText: p => { try { return readFileSync(p, 'utf-8') } catch { return undefined } },
}
