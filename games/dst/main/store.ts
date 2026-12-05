// The Don't Starve Together servers and the module's own settings, as files in the app's
// data folder.

import { existsSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, writeFileSync } from 'fs'
import { dirname } from 'path'
import { randomBytes } from 'crypto'
import type { CoreContext } from '../../../shared/games/types'
import { applyEdit, isServerId, newServer, normalizeServer, type StoredServer } from '../shared/storedServer'
import { nextPorts, type Access } from '../shared/cluster'
import type { WorldChoice } from '../shared/worldgen'
import { dataRootOf, defaultInstallDir, serverDir, serverFile, serversDir, settingsFile } from './paths'

// mode: the file's permissions from the moment it exists (Linux; the token file is 0600, so it is
// never readable by others, not even for the moment before a chmod)
export function writeFileAtomic(path: string, text: string, mode?: number) {
  mkdirSync(dirname(path), { recursive: true })
  const tmp = `${path}.${process.pid}.tmp`
  rmSync(tmp, { force: true })
  writeFileSync(tmp, text, mode === undefined ? undefined : { mode })
  renameSync(tmp, path)
}

export const writeJsonAtomic = (path: string, value: unknown) => writeFileAtomic(path, JSON.stringify(value, null, 2))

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

export const newServerId = () => `s-${randomBytes(5).toString('hex')}`

export function createServer(ctx: CoreContext, o: { name: string; caves: boolean; access: Access; world?: WorldChoice; localOnly?: boolean; installDir?: string }, id = newServerId()): StoredServer {
  const others = listServers(ctx)
  const newest = Math.max(0, ...others.map(x => Date.parse(x.createdAt) || 0))
  const s = newServer(id, {
    name: o.name, caves: o.caves, access: o.access, ...(o.world ? { world: o.world } : {}), ...(o.localOnly ? { localOnly: true } : {}),
    installDir: o.installDir || defaultInstallDir(ctx), dataRoot: dataRootOf(ctx, id), ports: nextPorts(others.map(x => x.ports)),
  }, new Date(Math.max(Date.now(), newest + 1)))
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

export interface FriendServer { title: string; address?: string; port?: number; hasPassword: boolean; home: boolean; toGet: Array<{ id: string; name: string }>; addedAt: string }
export interface DstSettings { friends: FriendServer[] }

export function loadSettings(ctx: CoreContext): DstSettings {
  const raw = readJson<Partial<DstSettings>>(settingsFile(ctx)) || {}
  return { friends: Array.isArray(raw.friends) ? raw.friends.filter(f => f && typeof f.title === 'string').slice(0, 30) : [] }
}

export function saveSettings(ctx: CoreContext, patch: Partial<DstSettings>) {
  writeJsonAtomic(settingsFile(ctx), { ...loadSettings(ctx), ...patch })
}
