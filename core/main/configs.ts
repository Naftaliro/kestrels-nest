// The schema-driven config editor's main side, for every game. The window names a game, a
// config file id and a scope (a server profile); the game's ConfigProvider says which file
// that is. The window never sends a path. Reading gives the raw text and, for formats with a
// codec, every key's raw value. Saving checks the values against the schema, writes only the
// keys that changed (comments and unknown keys stay), and keeps the version before in the
// game's config history so a save can be undone.

import { existsSync, readFileSync, writeFileSync, mkdirSync, readdirSync, rmSync, renameSync } from 'fs'
import { dirname, join } from 'path'
import type { ConfigDocument, ConfigFileDescriptor, ConfigProvider, ConfigSaveResult, CoreContext, GameDescriptor, ServerState } from '../../shared/games/types'
import { changedValues, validateAll, type ConfigValues } from '../../shared/config/schema'
import { codecFor, type ConfigCodec } from '../../shared/config/formats'
import { insideRoots } from './security/allowedPaths'

export interface ConfigDeps {
  game: GameDescriptor
  provider: ConfigProvider
  ctx: CoreContext
  // folders the game allows config files in (its allowedFolders().config); empty = no check
  allowedFolders: () => string[]
  // the state of the server a scope belongs to (for writeWhen 'stopped' files)
  serverState?: (scopeId: string) => Promise<ServerState>
}

// Why a file can't be saved right now, in plain words (null: it can). A writeWhen 'stopped'
// file is rewritten by the game while its server runs, so an edit made now would be lost
export async function lockedReason(deps: ConfigDeps, file: ConfigFileDescriptor, scope: string | null): Promise<string | null> {
  if (file.writeWhen !== 'stopped' || !scope || !deps.serverState) return null
  const st = await deps.serverState(scope).catch(() => 'stopped' as ServerState)
  if (st === 'stopped' || st === 'crashed') return null
  return `${deps.game.name} rewrites these settings while the server runs, so a change made now would be lost. Stop the server, then save.`
}

const HISTORY_KEEP = 10
const MAX_CONFIG_BYTES = 4 * 1024 * 1024

// A fixed file from the descriptor, or one the game lists for this scope right now (one
// .cfg per installed mod)
async function fileOf(deps: ConfigDeps, fileId: unknown, scopeId: unknown): Promise<ConfigFileDescriptor> {
  const fixed = deps.game.configs?.files.find(x => x.id === fileId)
  if (fixed) return fixed
  if (typeof fileId === 'string' && deps.provider.files) {
    const scope = typeof scopeId === 'string' && /^[A-Za-z0-9_-]{1,64}$/.test(scopeId) ? scopeId : null
    const dynamic = (await deps.provider.files(scope, deps.ctx)).find(x => x.id === fileId)
    if (dynamic) return dynamic
  }
  throw new Error(`${deps.game.name} has no config file called ${String(fileId)}.`)
}

// the game's own reader/writer for this file, or the format's
function codecOf(deps: ConfigDeps, file: ConfigFileDescriptor, scope: string | null): ConfigCodec | null {
  return deps.provider.codec?.(file.id, scope) ?? codecFor(file.format)
}

// The config files there are for a scope: the descriptor's plus the game's dynamic ones
export async function listConfigFiles(deps: ConfigDeps, scopeId: unknown): Promise<ConfigFileDescriptor[]> {
  const scope = typeof scopeId === 'string' && /^[A-Za-z0-9_-]{1,64}$/.test(scopeId) ? scopeId : null
  const dynamic = deps.provider.files ? await deps.provider.files(scope, deps.ctx) : []
  return [...(deps.game.configs?.files || []), ...dynamic]
}

function scopeOf(file: ConfigFileDescriptor, scopeId: unknown): string | null {
  if (file.scope === 'client') return null
  if (typeof scopeId !== 'string' || !/^[A-Za-z0-9_-]{1,64}$/.test(scopeId)) throw new Error('Pick a server first.')
  return scopeId
}

async function resolvePath(deps: ConfigDeps, file: ConfigFileDescriptor, scope: string | null): Promise<string | null> {
  const path = await deps.provider.resolve(file.id, scope, deps.ctx)
  if (!path) return null
  const allowed = deps.allowedFolders()
  // as written and after links: a junction in the folder pointing elsewhere doesn't count
  if (allowed.length && !insideRoots(path, allowed)) throw new Error("That config file isn't in one of the game's folders.")
  return path
}

export async function readConfig(deps: ConfigDeps, fileId: unknown, scopeId: unknown): Promise<ConfigDocument> {
  const file = await fileOf(deps, fileId, scopeId)
  const scope = scopeOf(file, scopeId)
  const path = await resolvePath(deps, file, scope)
  const exists = !!path && existsSync(path)
  const text = exists ? readFileSync(path!, 'utf-8') : ''
  if (text.length > MAX_CONFIG_BYTES) throw new Error('That file is too big to edit here.')
  const codec = codecOf(deps, file, scope)
  const locked = await lockedReason(deps, file, scope)
  // a writeWhen 'stopped' lock goes away when the server stops, which the window can ask for
  const action = locked && scope ? { lockedAction: { kind: 'stop-server' as const, label: 'Stop the server' } } : {}
  return { fileId: file.id, scopeId: scope, path, exists, text, values: codec ? codec.read(text) : null, ...(locked ? { lockedReason: locked, ...action } : {}) }
}

// <game data>/config-history/<file id>/<scope>/<stamp>.txt, newest HISTORY_KEEP kept
function keepHistory(deps: ConfigDeps, file: ConfigFileDescriptor, scope: string | null, text: string) {
  const dir = join(deps.ctx.dataDir, 'config-history', file.id, scope || 'client')
  mkdirSync(dir, { recursive: true })
  const stamp = new Date().toISOString().replace(/[:.]/g, '-')
  writeFileSync(join(dir, `${stamp}.txt`), text, 'utf-8')
  const all = readdirSync(dir).filter(n => n.endsWith('.txt')).sort()
  for (const old of all.slice(0, Math.max(0, all.length - HISTORY_KEEP))) rmSync(join(dir, old), { force: true })
}

// write next to it, then swap in: a crash mid-write never leaves half a config file
function writeAtomic(path: string, text: string) {
  mkdirSync(dirname(path), { recursive: true })
  const tmp = `${path}.${process.pid}.tmp`
  writeFileSync(tmp, text, 'utf-8')
  renameSync(tmp, path)
}

export async function writeConfigValues(deps: ConfigDeps, fileId: unknown, scopeId: unknown, edited: unknown): Promise<ConfigSaveResult> {
  const file = await fileOf(deps, fileId, scopeId)
  if (!file.schema) return { success: false, message: 'This file only opens in the raw editor.' }
  const codec = codecOf(deps, file, file.scope === 'client' ? null : typeof scopeId === 'string' ? scopeId : null)
  if (!codec) return { success: false, message: 'This file only opens in the raw editor.' }
  if (!edited || typeof edited !== 'object' || Array.isArray(edited)) return { success: false, message: 'Nothing to save.' }
  // only keys the schema knows
  const known = new Set(file.schema.fields.map(f => f.key))
  const values = Object.fromEntries(Object.entries(edited as Record<string, unknown>).filter(([k]) => known.has(k))) as ConfigValues
  const problems = validateAll(file.schema, values)
  if (!Object.keys(problems).length && deps.provider.check) {
    Object.assign(problems, await deps.provider.check(file.id, file.scope === 'client' ? null : String(scopeId), values, deps.ctx))
  }
  if (Object.keys(problems).length) return { success: false, message: 'Some settings need fixing first.', problems }

  const doc = await readConfig(deps, file.id, scopeId)
  if (doc.lockedReason) return { success: false, message: doc.lockedReason }
  if (!doc.path) return { success: false, message: "There's no file for that yet. Start the server once so the game makes it." }
  const changes = changedValues(file.schema, doc.values || {}, values)
  if (!Object.keys(changes).length) return { success: true, written: [] }
  const next = codec.write(doc.text, changes)
  if (doc.exists) keepHistory(deps, file, doc.scopeId, doc.text)
  writeAtomic(doc.path, next)
  await deps.provider.afterWrite?.(file.id, doc.scopeId, changes, deps.ctx)
  return { success: true, written: Object.keys(changes) }
}

export async function writeConfigRaw(deps: ConfigDeps, fileId: unknown, scopeId: unknown, text: unknown): Promise<ConfigSaveResult> {
  if (typeof text !== 'string' || text.length > MAX_CONFIG_BYTES) return { success: false, message: 'Nothing to save.' }
  const file = await fileOf(deps, fileId, scopeId)
  const doc = await readConfig(deps, file.id, scopeId)
  if (doc.lockedReason) return { success: false, message: doc.lockedReason }
  if (!doc.path) return { success: false, message: "There's no file for that yet." }
  if (doc.text === text) return { success: true, written: [] }
  if (doc.exists) keepHistory(deps, file, doc.scopeId, doc.text)
  writeAtomic(doc.path, text)
  const codec = codecOf(deps, file, doc.scopeId)
  await deps.provider.afterWrite?.(file.id, doc.scopeId, codec ? codec.read(text) : {}, deps.ctx)
  return { success: true, written: ['(raw)'] }
}

// The saved versions before, newest first, for "Undo last save"
export async function configHistory(deps: ConfigDeps, fileId: unknown, scopeId: unknown): Promise<string[]> {
  const file = await fileOf(deps, fileId, scopeId)
  const scope = scopeOf(file, scopeId)
  const dir = join(deps.ctx.dataDir, 'config-history', file.id, scope || 'client')
  if (!existsSync(dir)) return []
  return readdirSync(dir).filter(n => n.endsWith('.txt')).sort().reverse()
}

export async function undoLastConfigSave(deps: ConfigDeps, fileId: unknown, scopeId: unknown): Promise<ConfigSaveResult> {
  const file = await fileOf(deps, fileId, scopeId)
  const scope = scopeOf(file, scopeId)
  const [last] = await configHistory(deps, file.id, scope)
  if (!last) return { success: false, message: 'Nothing to undo.' }
  const locked = await lockedReason(deps, file, scope)
  if (locked) return { success: false, message: locked }
  const dir = join(deps.ctx.dataDir, 'config-history', file.id, scope || 'client')
  const text = readFileSync(join(dir, last), 'utf-8')
  const path = await resolvePath(deps, file, scope)
  if (!path) return { success: false, message: "There's no file for that." }
  writeAtomic(path, text)
  rmSync(join(dir, last), { force: true })
  const codec = codecOf(deps, file, scope)
  await deps.provider.afterWrite?.(file.id, scope, codec ? codec.read(text) : {}, deps.ctx)
  return { success: true, written: ['(undo)'] }
}
