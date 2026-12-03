// Palworld's Configs: the server's PalWorldSettings.ini in the core's form editor (six groups,
// the Unreal struct line read and written by Palworld's own codec). The core refuses to save
// it while the server runs (the descriptor marks it writeWhen 'stopped': the server writes it
// back when it shuts down). Name and max players are kept in step with the app's own copy.

import type { ConfigProvider, CoreContext } from '../../../shared/games/types'
import { parseValue, type ConfigValues } from '../../../shared/config/schema'
import { PALWORLD_SETTINGS_CODEC, SETTINGS_SCHEMA, settingsIssues } from '../shared/configSchema'
import { getServer, listServers, updateServer } from './store'
import { readSettingsValues, settingsPathOf } from './settingsFile'

export const SETTINGS_FILE_ID = 'settings'

// what's in the file now, typed like the form's values
function currentTyped(ctx: CoreContext, scopeId: string): ConfigValues {
  const plain = readSettingsValues(ctx, getServer(ctx, scopeId))
  const out: ConfigValues = {}
  for (const f of SETTINGS_SCHEMA.fields) {
    if (!(f.key in plain)) continue
    const v = parseValue(f, plain[f.key])
    if (v !== undefined) out[f.key] = v
  }
  return out
}

export const palworldConfigs: ConfigProvider = {
  resolve: async (fileId, scopeId, ctx) => {
    if (fileId !== SETTINGS_FILE_ID || !scopeId) return null
    return settingsPathOf(ctx, getServer(ctx, scopeId))
  },
  scopes: async (ctx) => listServers(ctx).map(s => ({ id: s.id, label: s.name })),
  codec: (fileId) => (fileId === SETTINGS_FILE_ID ? PALWORLD_SETTINGS_CODEC : null),
  check: async (fileId, scopeId, values, ctx) => {
    if (fileId !== SETTINGS_FILE_ID || !scopeId) return {}
    const s = getServer(ctx, scopeId)
    const merged = { ...currentTyped(ctx, scopeId), ...values }
    const out: Record<string, string> = {}
    for (const i of settingsIssues(merged, { gamePort: s.port })) {
      // the app puts these back before every start: no need to stop the user over them
      if (i.level !== 'error' || i.key === 'AdminPassword' && !String(merged.AdminPassword ?? '') || i.key === 'RESTAPIEnabled') continue
      if (i.key in values || !(i.key in out)) out[i.key] = i.message
    }
    // only problems with what was changed stop the save (an old problem in the file doesn't)
    return Object.fromEntries(Object.entries(out).filter(([k]) => k in values))
  },
  afterWrite: async (fileId, scopeId, values, ctx) => {
    if (fileId !== SETTINGS_FILE_ID || !scopeId) return
    const patch: Record<string, unknown> = {}
    if (typeof values.ServerName === 'string' && values.ServerName.trim()) patch.name = values.ServerName.trim()
    const n = Number(values.ServerPlayerMaxNum)
    if (values.ServerPlayerMaxNum !== undefined && Number.isInteger(n) && n >= 1 && n <= 32) patch.players = n
    if (Object.keys(patch).length) updateServer(ctx, scopeId, patch)
  },
}
