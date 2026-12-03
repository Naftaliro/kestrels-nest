// Share codes for Palworld: the server address (and the join password only when the host
// says so), the server's mods (Windows server), and the client-safe settings so friends see
// the rules before they join (XP rate, PvP, death penalty...). Never the admin password:
// it isn't in the settings this reads from, and the core checks every code against the app's
// secrets as well. Pure.

import type { ShareBundle, ShareMod } from '../../../shared/share/shareCode'
import type { ConfigValue } from '../../../shared/config/schema'
import { PALWORLD_GAME_ID } from './constants'
import { SETTINGS_BY_KEY } from './settings'

/** Settings friends care about before joining. Never passwords or admin things. */
export const SHAREABLE_KEYS = [
  'ServerName', 'ServerDescription', 'ExpRate', 'PalCaptureRate', 'PalSpawnNumRate', 'DayTimeSpeedRate', 'NightTimeSpeedRate',
  'PlayerStomachDecreaceRate', 'CollectionDropRate', 'ItemWeightRate', 'PalEggDefaultHatchingTime', 'WorkSpeedRate',
  'DeathPenalty', 'bHardcore', 'bPalLost', 'bEnableInvaderEnemy', 'BuildObjectDeteriorationDamageRate', 'BaseCampMaxNumInGuild',
  'BaseCampWorkerMaxNum', 'bIsPvP', 'bEnablePlayerToPlayerDamage', 'bEnableFastTravel', 'bShowPlayerList', 'bEnableVoiceChat',
  'bAllowClientMod', 'CrossplayPlatforms',
] as const

const NEVER = new Set(['AdminPassword', 'ServerPassword', 'RCONPort', 'RCONEnabled', 'RESTAPIEnabled', 'RESTAPIPort', 'BanListURL', 'PublicIP'])

/** The client-safe values from the ini's plain values (PALWORLD_SETTINGS_CODEC.read), typed. */
export function shareableSettings(plain: Record<string, string>, players?: number): Record<string, ConfigValue> {
  const out: Record<string, ConfigValue> = {}
  for (const k of SHAREABLE_KEYS) {
    if (NEVER.has(k) || !(k in plain)) continue
    const def = SETTINGS_BY_KEY.get(k)
    const v = plain[k]
    if (def?.type === 'bool') out[k] = /^true$/i.test(v)
    else if (def?.type === 'int' || def?.type === 'float') { const n = Number(v); if (Number.isFinite(n)) out[k] = n }
    else if (def?.type === 'list') out[k] = v ? v.split(',') : []
    else out[k] = v.slice(0, 200)
  }
  if (players) out.ServerPlayerMaxNum = players
  return out
}

export function buildShareBundle(o: {
  title?: string
  version?: string
  address?: string
  port: number
  password?: string
  settings: Record<string, ConfigValue>
  mods: Array<{ packageName: string; version?: string; side: ShareMod['side']; name?: string; workshopId?: string }>
}): ShareBundle {
  return {
    v: 1,
    game: PALWORLD_GAME_ID,
    ...(o.version ? { gameVersion: o.version } : {}),
    ...(o.title ? { title: o.title.slice(0, 80) } : {}),
    mods: o.mods.map(m => (m.workshopId && /^\d{1,20}$/.test(m.workshopId)
      ? { source: 'workshop' as const, id: m.workshopId, side: m.side, name: m.name || m.packageName, ...(m.version ? { version: m.version } : {}) }
      : { source: 'custom' as const, id: m.packageName, side: m.side, ...(m.name ? { name: m.name } : {}), ...(m.version ? { version: m.version } : {}) })),
    configs: { settings: o.settings },
    ...(o.address ? { server: { address: o.address, port: o.port, ...(o.password ? { password: o.password } : {}) } } : {}),
    createdAt: new Date().toISOString(),
  }
}

const RATE_LABELS: Record<string, string> = {
  ExpRate: 'Experience', PalCaptureRate: 'Capture chance', PalSpawnNumRate: 'Wild Pals', WorkSpeedRate: 'Pal work speed', CollectionDropRate: 'Gathering',
}
const DEATH: Record<string, string> = { None: 'drop nothing', Item: 'drop items', ItemAndEquipment: 'drop items and gear', All: 'drop everything, Pals included' }

/** What a friend sees before using a code, in plain words. */
export function previewLines(b: ShareBundle): string[] {
  const lines: string[] = []
  const s = (b.configs?.settings || {}) as Record<string, ConfigValue>
  if (b.server?.address) lines.push(`Server: ${b.server.address}${b.server.port ? `:${b.server.port}` : ''}${b.server.password ? ' (the join password is included)' : ''}`)
  if (typeof s.ServerName === 'string' && s.ServerName) lines.push(`Name: ${s.ServerName}`)
  const rates = Object.entries(RATE_LABELS).filter(([k]) => typeof s[k] === 'number' && s[k] !== 1).map(([k, label]) => `${label} x${s[k]}`)
  if (rates.length) lines.push(`Rates: ${rates.join(', ')}`)
  if (typeof s.DeathPenalty === 'string') lines.push(`When you die you ${DEATH[s.DeathPenalty] || s.DeathPenalty}.`)
  if (s.bIsPvP === true) lines.push('PvP is on.')
  if (s.bHardcore === true) lines.push('Hardcore: dying is final.')
  if (typeof s.ServerPlayerMaxNum === 'number') lines.push(`Up to ${s.ServerPlayerMaxNum} players.`)
  if (b.mods.length) lines.push(`Server mods: ${b.mods.map(m => m.name || m.id).join(', ')}. The server runs them; players only need the ones marked for players.`)
  lines.push('Join in Palworld: Join Multiplayer Game, then type the address at the bottom.')
  return lines
}
