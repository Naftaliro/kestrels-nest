// The Valheim servers and the module's own settings, as files in the app's data folder.

import { existsSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, writeFileSync } from 'fs'
import { dirname } from 'path'
import { randomBytes } from 'crypto'
import type { CoreContext } from '../../../shared/games/types'
import { applyEdit, isServerId, newServer, normalizeServer, type StoredServer } from '../shared/storedServer'
import { serverDir, serverFile, serversDir, settingsFile, defaultInstallDir } from './paths'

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
    const raw = readJson<unknown>(serverFile(ctx, id))
    if (raw) out.push(normalizeServer({ ...(raw as object), id }))
  }
  return out.sort((a, b) => a.createdAt.localeCompare(b.createdAt))
}

export function getServer(ctx: CoreContext, id: unknown): StoredServer {
  if (!isServerId(id)) throw new Error('Pick a server first.')
  const raw = readJson<unknown>(serverFile(ctx, id))
  if (!raw) throw new Error('That server is no longer in your list.')
  return normalizeServer({ ...(raw as object), id })
}

export function saveServer(ctx: CoreContext, s: StoredServer) {
  writeJsonAtomic(serverFile(ctx, s.id), s)
}

// servers are listed oldest first; two made within the same millisecond (a fast disk) would
// tie and come back in the folder's own order (by name on Windows, by hash on ext4), so each
// new one is at least a millisecond after the newest
function createdAfter(others: StoredServer[]): Date {
  const newest = Math.max(0, ...others.map(o => Date.parse(o.createdAt) || 0))
  return new Date(Math.max(Date.now(), newest + 1))
}

export function createServer(ctx: CoreContext, input: Partial<StoredServer> & { installDir?: string }): StoredServer {
  const id = `s-${randomBytes(5).toString('hex')}`
  const others = listServers(ctx)
  const taken = new Set(others.map(s => s.port))
  let port = typeof input.port === 'number' ? input.port : 2456
  // two servers can't share ports (each uses port and port+1)
  if (input.port === undefined) while (taken.has(port) || taken.has(port - 1) || taken.has(port + 1)) port += 10
  const s = newServer(id, input.installDir || defaultInstallDir(ctx), { ...input, port }, createdAfter(others))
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

// The module's own settings
export interface ValheimSettings {
  // the client profile Play uses; null = vanilla
  activeProfile: string | null
  // the game folder, when the user picked one (otherwise found through Steam)
  clientDir?: string
}

export function loadSettings(ctx: CoreContext): ValheimSettings {
  const raw = readJson<Partial<ValheimSettings>>(settingsFile(ctx)) || {}
  return { activeProfile: typeof raw.activeProfile === 'string' ? raw.activeProfile : null, ...(typeof raw.clientDir === 'string' ? { clientDir: raw.clientDir } : {}) }
}

export function saveSettings(ctx: CoreContext, patch: Partial<ValheimSettings>) {
  writeJsonAtomic(settingsFile(ctx), { ...loadSettings(ctx), ...patch })
}
