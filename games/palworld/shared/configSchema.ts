// The PalWorldSettings.ini form for the core's schema editor, and the file codec that goes
// with it. Everything comes from the SETTINGS table (settings.ts).
//
// The core's codecs (shared/config/formats) handle ini/kv/json; this file is one
// Unreal-struct line, so Palworld brings its own codec with the same read/write shape.
// docs/PALWORLD.md section 10 proposes a codec hook in the contract.

import type { ConfigField, ConfigSchema, ConfigValue, ConfigValues } from '../../../shared/config/schema'
import { parseOptionSettings, updateOptionSettings, decodeValue } from './optionSettings'
import { CATEGORIES, DEFAULT_OPTION_SETTINGS_LINE, SETTINGS, SETTINGS_BY_KEY, plainFromRaw, rawFromPlain, type SettingDef } from './settings'
import { DEFAULT_PORTS, MAX_PLAYERS, SETTINGS_SECTION } from './constants'

/** Raw default values, by key, from the shipped DefaultPalWorldSettings.ini. */
export const DEFAULT_RAW: Readonly<Record<string, string>> = parseOptionSettings(`${SETTINGS_SECTION}\n${DEFAULT_OPTION_SETTINGS_LINE}\n`).raw

function typedDefault(def: SettingDef): ConfigValue | undefined {
  const raw = DEFAULT_RAW[def.key]
  if (raw === undefined) return undefined
  const plain = plainFromRaw(def.key, raw)
  switch (def.type) {
    case 'bool': return decodeValue(raw).kind === 'bool' ? /^true$/i.test(raw.trim()) : undefined
    case 'int':
    case 'float': return Number(plain)
    case 'list': return plain === '' ? [] : plain.split(',')
    default: return plain
  }
}

export function fieldFor(def: SettingDef): ConfigField {
  return {
    key: def.key,
    label: def.label,
    help: def.help,
    type: def.type,
    ...(def.min !== undefined ? { min: def.min } : {}),
    ...(def.max !== undefined ? { max: def.max } : {}),
    ...(def.step !== undefined ? { step: def.step } : {}),
    ...(def.options ? { options: def.options } : {}),
    ...(def.type === 'list' ? { separator: ',' } : {}),
    ...(typedDefault(def) !== undefined ? { default: typedDefault(def) } : {}),
    side: 'server',
    category: CATEGORIES[def.category],
    ...(def.advanced ? { advanced: true } : {}),
    ...(def.secret ? { secret: true } : {}),
    ...(def.managed ? { readOnly: true } : {}),
  }
}

/** The form. Keys the game ignores on a dedicated server are left out (they stay in the file). */
export const SETTINGS_SCHEMA: ConfigSchema = {
  categories: Object.values(CATEGORIES),
  fields: SETTINGS.filter(s => !s.unused).map(fieldFor),
}

/** Just the settings friend groups usually change, for a "Quick settings" view. */
export const QUICK_SETTINGS_SCHEMA: ConfigSchema = {
  categories: Object.values(CATEGORIES),
  fields: SETTINGS.filter(s => s.popular && !s.unused).map(fieldFor),
}

/**
 * The codec the core's config editor uses for PalWorldSettings.ini (same shape as
 * ConfigCodec in shared/config/formats): `read` gives plain strings per key, `write` sets
 * only the given keys and keeps everything else byte for byte.
 */
export const PALWORLD_SETTINGS_CODEC = {
  read(text: string): Record<string, string> {
    const { raw } = parseOptionSettings(text)
    const out: Record<string, string> = {}
    for (const [k, v] of Object.entries(raw)) out[k] = plainFromRaw(k, v)
    return out
  },
  write(text: string, changes: Record<string, string>): string {
    const { raw } = parseOptionSettings(text)
    const encoded: Record<string, string> = {}
    for (const [k, v] of Object.entries(changes)) encoded[k] = rawFromPlain(k, v, raw[k])
    return updateOptionSettings(text, encoded)
  },
}

/**
 * What a brand-new PalWorldSettings.ini should hold: the shipped defaults without the
 * "this is a sample" comments (the server deletes comments when it rewrites the file anyway).
 * The server starts fine with an empty or partial file too; it fills the rest with defaults.
 */
export function initialSettingsText(defaultFileText?: string, eol = '\r\n'): string {
  const line = defaultFileText
    ?.split(/\r?\n/)
    .find(l => /^\s*OptionSettings\s*=/i.test(l))
  return `${SETTINGS_SECTION}${eol}${(line ?? DEFAULT_OPTION_SETTINGS_LINE).trim()}${eol}`
}

// ── Checks the generic engine can't do ──────────────────────────────────────

export interface SettingsIssue {
  key: string
  level: 'error' | 'warning'
  message: string
}

const PLATFORMS = ['Steam', 'Xbox', 'PS5', 'Mac']

/**
 * Palworld rules on top of the schema's own checks. `values` are typed form values (missing
 * keys fall back to the defaults). `gamePort` is the -port the server will start with.
 */
export function settingsIssues(values: ConfigValues, opts: { gamePort?: number } = {}): SettingsIssue[] {
  const v = (k: string): ConfigValue | undefined => (k in values ? values[k] : typedDefault(SETTINGS_BY_KEY.get(k)!))
  const out: SettingsIssue[] = []
  const str = (k: string) => String(v(k) ?? '')
  for (const k of ['ServerName', 'ServerDescription', 'ServerPassword', 'AdminPassword']) {
    if (str(k).includes('"')) out.push({ key: k, level: 'error', message: 'Double quotes (") can\'t be used here.' })
  }
  if (!str('ServerName').trim()) out.push({ key: 'ServerName', level: 'error', message: 'Give the server a name.' })
  if (!str('AdminPassword')) out.push({ key: 'AdminPassword', level: 'error', message: 'The app needs an admin password to save and stop the server safely. It makes one for you.' })
  if (v('RESTAPIEnabled') !== true) out.push({ key: 'RESTAPIEnabled', level: 'error', message: 'The admin API has to be on so the app can save and stop the server safely.' })
  if (!str('ServerPassword')) out.push({ key: 'ServerPassword', level: 'warning', message: 'Without a join password, anyone who finds the address can join.' })
  if (str('AdminPassword') && str('AdminPassword') === str('ServerPassword')) out.push({ key: 'AdminPassword', level: 'error', message: 'The admin password must differ from the join password, or every friend becomes admin.' })
  const players = Number(v('ServerPlayerMaxNum'))
  if (players > MAX_PLAYERS) out.push({ key: 'ServerPlayerMaxNum', level: 'error', message: `Palworld allows at most ${MAX_PLAYERS} players.` })
  if (v('bIsPvP') === true && v('bEnablePlayerToPlayerDamage') !== true) out.push({ key: 'bEnablePlayerToPlayerDamage', level: 'warning', message: 'PvP is on, but players can\'t hurt each other. Turn on "Players can hurt each other" too.' })
  if (Number(v('PalSpawnNumRate')) > 2) out.push({ key: 'PalSpawnNumRate', level: 'warning', message: 'Lots of wild Pals make the server slower, especially with several players.' })
  if (Number(v('BaseCampWorkerMaxNum')) > 30) out.push({ key: 'BaseCampWorkerMaxNum', level: 'warning', message: 'Many working Pals per base make the server slower.' })
  if (v('bHardcore') === true && v('bCharacterRecreateInHardcore') !== true) out.push({ key: 'bHardcore', level: 'warning', message: 'In Hardcore, a player who dies can\'t play on this world again unless "new character after death" is on.' })
  const crossplay = v('CrossplayPlatforms')
  const list = Array.isArray(crossplay) ? crossplay : String(crossplay ?? '').split(',').filter(Boolean)
  for (const p of list) if (!PLATFORMS.includes(p)) out.push({ key: 'CrossplayPlatforms', level: 'error', message: `"${p}" isn't a platform. Use Steam, Xbox, PS5 or Mac.` })
  if (!list.length) out.push({ key: 'CrossplayPlatforms', level: 'error', message: 'Pick at least one platform, or nobody can join.' })
  const gamePort = opts.gamePort ?? DEFAULT_PORTS.game
  const rest = Number(v('RESTAPIPort'))
  if (v('RCONEnabled') === true && Number(v('RCONPort')) === rest) out.push({ key: 'RCONPort', level: 'error', message: 'RCON and the admin API can\'t use the same port.' })
  if (rest === gamePort) out.push({ key: 'RESTAPIPort', level: 'warning', message: 'The admin API uses TCP and the game UDP, so this works, but a different port is less confusing.' })
  if (v('RCONEnabled') === true) out.push({ key: 'RCONEnabled', level: 'warning', message: 'RCON is deprecated and will stop working in a future update; the app doesn\'t need it.' })
  return out
}
