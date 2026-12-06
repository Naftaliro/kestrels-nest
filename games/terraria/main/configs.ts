// Terraria's Configs: each server's serverconfig.txt in the core's form editor, and on a
// tModLoader server every mod's settings file (data/ModConfigs/<Mod>_<Config>.json, see
// shared/modConfigs.ts) with the form worked out from the file. The world, port and players
// are the Server tab's (the app passes them on the command line and keeps them out of the
// file). Changes count from the next start.

import { existsSync, readdirSync, readFileSync, statSync } from 'fs'
import { join } from 'path'
import type { ConfigProvider, CoreContext } from '../../../shared/games/types'
import { layoutOf, type StoredServer } from '../shared/storedServer'
import { SERVERCONFIG_CODEC } from '../shared/configSchema'
import { jsonProblem, jsonTreeCodec } from '../../../shared/config/formats/jsonTree'
import { describeModConfig, malformedReason, modConfigFileId, MOD_CONFIG_PREFIX, TML_JSON_OPTIONS, type ModConfigEntry, type ModOnServer } from '../shared/modConfigs'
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
  const dir = layoutOf(platformOf(ctx), s).modConfigsDir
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
