// Share codes for 7 Days to Die: the address (and the join password only when the host ticks
// the box), the rules friends care about (world, difficulty, PvP...), whether the anti-cheat is
// off, and the server's mods, each marked with who needs it. Friends see "install these N mods"
// with the author and website from each mod's ModInfo.xml; mods only the server needs are
// listed as such so nobody hunts for them. Never the telnet password or anything admin. Pure.

import type { ShareBundle, ShareMod } from '../../../shared/share/shareCode'
import type { ConfigValue } from '../../../shared/config/schema'
import { SEVENDAYS_GAME_ID } from './constants'
import { DIFFICULTY_PRESETS, presetForCode } from './sandbox'

/** serverconfig.xml values friends see before joining. Never passwords, ports of the admin console, or folders. */
export const SHAREABLE_KEYS = ['ServerName', 'ServerDescription', 'GameWorld', 'WorldGenSize', 'SandboxCode', 'PlayerKillingMode', 'ServerMaxPlayerCount', 'BuildCreate', 'EACEnabled', 'ServerAllowCrossplay', 'LandClaimCount', 'LandClaimSize'] as const

const NEVER = new Set(['ServerPassword', 'TelnetPassword', 'TelnetPort', 'TelnetEnabled', 'WebDashboardPort', 'WebDashboardEnabled', 'UserDataFolder', 'AdminFileName'])

const BOOLS = new Set(['BuildCreate', 'EACEnabled', 'ServerAllowCrossplay'])
const INTS = new Set(['PlayerKillingMode', 'ServerMaxPlayerCount', 'LandClaimCount', 'LandClaimSize', 'WorldGenSize'])

export function shareableSettings(plain: Record<string, string>): Record<string, ConfigValue> {
  const out: Record<string, ConfigValue> = {}
  for (const k of SHAREABLE_KEYS) {
    if (NEVER.has(k) || !(k in plain)) continue
    const v = plain[k]
    if (BOOLS.has(k)) out[k] = /^true$/i.test(v)
    else if (INTS.has(k)) { const n = Number(v); if (Number.isInteger(n)) out[k] = n }
    else out[k] = v.replace(/[\u0000-\u001f\u007f]/g, ' ').slice(0, 200)
  }
  return out
}

export interface ShareableMod { id: string; name: string; version?: string; playersNeedIt: boolean; author?: string; website?: string }

/** What friends need besides the mod list: per mod where to get it, and the anti-cheat. */
export interface SevenDaysExtra { eacOff: boolean; links: Array<{ id: string; author?: string; website?: string }> }

export function buildShareBundle(o: { title?: string; version?: string; address?: string; port: number; password?: string; settings: Record<string, ConfigValue>; mods: ShareableMod[] }): ShareBundle {
  const mods: ShareMod[] = o.mods.filter(m => /^[A-Za-z0-9_-]{1,100}$/.test(m.id)).slice(0, 500).map(m => ({
    source: 'custom', id: m.id, side: m.playersNeedIt ? 'both' : 'server', name: m.name.slice(0, 120), ...(m.version ? { version: m.version.slice(0, 40) } : {}),
  }))
  const extra: SevenDaysExtra = {
    eacOff: o.settings.EACEnabled === false,
    links: o.mods.filter(m => m.playersNeedIt && (m.author || m.website)).slice(0, 500).map(m => ({ id: m.id, ...(m.author ? { author: m.author.slice(0, 120) } : {}), ...(m.website ? { website: m.website } : {}) })),
  }
  return {
    v: 1,
    game: SEVENDAYS_GAME_ID,
    ...(o.version ? { gameVersion: o.version.slice(0, 64) } : {}),
    ...(o.title ? { title: o.title.slice(0, 80) } : {}),
    mods,
    configs: { serverconfig: o.settings },
    ...(o.address ? { server: { address: o.address, port: o.port, ...(o.password ? { password: o.password } : {}) } } : {}),
    extra,
    createdAt: new Date().toISOString(),
  }
}

/** The extra part of a code, checked (a code comes from anyone). */
export function readExtra(x: unknown): SevenDaysExtra {
  const e = (x && typeof x === 'object' ? x : {}) as Record<string, unknown>
  const links = Array.isArray(e.links) ? e.links : []
  return {
    eacOff: e.eacOff === true,
    links: links.slice(0, 500).flatMap(l => {
      const o = (l && typeof l === 'object' ? l : {}) as Record<string, unknown>
      if (typeof o.id !== 'string' || !/^[A-Za-z0-9_-]{1,100}$/.test(o.id)) return []
      const author = typeof o.author === 'string' ? o.author.replace(/[\u0000-\u001f\u007f]/g, ' ').slice(0, 120) : undefined
      const website = typeof o.website === 'string' && /^https:\/\/[^\s"<>]{1,400}$/i.test(o.website) ? o.website : undefined
      return [{ id: o.id, ...(author ? { author } : {}), ...(website ? { website } : {}) }]
    }),
  }
}

/** The mods a friend has to install, with where to get them. */
export function modsPlayersNeed(b: ShareBundle): Array<{ id: string; name: string; version?: string; author?: string; website?: string }> {
  const links = new Map(readExtra(b.extra).links.map(l => [l.id, l]))
  return b.mods.filter(m => m.side === 'both' || m.side === 'client').map(m => {
    const l = links.get(m.id)
    return { id: m.id, name: m.name || m.id, ...(m.version ? { version: m.version } : {}), ...(l?.author ? { author: l.author } : {}), ...(l?.website ? { website: l.website } : {}) }
  })
}

const PVP: Record<number, string> = { 0: 'No player killing.', 1: 'Players can only hurt allies.', 2: 'Players can only hurt strangers.', 3: 'Players can hurt everyone (PvP on).' }

/** What a friend sees before using a code, in plain words. */
export function previewLines(b: ShareBundle): string[] {
  const lines: string[] = []
  const s = ((b.configs || {}).serverconfig || {}) as Record<string, ConfigValue>
  const extra = readExtra(b.extra)
  if (b.server?.address) lines.push(`Server: ${b.server.address}${b.server.port ? `:${b.server.port}` : ''}${b.server.password ? ' (the join password is included)' : ''}`)
  if (b.gameVersion) lines.push(`Game version: ${b.gameVersion}. Yours has to be the same.`)
  if (typeof s.GameWorld === 'string') lines.push(`World: ${s.GameWorld === 'RWG' ? 'a random world' : s.GameWorld}`)
  if (typeof s.SandboxCode === 'string') {
    const p = presetForCode(s.SandboxCode)
    lines.push(p ? `Difficulty: ${p.name} (${p.blurb.split(':')[0]})` : 'Difficulty: custom game rules')
  }
  if (typeof s.PlayerKillingMode === 'number' && PVP[s.PlayerKillingMode]) lines.push(PVP[s.PlayerKillingMode])
  if (typeof s.ServerMaxPlayerCount === 'number') lines.push(`Up to ${s.ServerMaxPlayerCount} players.`)
  if (s.BuildCreate === true) lines.push('Creative mode is on.')
  const need = modsPlayersNeed(b)
  const serverOnly = b.mods.filter(m => m.side === 'server')
  if (need.length) lines.push(`You need ${need.length === 1 ? 'this mod' : `these ${need.length} mods`} to join: ${need.map(m => m.name + (m.version ? ` ${m.version}` : '')).join(', ')}.`)
  if (serverOnly.length) lines.push(`Server-only mods (nothing to install): ${serverOnly.map(m => m.name || m.id).join(', ')}.`)
  if (extra.eacOff) lines.push('The anti-cheat is off on this server: start the game with "Launch game without EAC".')
  if (!need.length && !extra.eacOff) lines.push('Nothing to install: join from 7 Days to Die, Join a Game, Connect to IP.')
  return lines
}

export { DIFFICULTY_PRESETS }
