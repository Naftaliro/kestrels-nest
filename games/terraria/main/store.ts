// The Terraria servers and the module's own settings, as files in the app's data folder.

import { existsSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, writeFileSync } from 'fs'
import { dirname } from 'path'
import { randomBytes } from 'crypto'
import type { CoreContext } from '../../../shared/games/types'
import { applyEdit, isServerId, newServer, normalizeServer, type StoredServer } from '../shared/storedServer'
import { DEFAULT_PORT } from '../shared/constants'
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

/** A new server with a free port (each server needs its own). */
export function createServer(ctx: CoreContext, input: Partial<StoredServer> & { installDir?: string }, id = newServerId()): StoredServer {
  const others = listServers(ctx)
  let port = typeof input.port === 'number' ? input.port : DEFAULT_PORT
  if (input.port === undefined) while (others.some(o => o.port === port)) port += 1
  const s = newServer(id, input.installDir || defaultInstallDir(ctx, id), { ...input, port })
  saveServer(ctx, s)
  return s
}

export function updateServer(ctx: CoreContext, id: unknown, patch: unknown): StoredServer {
  const s = applyEdit(getServer(ctx, id), patch)
  saveServer(ctx, s)
  return s
}

/** For the app's own changes (fields the window can't touch). */
export function patchServer(ctx: CoreContext, id: string, patch: Partial<StoredServer>): StoredServer {
  const s = normalizeServer({ ...getServer(ctx, id), ...patch, id })
  for (const k of Object.keys(patch) as Array<keyof StoredServer>) if (patch[k] === undefined) delete (s as unknown as Record<string, unknown>)[k]
  saveServer(ctx, s)
  return s
}

export function deleteServer(ctx: CoreContext, id: unknown) {
  if (!isServerId(id)) throw new Error('Pick a server first.')
  rmSync(serverDir(ctx, id), { recursive: true, force: true })
}

export interface FriendServer { title: string; address: string; port?: number; hasPassword: boolean; variant: 'vanilla' | 'tmodloader'; addedAt: string }
export interface TerrariaSettings { friends: FriendServer[] }

export function loadSettings(ctx: CoreContext): TerrariaSettings {
  const raw = readJson<Partial<TerrariaSettings>>(settingsFile(ctx)) || {}
  return { friends: Array.isArray(raw.friends) ? raw.friends.filter(f => f && typeof f.address === 'string').slice(0, 50) : [] }
}

export function saveSettings(ctx: CoreContext, patch: Partial<TerrariaSettings>) {
  writeJsonAtomic(settingsFile(ctx), { ...loadSettings(ctx), ...patch })
}
