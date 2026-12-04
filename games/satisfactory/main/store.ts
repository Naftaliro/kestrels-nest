// The Satisfactory servers and the module's own settings, as files in the app's data folder.

import { existsSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, writeFileSync } from 'fs'
import { dirname } from 'path'
import { randomBytes } from 'crypto'
import type { CoreContext } from '../../../shared/games/types'
import { applyEdit, freePorts, isServerId, newServer, normalizeServer, uniqueSessionName, type StoredServer } from '../shared/storedServer'
import { defaultInstallDir, modsFile, serverDir, serverFile, serversDir, settingsFile } from './paths'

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

// servers are listed oldest first; two made within the same millisecond (a fast disk) would
// tie and come back in the folder's own order, so each new one is at least a millisecond after
// the newest
function createdAfter(others: StoredServer[]): Date {
  const newest = Math.max(0, ...others.map(o => Date.parse(o.createdAt) || 0))
  return new Date(Math.max(Date.now(), newest + 1))
}

// A new server: free ports and a world name no other server of ours uses (they share one save folder)
export function createServer(ctx: CoreContext, input: Partial<StoredServer> & { installDir?: string }, id = newServerId()): StoredServer {
  const others = listServers(ctx)
  const free = freePorts(others)
  const sessionName = uniqueSessionName(input.sessionName || input.name || 'My factory', others.map(o => o.sessionName))
  const s = newServer(id, input.installDir || defaultInstallDir(ctx, id), { ...input, port: input.port ?? free.port, reliablePort: input.reliablePort ?? free.reliablePort, sessionName }, createdAfter(others))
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
export interface FriendServer {
  title: string
  address: string
  port?: number
  hasPassword: boolean
  addedAt: string
  gameVersion?: string
  // the mods the code asked players to have (ficsit.app references and versions)
  mods?: Array<{ reference: string; version?: string; name?: string; side: string }>
}
export interface SatisfactorySettings { friends: FriendServer[] }

export function loadSettings(ctx: CoreContext): SatisfactorySettings {
  const raw = readJson<Partial<SatisfactorySettings>>(settingsFile(ctx)) || {}
  return { friends: Array.isArray(raw.friends) ? raw.friends.filter(f => f && typeof f.address === 'string').slice(0, 50) : [] }
}

export function saveSettings(ctx: CoreContext, patch: Partial<SatisfactorySettings>) {
  writeJsonAtomic(settingsFile(ctx), { ...loadSettings(ctx), ...patch })
}

// The mods asked for on a server (what the user picked; dependencies come with them)
export interface ModsFile { wanted: string[] }

export function loadModsFile(ctx: CoreContext, id: string): ModsFile {
  const raw = readJson<Partial<ModsFile>>(modsFile(ctx, id)) || {}
  return { wanted: Array.isArray(raw.wanted) ? [...new Set(raw.wanted.filter(w => typeof w === 'string' && /^[A-Za-z0-9_]{1,64}$/.test(w)))].slice(0, 500) : [] }
}

export function saveModsFile(ctx: CoreContext, id: string, m: ModsFile) {
  writeJsonAtomic(modsFile(ctx, id), m)
}
