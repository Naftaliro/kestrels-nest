// Share codes for Valheim. The host's code holds the server's mods at their exact versions
// (with which side needs each), the mods' settings players need too, and how to get in: the
// address, or the crossplay join code. A friend's app turns it into a new client profile:
// mods installed at those versions, settings merged in, then the mod list checked against
// the host's.

import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'fs'
import { join } from 'path'
import type { CoreContext, ShareBundle } from '../../../shared/games/types'
import type { ShareMod } from '../../../shared/share/shareCode'
import type { ConfigValue } from '../../../shared/config/schema'
import { BEPINEX_PACK_FULL_NAME } from '../shared/constants'
import { CFG_CODEC } from '../shared/coreSchemas'
import { compareModSets } from '../shared/thunderstore'
import type { Side } from '../shared/types'
import { getServer, listServers, readJson, writeJsonAtomic } from './store'
import { serverModsDir, profileDir } from './paths'
import { readSet, installMods, writeSet, newClientProfileId, type ModDeps } from './mods'
import { liveInfo } from './server'

// settings that look private never go into a code (an admin's id list, a webhook)
const SECRET_KEY = /pass(word)?|token|secret|webhook|api.?key|admin|steam.?id|whitelist|blacklist|ban/i
const MAX_CFG_FILES = 60

export interface ShareExtra {
  joinCode?: string
  crossplay?: boolean
  world?: string
  serverName?: string
  // the server's whole mod list, for the friend's compare (sides included)
  hostMods?: Array<{ fullName: string; version: string; side: Side }>
}

export function sharedConfigs(dir: string): Record<string, Record<string, ConfigValue>> {
  const out: Record<string, Record<string, ConfigValue>> = {}
  for (const f of listCfg(dir)) {
    if (Object.keys(out).length >= MAX_CFG_FILES) break
    if (f.name.toLowerCase() === 'bepinex.cfg' || !/^[A-Za-z0-9_.-]{1,64}$/.test(f.name)) continue
    let values: Record<string, string>
    try { values = CFG_CODEC.read(readFileSync(f.path, 'utf-8')) } catch { continue }
    const kept: Record<string, ConfigValue> = {}
    for (const [k, v] of Object.entries(values)) if (!SECRET_KEY.test(k) && k.length <= 200 && v.length <= 2000) kept[k] = v
    if (Object.keys(kept).length) out[f.name] = kept
  }
  return out
}

function listCfg(dir: string): Array<{ name: string; path: string }> {
  const cfg = join(dir, 'BepInEx', 'config')
  if (!existsSync(cfg)) return []
  return readdirSync(cfg).filter(n => n.toLowerCase().endsWith('.cfg')).sort().map(name => ({ name, path: join(cfg, name) }))
}

export async function exportBundle(ctx: CoreContext, opts: { profileId?: string; address?: string; includePassword?: boolean }): Promise<ShareBundle> {
  const s = opts.profileId ? getServer(ctx, opts.profileId) : listServers(ctx)[0]
  if (!s) throw new Error('Make a server first: a code shares a server.')
  const dir = serverModsDir(ctx, s.id)
  const set = s.modded ? readSet(dir) : { mods: [], loader: undefined }
  const mods: ShareMod[] = []
  if (s.modded && set.loader) mods.push({ source: 'thunderstore', id: BEPINEX_PACK_FULL_NAME, version: set.loader, side: 'both', name: 'Mod loader (BepInEx)' })
  for (const m of set.mods.filter(x => x.enabled)) mods.push({ source: 'thunderstore', id: m.fullName, version: m.version, side: m.side || 'unknown', name: m.fullName.split('-').slice(1).join('-') })
  const live = liveInfo(s.id)
  const extra: ShareExtra = {
    crossplay: s.crossplay, world: s.world, serverName: s.name,
    ...(s.crossplay && live?.joinCode ? { joinCode: live.joinCode } : {}),
    hostMods: mods.map(m => ({ fullName: m.id, version: m.version || '', side: m.side })),
  }
  const address = opts.address?.trim()
  return {
    v: 1, game: 'valheim', title: s.name, mods,
    ...(s.modded ? { configs: sharedConfigs(dir) } : {}),
    ...(address ? { server: { address, port: s.port, ...(opts.includePassword && s.password ? { password: s.password } : {}) } } : {}),
    // with only a join code, the password (when shared) rides along in the extras
    extra: { ...extra, ...(opts.includePassword && s.password && !address ? { password: s.password } : {}) },
    ...(live?.version ? { gameVersion: live.version } : {}),
    createdAt: new Date().toISOString(),
  }
}

function extraOf(b: ShareBundle): ShareExtra & { password?: string } {
  const e = (b.extra && typeof b.extra === 'object' ? b.extra : {}) as Record<string, unknown>
  const str = (v: unknown, max = 200) => (typeof v === 'string' && v.length <= max ? v : undefined)
  const hostMods = Array.isArray(e.hostMods) ? e.hostMods.filter((m): m is { fullName: string; version: string; side: Side } => !!m && typeof m.fullName === 'string' && typeof m.version === 'string').slice(0, 2000) : undefined
  return {
    joinCode: str(e.joinCode, 20) && /^[A-Za-z0-9]{4,12}$/.test(e.joinCode as string) ? (e.joinCode as string) : undefined,
    crossplay: e.crossplay === true, world: str(e.world), serverName: str(e.serverName), password: str(e.password),
    ...(hostMods ? { hostMods } : {}),
  }
}

// which mods a player installs: not the server-only ones
export const forPlayers = (b: ShareBundle) => b.mods.filter(m => m.source === 'thunderstore' && m.side !== 'server')

export function previewLines(b: ShareBundle): string[] {
  const e = extraOf(b)
  const mods = forPlayers(b).filter(m => m.id !== BEPINEX_PACK_FULL_NAME)
  const serverOnly = b.mods.filter(m => m.side === 'server')
  const lines = [`Valheim: ${b.title || e.serverName || 'a server'}`]
  lines.push(mods.length ? `Makes a new mod profile with ${mods.length} mod${mods.length === 1 ? '' : 's'} at the host's exact versions (and the mod loader).` : 'No mods: you play the normal game.')
  if (serverOnly.length) lines.push(`${serverOnly.length} mod${serverOnly.length === 1 ? ' runs' : 's run'} only on the server; you don't need ${serverOnly.length === 1 ? 'it' : 'them'}.`)
  const unknown = mods.filter(m => m.side === 'unknown').length
  if (unknown) lines.push(`${unknown} mod${unknown === 1 ? "'s" : "s'"} side isn't known, so ${unknown === 1 ? "it's" : "they're"} installed to be safe.`)
  const cfgs = Object.keys(b.configs || {}).length
  if (cfgs) lines.push(`Copies the host's settings for ${cfgs} mod settings file${cfgs === 1 ? '' : 's'}.`)
  if (e.joinCode) lines.push(`Join code: ${e.joinCode} (in Valheim: Join game > Add server > type the code).`)
  if (b.server) lines.push(`Server address: ${b.server.address}${b.server.port ? `:${b.server.port}` : ''}${b.server.password ? ' (password included)' : ''}`)
  else if (e.crossplay && !e.joinCode) lines.push('Crossplay server: ask the host for the join code (it changes every time the server starts).')
  return lines
}

// A friend's code into a new client profile
export async function importBundle(ctx: CoreContext, d: ModDeps, b: ShareBundle): Promise<{ success: boolean; message?: string; profileId?: string }> {
  if (b.game !== 'valheim') return { success: false, message: "That code isn't for Valheim." }
  const e = extraOf(b)
  const id = newClientProfileId()
  const dir = profileDir(ctx, id)
  mkdirSync(dir, { recursive: true })
  writeSet(dir, { name: `From ${b.title || e.serverName || 'a friend'}`.slice(0, 80), createdAt: new Date().toISOString(), mods: [] })
  const ref = { kind: 'client' as const, id }
  const mods = forPlayers(b)
  if (mods.length) {
    const roots = mods.filter(m => m.id !== BEPINEX_PACK_FULL_NAME).map(m => (m.version ? `${m.id}-${m.version}` : m.id))
    const loader = mods.find(m => m.id === BEPINEX_PACK_FULL_NAME)
    await installMods(d, ref, [...(loader?.version ? [`${loader.id}-${loader.version}`] : []), ...roots], 'exact')
    // sides as the host knows them
    const set = readSet(dir)
    for (const m of set.mods) {
      const host = b.mods.find(x => x.id.toLowerCase() === m.fullName.toLowerCase())
      if (host && host.side !== 'unknown') m.side = host.side
    }
    writeSet(dir, set)
  }
  const merged = mergeConfigs(dir, b.configs || {})
  writeJsonAtomic(join(dir, 'join.json'), {
    ...(b.server ? { address: b.server.address, port: b.server.port, ...(b.server.password ? { password: b.server.password } : {}) } : {}),
    ...(e.joinCode ? { joinCode: e.joinCode } : {}),
    ...(e.password && !b.server?.password ? { password: e.password } : {}),
    title: b.title || e.serverName || '',
  })
  const diff = compareWithHost(dir, b)
  const parts = [`Made the profile "${readSet(dir).name}"`]
  if (mods.length) parts.push(`with ${readSet(dir).mods.length} mod${readSet(dir).mods.length === 1 ? '' : 's'}`)
  if (merged) parts.push(`and the host's settings in ${merged} file${merged === 1 ? '' : 's'}`)
  const msg = `${parts.join(' ')}.${diff.length ? ` ${diff.length} mod${diff.length === 1 ? " doesn't" : "s don't"} match the host's: see the Mods tab.` : ''}`
  return { success: true, message: msg, profileId: id }
}

// the host's values over the profile's files, key by key (comments and other keys stay)
export function mergeConfigs(dir: string, configs: Record<string, Record<string, ConfigValue>>): number {
  const cfgDir = join(dir, 'BepInEx', 'config')
  let n = 0
  for (const [name, values] of Object.entries(configs)) {
    if (!/^[A-Za-z0-9_.-]{1,64}\.cfg$/i.test(name) || name.toLowerCase() === 'bepinex.cfg') continue
    const path = join(cfgDir, name)
    const before = existsSync(path) ? readFileSync(path, 'utf-8') : ''
    const changes: Record<string, string> = {}
    for (const [k, v] of Object.entries(values)) if (!SECRET_KEY.test(k) && !/[\r\n]/.test(String(v))) changes[k] = Array.isArray(v) ? v.join(', ') : String(v)
    if (!Object.keys(changes).length) continue
    mkdirSync(cfgDir, { recursive: true })
    writeFileSync(path, CFG_CODEC.write(before, changes))
    n++
  }
  return n
}

// "can I join": the profile's mods against the host's
export function compareWithHost(dir: string, b: ShareBundle) {
  const e = extraOf(b)
  const host = (e.hostMods || b.mods.map(m => ({ fullName: m.id, version: m.version || '', side: m.side as Side })))
  const set = readSet(dir)
  const guest = [...(set.loader ? [{ fullName: BEPINEX_PACK_FULL_NAME, version: set.loader, enabled: true }] : []), ...set.mods.map(m => ({ fullName: m.fullName, version: m.version, enabled: m.enabled }))]
  const sides = new Map(host.map(m => [m.fullName.toLowerCase(), m.side]))
  return compareModSets(host.map(m => ({ ...m, enabled: true })), guest, n => sides.get(n.toLowerCase()) || 'unknown')
}

export function joinInfo(ctx: CoreContext, profileId: string): { address?: string; port?: number; password?: string; joinCode?: string; title?: string } | null {
  return readJson(join(profileDir(ctx, profileId), 'join.json'))
}
