// Each server's own serverconfig.xml, in its data folder (passed with -configfile). Made from
// the file the server program ships (all its comments kept) the first time; the values the app
// manages (ports, admin console, web dashboard, data folder, no extra console window) are put
// back before every start, so a hand edit can't cut the app off from its server. The program's
// own serverconfig.xml is never touched (a server update would overwrite it anyway).

import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'fs'
import { dirname, join } from 'path'
import type { CoreContext } from '../../../shared/games/types'
import { SERVER_CONFIG_FILE, SHIPPED_CONFIG } from '../shared/constants'
import { emptyServerConfig, readServerConfig, writeServerConfig } from '../shared/serverConfigXml'
import { telnetKeyOf, type StoredServer } from '../shared/storedServer'

export const configPathOf = (s: Pick<StoredServer, 'dataDir'>) => join(s.dataDir, SERVER_CONFIG_FILE)

function writeAtomic(path: string, text: string) {
  mkdirSync(dirname(path), { recursive: true })
  const tmp = `${path}.${process.pid}.tmp`
  writeFileSync(tmp, text, 'utf-8')
  renameSync(tmp, path)
}

/** The telnet password: none (this PC only) unless admin from other PCs is on; then the app's own. */
export function telnetPasswordOf(ctx: CoreContext, s: StoredServer): string {
  if (!s.remoteAdmin) return ''
  if (!ctx.secrets) throw new Error("Admin from other PCs needs the app's password store, which isn't available.")
  return ctx.secrets.getOrCreate(telnetKeyOf(s.id), 24)
}

/** What the app always sets. */
export function managedValues(ctx: CoreContext, s: StoredServer): Record<string, string> {
  return {
    ServerPort: String(s.port),
    TelnetEnabled: 'true',
    TelnetPort: String(s.telnetPort),
    TelnetPassword: telnetPasswordOf(ctx, s),
    WebDashboardEnabled: s.webDashboard ? 'true' : 'false',
    WebDashboardPort: String(s.webPort),
    UserDataFolder: s.dataDir,
    AdminFileName: 'serveradmin.xml',
    TerminalWindowEnabled: 'false',
  }
}

export function readConfigValues(s: StoredServer): Record<string, string> {
  try { return readServerConfig(readFileSync(configPathOf(s), 'utf-8')) } catch { return {} }
}

/**
 * Makes sure the server's config exists and carries the app's values. `initial` are the values
 * from "New server" (name, password, world...), only used when the file is made. A file the app
 * made before the program was installed (no comments) is rebuilt from the shipped one once it's
 * there, keeping every value it had.
 */
export function ensureConfig(ctx: CoreContext, s: StoredServer, initial: Record<string, string> = {}): string {
  const path = configPathOf(s)
  const shipped = join(s.installDir, SHIPPED_CONFIG)
  const shippedText = existsSync(shipped) ? readFileSync(shipped, 'utf-8') : null
  let text: string
  if (!existsSync(path)) {
    text = writeServerConfig(shippedText ?? emptyServerConfig(), initial)
  } else {
    text = readFileSync(path, 'utf-8')
    if (shippedText && !text.includes('<!--')) text = writeServerConfig(shippedText, readServerConfig(text))
  }
  const next = writeServerConfig(text, managedValues(ctx, s))
  if (!existsSync(path) || next !== readFileSync(path, 'utf-8')) writeAtomic(path, next)
  return path
}

/** Changes values the window sent (Create dialog, Server tab), never the app's own. */
export function setConfigValues(ctx: CoreContext, s: StoredServer, values: Record<string, string>) {
  ensureConfig(ctx, s)
  const path = configPathOf(s)
  const managed = new Set(Object.keys(managedValues(ctx, s)))
  const clean = Object.fromEntries(Object.entries(values).filter(([k]) => !managed.has(k)))
  writeAtomic(path, writeServerConfig(readFileSync(path, 'utf-8'), clean))
}
