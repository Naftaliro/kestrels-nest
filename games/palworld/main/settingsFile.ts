// The server's PalWorldSettings.ini as the app keeps it: made before the first start (from
// the server's own defaults when it's installed, else the defaults we ship), and before every
// start the values the app owns are put back: the admin password from the secret store, the
// admin API on and its port, and max players (the -players argument wins anyway; the file says
// the same so the Configs tab isn't confusing). Only changed keys are written; everything
// else stays byte for byte. The server must be stopped (it rewrites the file at shutdown).

import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'fs'
import { dirname } from 'path'
import type { CoreContext } from '../../../shared/games/types'
import { PALWORLD_SETTINGS_CODEC, initialSettingsText } from '../shared/configSchema'
import { serverPaths } from '../shared/paths'
import { adminKeyOf, type StoredServer } from '../shared/storedServer'

export const platformOf = (ctx: CoreContext): 'win32' | 'linux' => (ctx.os === 'win32' ? 'win32' : 'linux')

export function settingsPathOf(ctx: CoreContext, s: Pick<StoredServer, 'installDir'>): string {
  return serverPaths(platformOf(ctx), s.installDir).settings
}

export function adminPasswordOf(ctx: CoreContext, id: string): string {
  if (!ctx.secrets) throw new Error('The app can\'t keep passwords here.')
  return ctx.secrets.getOrCreate(adminKeyOf(id), 20)
}

function writeAtomic(path: string, text: string) {
  mkdirSync(dirname(path), { recursive: true })
  const tmp = `${path}.${process.pid}.tmp`
  writeFileSync(tmp, text, 'utf-8')
  renameSync(tmp, path)
}

export function readSettingsText(ctx: CoreContext, s: Pick<StoredServer, 'installDir'>): string | null {
  const p = settingsPathOf(ctx, s)
  try { return readFileSync(p, 'utf-8') } catch { return null }
}

/** Plain values of the ini (the codec's read), {} when there's no file yet. */
export function readSettingsValues(ctx: CoreContext, s: Pick<StoredServer, 'installDir'>): Record<string, string> {
  const t = readSettingsText(ctx, s)
  return t ? PALWORLD_SETTINGS_CODEC.read(t) : {}
}

/** What the app owns in the file, for this server. */
export function managedValues(ctx: CoreContext, s: StoredServer): Record<string, string> {
  return {
    AdminPassword: adminPasswordOf(ctx, s.id),
    RESTAPIEnabled: 'True',
    RESTAPIPort: String(s.restPort),
    ServerPlayerMaxNum: String(s.players),
  }
}

/**
 * Makes sure the file exists and holds the app's values. `initial` is written only when the
 * file is new (the name and join password from "New server"). Returns the keys it changed.
 */
export function ensureSettings(ctx: CoreContext, s: StoredServer, initial: Record<string, string> = {}): string[] {
  const path = settingsPathOf(ctx, s)
  let text = readSettingsText(ctx, s)
  const fresh = text === null || !/OptionSettings\s*=/.test(text)
  if (fresh) {
    const defaults = serverPaths(platformOf(ctx), s.installDir).defaultSettings
    const shipped = existsSync(defaults) ? readFileSync(defaults, 'utf-8') : undefined
    text = initialSettingsText(shipped, ctx.os === 'win32' ? '\r\n' : '\n')
  }
  const now = PALWORLD_SETTINGS_CODEC.read(text!)
  const want = { ...(fresh ? { ServerName: s.name, ...initial } : {}), ...managedValues(ctx, s) }
  const changes: Record<string, string> = {}
  for (const [k, v] of Object.entries(want)) {
    const have = now[k]
    const same = have !== undefined && (have === v || (/^(true|false)$/i.test(v) && have.toLowerCase() === v.toLowerCase()) || (Number.isFinite(Number(v)) && Number(have) === Number(v) && v.trim() !== ''))
    if (!same) changes[k] = v
  }
  if (!fresh && !Object.keys(changes).length) return []
  writeAtomic(path, PALWORLD_SETTINGS_CODEC.write(text!, changes))
  return Object.keys(changes)
}
