// WorldBox's own settings in Kestrel's Nest (<game data>/worldbox.json): the folders the user
// picked, who updates the suite mods, how many snapshots to keep, suite mods the user removed on
// purpose (never put back by an update). Small, read often, written rarely.

import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'fs'
import path from 'path'

export interface WbSettings {
  // a game folder the user picked (Steam's is found by itself)
  gameDir?: string
  // the game's data folder, when it isn't the usual one
  userDataDir?: string
  // who the user asked to keep the suite mods up to date; unset = never asked
  manager?: 'kestrels-nest' | 'studio'
  // snapshots kept per slot (oldest go first)
  snapshotKeep: number
  // suite mod uids the user uninstalled: updates don't bring them back
  uninstalledSuite: string[]
  // world (slot:saveN) -> mod profile id
  worldProfiles: Record<string, string>
  // the last time the suite mods were updated by the app, ms
  lastAutoUpdate?: number
}

export const DEFAULT_SETTINGS: WbSettings = { snapshotKeep: 20, uninstalledSuite: [], worldProfiles: {} }
export const KEEP_RANGE = { min: 3, max: 200 } as const

const file = (dataDir: string) => path.join(dataDir, 'worldbox.json')

function clean(raw: unknown): WbSettings {
  const o = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>
  const keep = Number(o.snapshotKeep)
  const str = (v: unknown) => (typeof v === 'string' && v.trim() && v.length < 1024 ? v.trim() : undefined)
  const wp: Record<string, string> = {}
  if (o.worldProfiles && typeof o.worldProfiles === 'object') {
    for (const [k, v] of Object.entries(o.worldProfiles as Record<string, unknown>)) if (/^slot:save\d{1,2}$/.test(k) && typeof v === 'string' && v.length < 80) wp[k] = v
  }
  return {
    ...(str(o.gameDir) ? { gameDir: str(o.gameDir) } : {}),
    ...(str(o.userDataDir) ? { userDataDir: str(o.userDataDir) } : {}),
    ...(o.manager === 'kestrels-nest' || o.manager === 'studio' ? { manager: o.manager } : {}),
    snapshotKeep: Number.isInteger(keep) ? Math.min(KEEP_RANGE.max, Math.max(KEEP_RANGE.min, keep)) : DEFAULT_SETTINGS.snapshotKeep,
    uninstalledSuite: Array.isArray(o.uninstalledSuite) ? o.uninstalledSuite.filter((u): u is string => typeof u === 'string' && /^[A-Z0-9_]{1,128}$/.test(u)) : [],
    worldProfiles: wp,
    ...(typeof o.lastAutoUpdate === 'number' ? { lastAutoUpdate: o.lastAutoUpdate } : {}),
  }
}

export function loadSettings(dataDir: string): WbSettings {
  try { return clean(JSON.parse(readFileSync(file(dataDir), 'utf-8'))) } catch { return { ...DEFAULT_SETTINGS, uninstalledSuite: [], worldProfiles: {} } }
}

export function saveSettings(dataDir: string, patch: Partial<WbSettings>): WbSettings {
  const next = clean({ ...loadSettings(dataDir), ...patch })
  mkdirSync(dataDir, { recursive: true })
  const tmp = `${file(dataDir)}.tmp`
  writeFileSync(tmp, JSON.stringify(next, null, 2))
  renameSync(tmp, file(dataDir))
  return next
}

export function hasSettings(dataDir: string): boolean { return existsSync(file(dataDir)) }
