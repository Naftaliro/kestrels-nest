// The 7 Days to Die servers and the module's own settings, as files in the app's data folder.

import { existsSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, writeFileSync } from 'fs'
import { dirname } from 'path'
import { randomBytes } from 'crypto'
import type { CoreContext } from '../../../shared/games/types'
import { applyEdit, freePorts, isServerId, newServer, normalizeServer, type StoredServer } from '../shared/storedServer'
import { PUBLIC_BRANCH } from '../shared/constants'
import { defaultDataDir, defaultInstallDir, serverDir, serverFile, serversDir, settingsFile } from './paths'

export function writeJsonAtomic(path: string, value: unknown) {
  mkdirSync(dirname(path), { recursive: true })
  const tmp = `${path}.${process.pid}.tmp`
  writeFileSync(tmp, JSON.stringify(value, null, 2))
  renameSync(tmp, path)
}

export function readJson<T>(path: string): T | null {
  try { return JSON.parse(readFileSync(path, 'utf-8')) as T } catch { return null }
}

export function listServers(ctx: CoreContext): StoredServer[] {
  const dir = serversDir(ctx)
  if (!existsSync(dir)) return []
  const out: StoredServer[] = []
  for (const id of readdirSync(dir)) {
    if (!isServerId(id)) continue
    const raw = readJson<object>(serverFile(ctx, id))
    if (raw) out.push(normalizeServer({ ...raw, id }))
  }
  return out.sort((a, b) => a.createdAt.localeCompare(b.createdAt))
}

export function getServer(ctx: CoreContext, id: unknown): StoredServer {
  if (!isServerId(id)) throw new Error('Pick a server first.')
  const raw = readJson<object>(serverFile(ctx, id))
  if (!raw) throw new Error('That server is no longer in your list.')
  return normalizeServer({ ...raw, id })
}

export function saveServer(ctx: CoreContext, s: StoredServer) {
  writeJsonAtomic(serverFile(ctx, s.id), s)
}

export function newServerId(): string {
  return `s-${randomBytes(5).toString('hex')}`
}

// servers are listed oldest first; each new one is at least a millisecond after the newest
function createdAfter(others: StoredServer[]): Date {
  const newest = Math.max(0, ...others.map(o => Date.parse(o.createdAt) || 0))
  return new Date(Math.max(Date.now(), newest + 1))
}

/** A new server: ports no other server of ours has, its own data folder, the shared program folder of its branch. */
export function createServer(ctx: CoreContext, input: Partial<StoredServer> = {}, id = newServerId()): StoredServer {
  const others = listServers(ctx)
  const branch = input.branch || PUBLIC_BRANCH
  const ports = freePorts(others)
  const s = newServer(id, input.installDir || defaultInstallDir(ctx, branch), input.dataDir || defaultDataDir(ctx, id), { ...ports, ...input, branch }, createdAfter(others))
  saveServer(ctx, s)
  return s
}

export function updateServer(ctx: CoreContext, id: unknown, patch: unknown): StoredServer {
  const s = applyEdit(getServer(ctx, id), patch)
  saveServer(ctx, s)
  return s
}

export function deleteServer(ctx: CoreContext, id: unknown) {
  if (!isServerId(id)) throw new Error('Pick a server first.')
  rmSync(serverDir(ctx, id), { recursive: true, force: true })
}

// The module's own settings: servers friends shared with a code (for the Play tab), with the
// mods each one said players need
export interface FriendMod { id?: string; name: string; version?: string; author?: string; website?: string }
export interface FriendServer { title: string; address: string; port?: number; hasPassword: boolean; addedAt: string; eacOff?: boolean; mods: FriendMod[]; gameVersion?: string }
export interface SevenDaysSettings { friends: FriendServer[] }

export function loadSettings(ctx: CoreContext): SevenDaysSettings {
  const raw = readJson<Partial<SevenDaysSettings>>(settingsFile(ctx)) || {}
  const friends = Array.isArray(raw.friends) ? raw.friends.filter(f => f && typeof f.address === 'string').slice(0, 50) : []
  return { friends: friends.map(f => ({ ...f, mods: Array.isArray(f.mods) ? f.mods.filter(m => m && typeof m.name === 'string').slice(0, 500) : [] })) }
}

export function saveSettings(ctx: CoreContext, patch: Partial<SevenDaysSettings>) {
  writeJsonAtomic(settingsFile(ctx), { ...loadSettings(ctx), ...patch })
}
