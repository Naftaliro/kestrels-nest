// What the Configs tab shows. Two kinds:
//   - the server's options and the world's advanced game settings, changed through the HTTPS API
//     (the server keeps them itself; keys and value formats from a real 1.2.5 server:
//     GetServerOptions / GetAdvancedGameSettings send every value as a string, "True"/"False",
//     "300.0"). Made while the server is stopped, they're applied on its next start.
//   - a few Engine.ini / Game.ini lines, in the core's config editor (UE_INI_CODEC).
// Pure.

import type { ConfigSchema } from '../../../shared/config/schema'
import { ueKey } from './ueIni'
import { MAX_PLAYERS } from './constants'

export type ApiFieldType = 'bool' | 'minutes' | 'enum' | 'int'

export interface ApiField {
  key: string
  label: string
  help?: string
  type: ApiFieldType
  options?: Array<{ value: string; label: string }>
  min?: number
  max?: number
  default: string
}

export const SERVER_OPTIONS: ApiField[] = [
  { key: 'FG.DSAutoPause', label: 'Pause when nobody is on', type: 'bool', default: 'True', help: 'The factory stops while the server is empty, so nothing runs out or breaks while you are away.' },
  { key: 'FG.DSAutoSaveOnDisconnect', label: 'Save when a player leaves', type: 'bool', default: 'True' },
  { key: 'FG.AutosaveInterval', label: 'Autosave every', type: 'minutes', min: 1, max: 120, default: '300.0', help: 'Minutes between the server\'s own saves.' },
  { key: 'FG.NetworkQuality', label: 'Network quality', type: 'enum', default: '1', options: [{ value: '0', label: 'Low' }, { value: '1', label: 'Normal' }, { value: '2', label: 'High' }, { value: '3', label: 'Ultra' }], help: 'Higher sends more updates to players; needs a good upload speed.' },
  { key: 'FG.EnableSeasonalEvents', label: 'Seasonal events (like FICSMAS)', type: 'bool', default: 'True' },
  { key: 'FG.SendGameplayData', label: 'Send gameplay data to the game\'s makers', type: 'bool', default: 'False' },
]

export const ADVANCED_SETTINGS: ApiField[] = [
  { key: 'FG.GameRules.NoPower', label: 'No power needed', type: 'bool', default: 'False' },
  { key: 'FG.GameRules.NoFuelCost', label: 'No fuel cost', type: 'bool', default: 'False' },
  { key: 'FG.GameRules.DisableArachnidCreatures', label: 'Hide spiders (arachnophobia mode)', type: 'bool', default: 'False' },
  { key: 'FG.GameRules.NoUnlockCost', label: 'Unlocks are free', type: 'bool', default: 'False' },
  { key: 'FG.GameRules.UnlockAllResearchSchematics', label: 'Unlock all MAM research', type: 'bool', default: 'False' },
  { key: 'FG.GameRules.UnlockInstantAltRecipes', label: 'Unlock all alternate recipes', type: 'bool', default: 'False' },
  { key: 'FG.GameRules.UnlockAllResourceSinkSchematics', label: 'Unlock the whole AWESOME Shop', type: 'bool', default: 'False' },
  { key: 'FG.GameRules.GiveAllTiers', label: 'Unlock all tiers', type: 'bool', default: 'False' },
  { key: 'FG.PlayerRules.NoBuildCost', label: 'Building is free', type: 'bool', default: 'False' },
  { key: 'FG.PlayerRules.GodMode', label: 'Players can\'t be hurt', type: 'bool', default: 'False' },
  { key: 'FG.PlayerRules.FlightMode', label: 'Players can fly', type: 'bool', default: 'False' },
]

export const CREATIVE_WARNING = 'Turning on any of these makes the world a creative-mode world for good: achievements stay off for it, even if you turn them off again. The app takes a snapshot of the world first.'

const isBool = (v: string) => /^(true|false)$/i.test(v)

/** A value from the form as the server wants it, or null when it doesn't fit. */
export function apiValue(f: ApiField, v: unknown): string | null {
  switch (f.type) {
    case 'bool': return typeof v === 'boolean' ? (v ? 'True' : 'False') : typeof v === 'string' && isBool(v) ? (/^true$/i.test(v) ? 'True' : 'False') : null
    case 'minutes': {
      const n = Number(v)
      if (!Number.isFinite(n) || n < (f.min ?? 1) || n > (f.max ?? 1440)) return null
      return `${(Math.round(n * 60)).toFixed(1)}`
    }
    case 'enum': return typeof v === 'string' && f.options?.some(o => o.value === v) ? v : null
    case 'int': {
      const n = Number(v)
      return Number.isInteger(n) && n >= (f.min ?? 0) && n <= (f.max ?? 1e6) ? String(n) : null
    }
  }
}

/** The server's string as the form's value. */
export function formValue(f: ApiField, raw: string | undefined): boolean | number | string {
  const s = raw ?? f.default
  switch (f.type) {
    case 'bool': return /^true$/i.test(s)
    case 'minutes': return Math.round((Number(s) || 0) / 60)
    case 'int': return Number(s) || 0
    default: return s
  }
}

/** Only known keys with good values, as strings (what the API takes). */
export function cleanApiChanges(fields: ApiField[], values: Record<string, unknown>): { changes: Record<string, string>; problems: Record<string, string> } {
  const changes: Record<string, string> = {}
  const problems: Record<string, string> = {}
  for (const [k, v] of Object.entries(values || {})) {
    const f = fields.find(x => x.key === k)
    if (!f) continue
    const s = apiValue(f, v)
    if (s === null) problems[k] = f.type === 'minutes' ? `Between ${f.min} and ${f.max} minutes.` : 'That value doesn\'t fit.'
    else changes[k] = s
  }
  return { changes, problems }
}

// ── The ini files (core config editor) ──

export const GAME_SESSION = '/Script/Engine.GameSession'
export const MAX_PLAYERS_KEY = ueKey(GAME_SESSION, 'MaxPlayers')

export const GAME_INI_SCHEMA: ConfigSchema = {
  categories: ['Players'],
  fields: [
    { key: MAX_PLAYERS_KEY, label: 'Max players', type: 'int', min: 1, max: MAX_PLAYERS, default: 4, category: 'Players', help: 'The game\'s own limit is 4 unless this is set. More than 8 needs a strong PC and a good upload speed.' },
  ],
}

export const ENGINE_INI_SCHEMA: ConfigSchema = {
  categories: ['Saves', 'Network'],
  fields: [
    { key: ueKey('/Script/FactoryGame.FGSaveSession', 'mNumRotatingAutosaves'), label: 'Autosaves to keep', type: 'int', min: 1, max: 50, default: 3, category: 'Saves', help: 'How many autosaves the server rotates through before writing over the oldest.' },
    { key: ueKey('/Script/OnlineSubsystemUtils.IpNetDriver', 'NetServerMaxTickRate'), label: 'Server updates per second', type: 'int', min: 10, max: 120, default: 30, category: 'Network', advanced: true, help: 'Higher feels smoother for players; costs CPU and upload. 30 is the game\'s own.' },
    { key: ueKey('/Script/OnlineSubsystemUtils.IpNetDriver', 'ConnectionTimeout'), label: 'Drop a silent player after (seconds)', type: 'int', min: 10, max: 600, default: 60, category: 'Network', advanced: true },
    { key: ueKey('/Script/OnlineSubsystemUtils.IpNetDriver', 'InitialConnectTimeout'), label: 'Time allowed to join (seconds)', type: 'int', min: 10, max: 600, default: 120, category: 'Network', advanced: true, help: 'Raise it when friends on slow connections time out while loading in.' },
  ],
}
