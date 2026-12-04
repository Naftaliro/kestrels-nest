// The Palworld servers and the module's own settings, as files in the app's data folder.

import { existsSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, writeFileSync } from 'fs'
import { dirname } from 'path'
import { randomBytes } from 'crypto'
import type { CoreContext } from '../../../shared/games/types'
import { applyEdit, isServerId, newServer, normalizeServer, type StoredServer } from '../shared/storedServer'
import { DEFAULT_PORTS } from '../shared/constants'
import { defaultInstallDir, serverDir, serverFile, serversDir, settingsFile } from './paths'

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

// A new server: free ports picked (each server needs its own game and admin API port)
// servers are listed oldest first; two made within the same millisecond (a fast disk) would
// tie and come back in the folder's own order (by name on Windows, by hash on ext4), so each
// new one is at least a millisecond after the newest
function createdAfter(others: StoredServer[]): Date {
  const newest = Math.max(0, ...others.map(o => Date.parse(o.createdAt) || 0))
  return new Date(Math.max(Date.now(), newest + 1))
}

export function createServer(ctx: CoreContext, input: Partial<StoredServer> & { installDir?: string }, id = newServerId()): StoredServer {
  const others = listServers(ctx)
  let port = typeof input.port === 'number' ? input.port : DEFAULT_PORTS.game
  let rest = typeof input.restPort === 'number' ? input.restPort : DEFAULT_PORTS.rest
  if (input.port === undefined) while (others.some(o => o.port === port || o.restPort === port)) port += 10
  if (input.restPort === undefined) while (rest === port || others.some(o => o.restPort === rest || o.port === rest)) rest += 10
  const s = newServer(id, input.installDir || defaultInstallDir(ctx, id), { ...input, port, restPort: rest }, createdAfter(others))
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

// The module's own settings: servers friends shared with a code (for the Play tab)
export interface FriendServer { title: string; address: string; port?: number; hasPassword: boolean; addedAt: string }
export interface PalworldSettings { friends: FriendServer[] }

export function loadSettings(ctx: CoreContext): PalworldSettings {
  const raw = readJson<Partial<PalworldSettings>>(settingsFile(ctx)) || {}
  return { friends: Array.isArray(raw.friends) ? raw.friends.filter(f => f && typeof f.address === 'string').slice(0, 50) : [] }
}

export function saveSettings(ctx: CoreContext, patch: Partial<PalworldSettings>) {
  writeJsonAtomic(settingsFile(ctx), { ...loadSettings(ctx), ...patch })
}
