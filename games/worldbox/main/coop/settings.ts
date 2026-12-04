// The person's co-op choices (<game data>/coop.json): their name, the port, who can join, the
// way in from the internet, and what new guests may do. Never the invite's secret: a new one is
// made every time hosting starts.

import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'fs'
import path from 'path'
import { cleanName, isLevel, type GuestLevel } from '../../shared/coop/rules'
import { isReach, type Reach } from '../../shared/coop/reach'
import { parseAddress } from '../../shared/coop/invite'
import { DEFAULT_HOST_PORT } from './wire'
import type { InternetMode } from './host'

export interface CoopSettings {
  name: string
  port: number
  reach: Reach
  internet: InternetMode
  // internet 'address': what friends type from outside (a playit.gg tunnel, a forwarded port)
  publicAddress: string
  level: GuestLevel
}

export const DEFAULT_COOP: CoopSettings = { name: '', port: DEFAULT_HOST_PORT, reach: 'lan', internet: 'off', publicAddress: '', level: 'build' }

const file = (dataDir: string) => path.join(dataDir, 'coop.json')
const isInternet = (v: unknown): v is InternetMode => v === 'off' || v === 'upnp' || v === 'address'

export function cleanCoopSettings(raw: unknown): CoopSettings {
  const o = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>
  const port = Number(o.port)
  const addr = typeof o.publicAddress === 'string' ? o.publicAddress.trim().slice(0, 270) : ''
  return {
    name: typeof o.name === 'string' ? cleanName(o.name, '') : '',
    port: Number.isInteger(port) && port >= 1024 && port <= 65535 ? port : DEFAULT_HOST_PORT,
    reach: isReach(o.reach) ? o.reach : 'lan',
    internet: isInternet(o.internet) ? o.internet : 'off',
    publicAddress: addr && !('error' in parseAddress(addr, 1)) ? addr : '',
    level: isLevel(o.level) ? o.level : 'build',
  }
}

export function loadCoopSettings(dataDir: string): CoopSettings {
  try { return cleanCoopSettings(JSON.parse(readFileSync(file(dataDir), 'utf-8'))) } catch { return { ...DEFAULT_COOP } }
}

export function saveCoopSettings(dataDir: string, patch: Partial<CoopSettings>): CoopSettings {
  const next = cleanCoopSettings({ ...loadCoopSettings(dataDir), ...patch })
  mkdirSync(dataDir, { recursive: true })
  const tmp = `${file(dataDir)}.tmp`
  writeFileSync(tmp, JSON.stringify(next, null, 2))
  renameSync(tmp, file(dataDir))
  return next
}
