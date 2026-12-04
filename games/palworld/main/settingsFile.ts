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
import { isSecretUnreadable } from '../../../core/main/security/secrets'

export const platformOf = (ctx: CoreContext): 'win32' | 'linux' => (ctx.os === 'win32' ? 'win32' : 'linux')

export function settingsPathOf(ctx: CoreContext, s: Pick<StoredServer, 'installDir'>): string {
  return serverPaths(platformOf(ctx), s.installDir).settings
}

export const ADMIN_PASSWORD_LOCKED = 'The server\'s admin password is saved, but it can\'t be unlocked right now. If you use Linux, unlock your keyring (log in to the desktop, or open your password manager) and try again. Or press "Fix the admin password" on the Server tab.'

// The app's admin password for the server: made the first time, never replaced when the
// stored one can't be decrypted (that throws ADMIN_PASSWORD_LOCKED instead)
export function adminPasswordOf(ctx: CoreContext, id: string): string {
  if (!ctx.secrets) throw new Error('The app can\'t keep passwords here.')
  try {
    return ctx.secrets.getOrCreate(adminKeyOf(id), 20)
  } catch (e) {
    if (isSecretUnreadable(e)) throw new Error(ADMIN_PASSWORD_LOCKED)
    throw e
  }
}

export function adminPasswordLocked(ctx: CoreContext, id: string): boolean {
  try { return ctx.secrets?.status?.(adminKeyOf(id)) === 'unreadable' } catch { return false }
}

// The password to talk to a server with: the stored one, or, when that can't be unlocked, the
// one in its settings file (what the running server was started with), so Stop can still
// save and stop it
export function apiPasswordOf(ctx: CoreContext, s: Pick<StoredServer, 'id' | 'installDir'>): string {
  try {
    return adminPasswordOf(ctx, s.id)
  } catch (e) {
    if (!adminPasswordLocked(ctx, s.id)) throw e
    const fromFile = readSettingsValues(ctx, s).AdminPassword?.trim()
    if (fromFile) return fromFile
    throw e
  }
}

// "Fix the admin password" (the stored one can't be unlocked), only when the user asks: keeps
// the one in the server's settings file (the server keeps working as it is), or makes a new
// one when the file has none (server stopped only: the file is rewritten)
export function repairAdminPassword(ctx: CoreContext, s: StoredServer, running: boolean): { kept: boolean } {
  if (!ctx.secrets) throw new Error('The app can\'t keep passwords here.')
  const key = adminKeyOf(s.id)
  const fromFile = readSettingsValues(ctx, s).AdminPassword?.trim()
  if (fromFile) { ctx.secrets.set(key, fromFile); return { kept: true } }
  if (running) throw new Error('Stop the server first: it needs a new admin password in its settings file.')
  ctx.secrets.remove(key)
  ctx.secrets.getOrCreate(key, 20)
  ensureSettings(ctx, s)
  return { kept: false }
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
