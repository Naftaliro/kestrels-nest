// The alert settings, links and history for the whole main process, without the rest of the
// service (so a game can import it without a cycle through the games registry): the store,
// saving with a "changed" hook the service listens to, Knox's old Discord links coming over,
// and a summary line for a game's diagnostics.

import { safeStorage } from 'electron'
import { randomBytes } from 'crypto'
import { NotifyStore, type SecretBox } from './store'
import { userDataDir } from '../paths'
import { parseWebhookUrl, maskWebhook } from '../../../shared/notify/webhook'
import { migrateLegacyDiscord, type LegacyDiscord, type NotifySettings } from '../../../shared/notify/settings'

const safeBox: SecretBox = {
  available: () => { try { return safeStorage.isEncryptionAvailable() } catch { return false } },
  encrypt: (t) => safeStorage.encryptString(t).toString('base64'),
  decrypt: (d) => safeStorage.decryptString(Buffer.from(d, 'base64')),
}

let store: NotifyStore | null = null
const changed = new Set<(s: NotifySettings) => void>()

export function theStore(): NotifyStore {
  if (!store) store = new NotifyStore(userDataDir(), safeBox)
  return store
}

export const newTargetId = () => `wh_${randomBytes(8).toString('hex')}`

export function settings(): NotifySettings { return theStore().settings() }

export function save(next: NotifySettings): NotifySettings {
  const s = theStore().saveSettings(next)
  for (const fn of changed) { try { fn(s) } catch { /* a listener never stops a save */ } }
  return s
}

export function onSettingsChanged(fn: (s: NotifySettings) => void): () => void {
  changed.add(fn)
  return () => { changed.delete(fn) }
}

// A game hands over old Discord settings (PZ: each profile's discordWebhook). Returns the
// profile ids whose old fields can be cleared
export function importLegacyDiscord(legacy: LegacyDiscord[]): string[] {
  if (!legacy.length) return []
  const st = theStore()
  const r = migrateLegacyDiscord(settings(), legacy, {
    valid: (u) => parseWebhookUrl(u)?.url ?? null,
    mask: maskWebhook,
    newId: newTargetId,
    exists: (gameId, profileId, url) => settings().webhooks.some(t => t.gameId === gameId && t.profileId === profileId && st.webhookUrl(t.id) === url),
  })
  // links first: a target whose link isn't stored would have nothing to post to
  for (const x of r.secrets) st.setWebhookUrl(x.id, x.url)
  save(r.settings)
  return r.done
}

// Webhook targets an import made, taken out again (settings and their links)
export function removeWebhookTargets(ids: string[], migratedKeys: string[] = []): string[] {
  const s = settings()
  const gone = s.webhooks.filter(t => ids.includes(t.id)).map(t => t.id)
  if (!gone.length && !migratedKeys.some(k => s.migrated.includes(k))) return []
  for (const id of gone) theStore().removeWebhookUrl(id)
  save({ ...s, webhooks: s.webhooks.filter(t => !gone.includes(t.id)), migrated: s.migrated.filter(k => !migratedKeys.includes(k)) })
  return gone
}

// How a server's Discord alerts are set up, for a game's diagnostics ("on; off (whole game)")
export function webhookSummary(gameId: string, profileId?: string): string {
  const list = settings().webhooks.filter(t => t.gameId === gameId && (!profileId || !t.profileId || t.profileId === profileId))
  if (!list.length) return 'off'
  return list.map(t => `${t.enabled ? 'on' : 'off'}${t.profileId ? '' : ' (whole game)'}${t.lastError ? `, last error: ${t.lastError}` : ''}`).join('; ')
}
