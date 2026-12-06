// Terraria's Configs: each server's serverconfig.txt in the core's form editor, and on a
// tModLoader server every mod's settings file (data/ModConfigs/<Mod>_<Config>.json, see
// shared/modConfigs.ts) with the form worked out from the file. The world, port and players
// are the Server tab's (the app passes them on the command line and keeps them out of the
// file). Changes count from the next start.

import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'fs'
import { join } from 'path'
import type { ConfigProvider, CoreContext } from '../../../shared/games/types'
import { layoutOf, type StoredServer } from '../shared/storedServer'
import { SERVERCONFIG_CODEC } from '../shared/configSchema'
import { jsonProblem, jsonTreeCodec } from '../../../shared/config/formats/jsonTree'
import { clientConfigOffers, describeModConfig, malformedReason, modConfigFileId, MOD_CONFIG_PREFIX, TML_JSON_OPTIONS, type ClientConfigOffer, type ModConfigEntry, type ModOnServer } from '../shared/modConfigs'
import { keepConfigVersion } from '../../../core/main/configs'
import { errorText } from '../../../shared/errorText'
import { getServer, listServers } from './store'
import { platformOf, prepare } from './server'
import { serverModState } from './mods'

export const SERVERCONFIG_FILE_ID = 'serverconfig'

const MAX_FILES = 300
const MAX_BYTES = 2 * 1024 * 1024
const TML_CODEC = jsonTreeCodec(TML_JSON_OPTIONS)

function serverOf(ctx: CoreContext, scopeId: string | null): StoredServer | null {
  if (!scopeId || ctx.os === 'darwin') return null
  try { return getServer(ctx, scopeId) } catch { return null }
}

// The mod settings files of a tModLoader server, sorted by name; none on a vanilla server
export function modConfigEntries(ctx: CoreContext, s: StoredServer): Array<ModConfigEntry & { path: string }> {
  if (s.variant !== 'tmodloader') return []
  return configEntriesIn(layoutOf(platformOf(ctx), s).modConfigsDir)
}

// Every mod settings file in a ModConfigs folder (a server's, or the player's own game's)
export function configEntriesIn(dir: string): Array<ModConfigEntry & { path: string }> {
  if (!existsSync(dir)) return []
  let names: string[]
  try { names = readdirSync(dir) } catch { return [] }
  const out: Array<ModConfigEntry & { path: string }> = []
  for (const fileName of names.sort((a, b) => a.localeCompare(b))) {
    const id = modConfigFileId(fileName)
    if (!id || out.length >= MAX_FILES) continue
    const path = join(dir, fileName)
    let text: string | null = null
    try {
      const st = statSync(path)
      if (!st.isFile()) continue
      if (st.size <= MAX_BYTES) text = readFileSync(path, 'utf-8')
    } catch { /* listed, can't be read */ }
    out.push({ id, fileName, text, path })
  }
  return out
}

function modsOn(ctx: CoreContext, s: StoredServer): ModOnServer[] {
  try {
    return serverModState(ctx, s).mods.filter(m => !m.name.startsWith('Workshop item ')).map(m => ({ name: m.name, enabled: m.enabled, ...(m.title ? { title: m.title } : {}) }))
  } catch { return [] }
}

export const terrariaConfigs: ConfigProvider = {
  resolve: async (fileId, scopeId, ctx) => {
    if (!scopeId || ctx.os === 'darwin') return null
    if (fileId === SERVERCONFIG_FILE_ID) {
      const s = getServer(ctx, scopeId)
      // the file is made with the server; an older server without one gets it now
      prepare(ctx, s)
      return layoutOf(platformOf(ctx), s).configFile
    }
    if (!fileId.startsWith(MOD_CONFIG_PREFIX)) return null
    return modConfigEntries(ctx, getServer(ctx, scopeId)).find(e => e.id === fileId)?.path || null
  },
  scopes: async (ctx) => listServers(ctx).map(s => ({ id: s.id, label: `${s.name} (${s.variant === 'tmodloader' ? 'modded' : 'vanilla'})` })),
  // one per mod settings file on a tModLoader server
  files: async (scopeId, ctx) => {
    const s = serverOf(ctx, scopeId)
    if (!s) return []
    const entries = modConfigEntries(ctx, s)
    if (!entries.length) return []
    const mods = modsOn(ctx, s)
    return entries.map(e => describeModConfig(e, mods))
  },
  codec: (fileId) => (fileId === SERVERCONFIG_FILE_ID ? SERVERCONFIG_CODEC : fileId.startsWith(MOD_CONFIG_PREFIX) ? TML_CODEC : null),
  // a mod settings file that doesn't parse is shown, never written
  locked: async (fileId, scopeId, ctx) => {
    if (!fileId.startsWith(MOD_CONFIG_PREFIX)) return null
    const s = serverOf(ctx, scopeId)
    const e = s ? modConfigEntries(ctx, s).find(x => x.id === fileId) : undefined
    if (!e) return null
    if (e.text === null) return "This file is too big or can't be read, so it isn't changed here."
    const problem = jsonProblem(e.text)
    return problem ? malformedReason(problem) : null
  },
  check: async (fileId, _scopeId, values) => {
    if (fileId !== SERVERCONFIG_FILE_ID) return {}
    const out: Record<string, string> = {}
    if (typeof values.password === 'string' && /[\r\n]/.test(values.password)) out.password = 'One line only.'
    if (typeof values.motd === 'string' && values.motd.length > 200) out.motd = 'Keep it under 200 characters.'
    return out
  },
}

// ── Copy from my game ────────────────────────────────────────────────────────

// What the player's own game (its tModLoader/ModConfigs folder) has for this server
export function clientOffers(ctx: CoreContext, s: StoredServer, clientDir: string): ClientConfigOffer[] {
  if (s.variant !== 'tmodloader') return []
  return clientConfigOffers(configEntriesIn(clientDir), modConfigEntries(ctx, s), modsOn(ctx, s))
}

// Copies the picked files into the server's ModConfigs. Only names the offer list has (so
// nothing from outside that folder, and only files that parse); one the server already has
// is kept in the config history first, so "Undo last save" puts it back
export function copyFromClient(ctx: CoreContext, s: StoredServer, clientDir: string, names: unknown): { copied: number; failed?: string[]; message?: string } {
  if (s.variant !== 'tmodloader') throw new Error('Mod settings are for modded (tModLoader) servers.')
  const wanted = new Set(Array.isArray(names) ? names.filter((n): n is string => typeof n === 'string') : [])
  const offers = clientOffers(ctx, s, clientDir).filter(o => wanted.has(o.fileName) && o.status !== 'same')
  const client = new Map(configEntriesIn(clientDir).map(e => [e.fileName, e]))
  const dir = layoutOf(platformOf(ctx), s).modConfigsDir
  mkdirSync(dir, { recursive: true })
  let copied = 0
  // one file that can't be written (in use, say) doesn't stop the others
  const failed: string[] = []
  let problem: unknown = null
  for (const o of offers) {
    const text = client.get(o.fileName)?.text
    if (text == null) continue
    const dest = join(dir, o.fileName)
    const tmp = `${dest}.${process.pid}.tmp`
    try {
      if (existsSync(dest)) {
        try { keepConfigVersion(ctx, o.id, s.id, readFileSync(dest, 'utf-8')) } catch { /* nothing to keep */ }
      }
      writeFileSync(tmp, text, 'utf-8')
      renameSync(tmp, dest)
      copied++
    } catch (e) {
      rmSync(tmp, { force: true })
      failed.push(o.fileName)
      problem ??= e
    }
  }
  // nothing could be copied: say why
  if (!copied && problem) throw problem
  return failed.length ? { copied, failed, message: errorText(problem) } : { copied }
}
