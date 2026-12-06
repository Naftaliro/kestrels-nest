// The schema-driven config editor's main side, for every game. The window names a game, a
// config file id and a scope (a server profile); the game's ConfigProvider says which file
// that is. The window never sends a path. Reading gives the raw text and, for formats with a
// codec, every key's raw value. Saving checks the values against the schema, writes only the
// keys that changed (comments and unknown keys stay), and keeps the version before in the
// game's config history so a save can be undone.
//
// Secrets the app manages (schema fields marked secret and readOnly: Palworld's admin
// password, PZ's RCON password) never leave the main side: the window gets SECRET_MASK in
// their place, in the values and in the raw text, a raw save puts the real value back, and
// config history only ever holds the mask (undo puts the current value back).

import { existsSync, readFileSync, writeFileSync, mkdirSync, readdirSync, rmSync } from 'fs'
import { join } from 'path'
import type { ConfigDocument, ConfigFileDescriptor, ConfigProvider, ConfigSaveResult, CoreContext, GameDescriptor, ServerState } from '../../shared/games/types'
import { changedValues, validateAll, type ConfigValues } from '../../shared/config/schema'
import { codecFor, type ConfigCodec } from '../../shared/config/formats'
import { insideRoots } from './security/allowedPaths'
import { writeFileAtomic } from './fsAtomic'
import { nextStampMs, stampText } from './clockStamp'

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
  return (await lockOf(deps, file, scope))?.reason ?? null
}

// the lock and where it comes from: only the running server's lock goes away by stopping it
async function lockOf(deps: ConfigDeps, file: ConfigFileDescriptor, scope: string | null): Promise<{ reason: string; byServer: boolean } | null> {
  // the game's own lock (GameMain.configs.locked), if it has one
  const own = deps.provider.locked ? await deps.provider.locked(file.id, scope, deps.ctx).catch(() => null) : null
  if (own) return { reason: own, byServer: false }
  if (file.writeWhen !== 'stopped' || !scope || !deps.serverState) return null
  const st = await deps.serverState(scope).catch(() => 'stopped' as ServerState)
  if (st === 'stopped' || st === 'crashed') return null
  return { reason: `${deps.game.name} rewrites these settings while the server runs, so a change made now would be lost. Stop the server, then save.`, byServer: true }
}

// what the window sees instead of an app-managed secret
export const SECRET_MASK = '••••••••'

// the keys of app-managed secrets in a file (secret + readOnly in the schema)
function hiddenKeys(file: ConfigFileDescriptor): string[] {
  return (file.schema?.fields || []).filter(f => f.secret && f.readOnly).map(f => f.key)
}

// the non-empty values of those keys in this text
function hiddenValues(file: ConfigFileDescriptor, codec: ConfigCodec | null, text: string): Record<string, string> {
  const keys = hiddenKeys(file)
  if (!codec || !keys.length || !text) return {}
  const all = codec.read(text)
  return Object.fromEntries(keys.filter(k => typeof all[k] === 'string' && all[k] !== '' && all[k] !== SECRET_MASK).map(k => [k, all[k]]))
}

// the text with every app-managed secret replaced by the mask (anywhere it shows up)
export function maskSecrets(text: string, codec: ConfigCodec | null, secrets: Record<string, string>): string {
  const keys = Object.keys(secrets)
  if (!keys.length || !codec) return text
  let out = codec.write(text, Object.fromEntries(keys.map(k => [k, SECRET_MASK])))
  for (const v of Object.values(secrets).sort((a, b) => b.length - a.length)) if (v.length >= 4) out = out.split(v).join(SECRET_MASK)
  return out
}

// a text from the window (or from history) with the masks put back to the real values
export function unmaskSecrets(text: string, codec: ConfigCodec | null, secrets: Record<string, string>): string {
  if (!codec || !Object.keys(secrets).length || !text.includes(SECRET_MASK)) return text
  const now = codec.read(text)
  const back = Object.fromEntries(Object.entries(secrets).filter(([k]) => now[k] === SECRET_MASK))
  return Object.keys(back).length ? codec.write(text, back) : text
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

// What the window gets: the file with app-managed secrets masked
export async function readConfig(deps: ConfigDeps, fileId: unknown, scopeId: unknown): Promise<ConfigDocument> {
  const { doc, file, codec } = await loadConfig(deps, fileId, scopeId)
  const secrets = hiddenValues(file, codec, doc.text)
  if (!Object.keys(secrets).length) return doc
  const text = maskSecrets(doc.text, codec, secrets)
  return { ...doc, text, values: doc.values ? { ...doc.values, ...Object.fromEntries(Object.keys(secrets).map(k => [k, SECRET_MASK])) } : null }
}

// the real file (main side only)
async function loadConfig(deps: ConfigDeps, fileId: unknown, scopeId: unknown): Promise<{ doc: ConfigDocument; file: ConfigFileDescriptor; codec: ConfigCodec | null }> {
  const file = await fileOf(deps, fileId, scopeId)
  const scope = scopeOf(file, scopeId)
  const path = await resolvePath(deps, file, scope)
  const exists = !!path && existsSync(path)
  const text = exists ? readFileSync(path!, 'utf-8') : ''
  if (text.length > MAX_CONFIG_BYTES) throw new Error('That file is too big to edit here.')
  const codec = codecOf(deps, file, scope)
  // a file its codec can't read is shown, never written (the game's own words first, if any)
  const unreadable = exists && codec?.check ? codec.check(text) : null
  const lock = (await lockOf(deps, file, scope)) || (unreadable ? { reason: unreadable, byServer: false } : null)
  // a writeWhen 'stopped' lock goes away when the server stops, which the window can ask for
  // (a game's own lock, like a file that doesn't parse, doesn't)
  const action = lock?.byServer && scope ? { lockedAction: { kind: 'stop-server' as const, label: 'Stop the server' } } : {}
  return { file, codec, doc: { fileId: file.id, scopeId: scope, path, exists, text, values: codec ? codec.read(text) : null, ...(lock ? { lockedReason: lock.reason, ...action } : {}), ...(unreadable ? { readOnly: true } : {}) } }
}

// <game data>/config-history/<file id>/<scope>/<stamp>.txt, newest HISTORY_KEEP kept.
// App-managed secrets are masked (also in copies an older version kept)
function keepHistory(deps: ConfigDeps, file: ConfigFileDescriptor, scope: string | null, text: string, codec: ConfigCodec | null, suffix = '') {
  const dir = join(deps.ctx.dataDir, 'config-history', file.id, scope || 'client')
  mkdirSync(dir, { recursive: true })
  const secrets = hiddenValues(file, codec, text)
  // newest last when sorted: a later stamp each time (nextStampMs), never a "-2" (which sorts
  // before ".txt"); the counter is only for a clock that went back
  const stamp = stampText(nextStampMs())
  let name = `${stamp}${suffix}.txt`
  for (let i = 2; existsSync(join(dir, name)); i++) name = `${stamp}${suffix}-${i}.txt`
  writeFileSync(join(dir, name), maskSecrets(text, codec, secrets), 'utf-8')
  const all = readdirSync(dir).filter(n => n.endsWith('.txt')).sort()
  for (const old of all.slice(0, Math.max(0, all.length - HISTORY_KEEP))) rmSync(join(dir, old), { force: true })
  if (!Object.keys(secrets).length) return
  for (const n of readdirSync(dir).filter(x => x.endsWith('.txt'))) {
    try {
      const was = readFileSync(join(dir, n), 'utf-8')
      const now = maskSecrets(was, codec, { ...hiddenValues(file, codec, was), ...secrets })
      if (now !== was) writeFileSync(join(dir, n), now, 'utf-8')
    } catch { /* left as it is */ }
  }
}

// A game that replaces a config file itself (not through the form, like copying a mod's settings
// from the player's own game) keeps the old text the same way, so "Undo last save" puts it back.
// For files without app-managed secrets
export function keepConfigVersion(ctx: CoreContext, fileId: string, scope: string | null, text: string) {
  keepHistory({ ctx } as ConfigDeps, { id: fileId } as ConfigFileDescriptor, scope, text, null)
}

// write next to it, then swap in: a crash mid-write never leaves half a config file
function writeAtomic(path: string, text: string) {
  writeFileAtomic(path, text)
}

export async function writeConfigValues(deps: ConfigDeps, fileId: unknown, scopeId: unknown, edited: unknown): Promise<ConfigSaveResult> {
  const file = await fileOf(deps, fileId, scopeId)
  if (!file.schema) return { success: false, message: 'This file only opens in the raw editor.' }
  const codec = codecOf(deps, file, file.scope === 'client' ? null : typeof scopeId === 'string' ? scopeId : null)
  if (!codec) return { success: false, message: 'This file only opens in the raw editor.' }
  if (!edited || typeof edited !== 'object' || Array.isArray(edited)) return { success: false, message: 'Nothing to save.' }
  // only keys the schema knows
  const known = new Set(file.schema.fields.map(f => f.key))
  // app-managed secrets aren't edited here (the window only has the mask)
  const hidden = new Set(hiddenKeys(file))
  const values = Object.fromEntries(Object.entries(edited as Record<string, unknown>).filter(([k]) => known.has(k) && !hidden.has(k))) as ConfigValues
  const problems = validateAll(file.schema, values)
  if (!Object.keys(problems).length && deps.provider.check) {
    Object.assign(problems, await deps.provider.check(file.id, file.scope === 'client' ? null : String(scopeId), values, deps.ctx))
  }
  if (Object.keys(problems).length) return { success: false, message: 'Some settings need fixing first.', problems }

  const { doc } = await loadConfig(deps, file.id, scopeId)
  if (doc.lockedReason) return { success: false, message: doc.lockedReason }
  if (!doc.path) return { success: false, message: "There's no file for that yet. Start the server once so the game makes it." }
  const changes = changedValues(file.schema, doc.values || {}, values)
  if (!Object.keys(changes).length) return { success: true, written: [] }
  const next = codec.write(doc.text, changes)
  if (doc.exists) keepHistory(deps, file, doc.scopeId, doc.text, codec)
  writeAtomic(doc.path, next)
  await deps.provider.afterWrite?.(file.id, doc.scopeId, changes, deps.ctx)
  return { success: true, written: Object.keys(changes) }
}

export async function writeConfigRaw(deps: ConfigDeps, fileId: unknown, scopeId: unknown, text: unknown): Promise<ConfigSaveResult> {
  if (typeof text !== 'string' || text.length > MAX_CONFIG_BYTES) return { success: false, message: 'Nothing to save.' }
  const { doc, file, codec } = await loadConfig(deps, fileId, scopeId)
  if (doc.lockedReason) return { success: false, message: doc.lockedReason }
  if (!doc.path) return { success: false, message: "There's no file for that yet." }
  // the window's text has masks where the app's secrets are: the real values go back in
  const real = unmaskSecrets(text, codec, hiddenValues(file, codec, doc.text))
  if (doc.text === real) return { success: true, written: [] }
  // a text the game couldn't read (JSON that doesn't parse) is never written
  const bad = codec?.check?.(real)
  if (bad) return { success: false, message: `${bad} It wasn't saved.` }
  if (doc.exists) keepHistory(deps, file, doc.scopeId, doc.text, codec)
  writeAtomic(doc.path, real)
  await deps.provider.afterWrite?.(file.id, doc.scopeId, codec ? codec.read(real) : {}, deps.ctx)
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
  const saved = readFileSync(join(dir, last), 'utf-8')
  const path = await resolvePath(deps, file, scope)
  if (!path) return { success: false, message: "There's no file for that." }
  const codec = codecOf(deps, file, scope)
  const current = existsSync(path) ? readFileSync(path, 'utf-8') : null
  // history holds masks where the app's secrets are: the current values go back in
  const text = unmaskSecrets(saved, codec, current === null ? {} : hiddenValues(file, codec, current))
  // what's there now is kept first, so an undo can itself be undone
  if (current !== null && current !== text) keepHistory(deps, file, scope, current, codec, '-before-undo')
  writeAtomic(path, text)
  rmSync(join(dir, last), { force: true })
  await deps.provider.afterWrite?.(file.id, scope, codec ? codec.read(text) : {}, deps.ctx)
  return { success: true, written: ['(undo)'] }
}
