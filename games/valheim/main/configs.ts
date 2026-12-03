// Valheim's settings for the core's editor: each server's server.json (the server's
// settings: Valheim has no config file, everything goes on the command line), and every
// mod's BepInEx .cfg in a server's or a client profile's mod set.

import { existsSync, readdirSync, readFileSync } from 'fs'
import { join } from 'path'
import type { ConfigFileDescriptor, ConfigProvider, CoreContext } from '../../../shared/games/types'
import { SERVER_FORM, CFG_CODEC, cfgSchema, cfgFileId } from '../shared/coreSchemas'
import { normalizeServer, isServerId, toValheimProfile } from '../shared/storedServer'
import { validateServerProfile } from '../shared/serverArgs'
import { getServer, listServers, saveServer, readJson } from './store'
import { serverFile, serverModsDir, profileDir, saveDirOf, logFileOf } from './paths'
import { isProfileId, readSet } from './mods'

export const SERVER_FILE: ConfigFileDescriptor = {
  id: 'server', label: 'Server settings', format: 'json', scope: 'server', schema: SERVER_FORM,
  help: "Valheim has no settings file: these are what the app starts the server with.",
}

// a scope is a server (s-...) or a client profile (p-...)
export function setDirOfScope(ctx: CoreContext, scope: string | null): string | null {
  if (isServerId(scope)) return serverModsDir(ctx, scope)
  if (isProfileId(scope)) return profileDir(ctx, scope)
  return null
}

export function cfgFiles(ctx: CoreContext, scope: string | null): Array<{ id: string; name: string; path: string }> {
  const dir = setDirOfScope(ctx, scope)
  if (!dir) return []
  const cfg = join(dir, 'BepInEx', 'config')
  if (!existsSync(cfg)) return []
  return readdirSync(cfg).filter(n => n.toLowerCase().endsWith('.cfg')).sort((a, b) => a.localeCompare(b)).flatMap(name => {
    const id = cfgFileId(name)
    return id ? [{ id, name, path: join(cfg, name) }] : []
  })
}

export const valheimConfigs: ConfigProvider = {
  scopes: async (ctx) => [
    ...listServers(ctx).map(s => ({ id: s.id, label: `Server: ${s.name}` })),
    ...(existsSync(join(ctx.dataDir, 'profiles')) ? readdirSync(join(ctx.dataDir, 'profiles')).filter(isProfileId).map(id => ({ id, label: `Profile: ${readSet(profileDir(ctx, id)).name}` })) : []),
  ],
  resolve: async (fileId, scope, ctx) => {
    if (fileId === 'server') return isServerId(scope) ? serverFile(ctx, scope) : null
    return cfgFiles(ctx, scope).find(f => f.id === fileId)?.path || null
  },
  files: async (scope, ctx) => cfgFiles(ctx, scope).map(f => {
    let schema
    try { schema = cfgSchema(readFileSync(f.path, 'utf-8')) } catch { schema = undefined }
    return { id: f.id, label: f.name, format: 'ini' as const, scope: 'server' as const, ...(schema ? { schema } : {}) }
  }),
  codec: (fileId) => (fileId.startsWith('cfg-') ? CFG_CODEC : null),
  // Valheim's own rules (a password inside the server name is refused by the game)
  check: async (fileId, scope, values, ctx) => (fileId === 'server' && isServerId(scope) ? serverProblems(ctx, scope, values) : {}),
  // the file is written key by key: tidy it back into a full, valid server
  afterWrite: async (fileId, scope, _values, ctx) => {
    if (fileId !== 'server' || !isServerId(scope)) return
    const raw = readJson<object>(serverFile(ctx, scope))
    if (raw) saveServer(ctx, normalizeServer({ ...raw, id: scope }))
  },
}

// "modifiers.combat" -> { modifiers: { combat } }
export function unflatten(values: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {}
  for (const [k, v] of Object.entries(values)) {
    const dot = k.indexOf('.')
    if (dot > 0) {
      const top = k.slice(0, dot)
      out[top] = { ...((out[top] as object) || {}), [k.slice(dot + 1)]: v }
    } else out[k] = v
  }
  return out
}

// what the check needs from a stored server: the rules don't depend on paths
export function serverProblems(ctx: CoreContext, id: string, values: Record<string, unknown>): Record<string, string> {
  const s = getServer(ctx, id)
  const merged = normalizeServer({ ...s, ...unflatten(values), modifiers: { ...s.modifiers, ...((unflatten(values).modifiers as object) || {}) }, snapshots: { ...s.snapshots, ...((unflatten(values).snapshots as object) || {}) } })
  const out: Record<string, string> = {}
  for (const i of validateServerProfile(toValheimProfile(merged, { saveDir: saveDirOf(ctx, s), logFile: logFileOf(ctx, s.id) }))) {
    if (i.level === 'error' && !out[i.field]) out[i.field] = i.message
  }
  return out
}
