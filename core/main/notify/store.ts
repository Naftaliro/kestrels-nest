// Where alerts keep their things, in the app's data folder:
//   notifications.json          the settings (shared/notify/settings.ts), no links in it
//   secrets.json                the Discord webhook links by target id (notify/webhook/<id>),
//                               in the core's secret store (core/main/security/secrets.ts):
//                               encrypted with the system's keychain when it has one
//   notification-history.json   the last 200 alerts, for the bell
// Older versions kept the links in notification-secrets.json; they move over once, the first
// time the links are read, and that file is deleted after.
// No Electron here (the encryption is handed in), so it's tested on a temp folder.

import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync, chmodSync, rmSync } from 'fs'
import { join } from 'path'
import { normalizeNotifySettings, type NotifySettings } from '../../../shared/notify/settings'
import type { AlertEvent, AlertTone } from '../../../shared/notify/events'
import type { GameSecrets } from '../../../shared/games/types'
import { createSecretStore, type SecretCipher } from '../security/secrets'

// false from available(): links are kept as plain text (Linux without a keyring), in a file
// only this user can read
export type SecretBox = SecretCipher

export const WEBHOOK_KEY_PREFIX = 'notify/webhook/'
export const LEGACY_SECRETS_FILE = 'notification-secrets.json'

export interface HistoryItem {
  id: number
  at: number
  event: AlertEvent
  title: string
  body: string
  tone: AlertTone
  read: boolean
}

export const HISTORY_MAX = 200

// "Server is up" with its join code, right after the same server's "is up" without one (the
// code comes a few seconds after the server is ready): the same news, completed
export const FILL_IN_MS = 5 * 60_000
export function fillsIn(prev: Pick<HistoryItem, 'at' | 'event'>, next: Pick<HistoryItem, 'at' | 'event'>): boolean {
  const a = prev.event, b = next.event
  return a.kind === 'server-ready' && b.kind === 'server-ready' && !a.joinCode && !!b.joinCode
    && a.gameId === b.gameId && !!a.profileId && a.profileId === b.profileId
    && next.at >= prev.at && next.at - prev.at <= FILL_IN_MS
}

function writeAtomic(path: string, text: string, privateFile = false) {
  const tmp = `${path}.tmp`
  writeFileSync(tmp, text, { encoding: 'utf-8', ...(privateFile ? { mode: 0o600 } : {}) })
  renameSync(tmp, path)
  if (privateFile) { try { chmodSync(path, 0o600) } catch { /* Windows: the profile folder is private already */ } }
}

function readJson(path: string): unknown {
  try { return existsSync(path) ? JSON.parse(readFileSync(path, 'utf-8')) : undefined } catch { return undefined }
}

export class NotifyStore {
  private settingsCache: NotifySettings | null = null
  private secretsCache: Record<string, string> | null = null
  private history: HistoryItem[] | null = null
  private historyTimer: ReturnType<typeof setTimeout> | null = null

  constructor(private dir: string, private box: SecretBox | null) {}

  private path(name: string) { return join(this.dir, name) }

  settings(): NotifySettings {
    if (!this.settingsCache) this.settingsCache = normalizeNotifySettings(readJson(this.path('notifications.json')))
    return this.settingsCache
  }

  saveSettings(next: NotifySettings): NotifySettings {
    const clean = normalizeNotifySettings(next)
    mkdirSync(this.dir, { recursive: true })
    writeAtomic(this.path('notifications.json'), JSON.stringify(clean, null, 2))
    this.settingsCache = clean
    return clean
  }

  // ── webhook links ──
  private vaultCache: GameSecrets | null = null
  private vault(): GameSecrets {
    if (!this.vaultCache) this.vaultCache = createSecretStore(join(this.dir, 'secrets.json'), this.box)
    return this.vaultCache
  }

  // notification-secrets.json -> the secret store, once. A link that can't be decrypted here
  // (made on another account or machine) is dropped, as before: it has to be pasted again
  private migrateLegacy() {
    const legacy = this.path(LEGACY_SECRETS_FILE)
    if (!existsSync(legacy)) return
    const raw = readJson(legacy) as { encrypted?: boolean; items?: Record<string, unknown> } | undefined
    const vault = this.vault()
    for (const [id, v] of Object.entries(raw?.items || {})) {
      // one already there (readable or not) is never replaced
      if (typeof v !== 'string' || !/^[A-Za-z0-9_-]{1,64}$/.test(id) || (vault.status?.(WEBHOOK_KEY_PREFIX + id) ?? 'missing') !== 'missing') continue
      let url = ''
      try { url = raw?.encrypted ? (this.box?.available() ? this.box.decrypt(v) : '') : v } catch { /* another machine's */ }
      if (url) vault.set(WEBHOOK_KEY_PREFIX + id, url)
    }
    // only once everything is in the new store (a failed write above leaves the old file for next time)
    rmSync(legacy, { force: true })
  }

  private secrets(): Record<string, string> {
    if (this.secretsCache) return this.secretsCache
    try { this.migrateLegacy() } catch { /* tried again next start */ }
    const vault = this.vault()
    const out: Record<string, string> = {}
    let keys: string[]
    // the file can't be read right now: no links this time (not cached), and nothing written
    try { keys = vault.keys(WEBHOOK_KEY_PREFIX) } catch { return {} }
    for (const key of keys) {
      // a link that can't be decrypted right now (locked keyring) is skipped, not dropped
      let url: string | undefined
      try { url = vault.get(key) } catch { url = undefined }
      if (url) out[key.slice(WEBHOOK_KEY_PREFIX.length)] = url
    }
    this.secretsCache = out
    return out
  }

  webhookUrl(targetId: string): string | undefined {
    return this.secrets()[targetId]
  }

  setWebhookUrl(targetId: string, url: string) {
    const all = this.secrets()
    mkdirSync(this.dir, { recursive: true })
    this.vault().set(WEBHOOK_KEY_PREFIX + targetId, url)
    this.secretsCache = { ...all, [targetId]: url }
  }

  removeWebhookUrl(targetId: string) {
    const all = { ...this.secrets() }
    this.vault().remove(WEBHOOK_KEY_PREFIX + targetId)
    delete all[targetId]
    this.secretsCache = all
  }

  // every stored link, for scrubbing them out of diagnostics
  allWebhookUrls(): string[] {
    return Object.values(this.secrets())
  }

  secretsEncrypted(): boolean { return this.vault().protectedByOs() }

  // ── history ──
  list(): HistoryItem[] {
    if (!this.history) {
      const raw = readJson(this.path('notification-history.json'))
      this.history = Array.isArray(raw)
        ? raw.filter((h): h is HistoryItem => !!h && typeof h === 'object' && typeof (h as HistoryItem).id === 'number' && typeof (h as HistoryItem).title === 'string').slice(0, HISTORY_MAX)
        : []
    }
    return this.history
  }

  add(item: Omit<HistoryItem, 'id' | 'read'>): HistoryItem {
    const list = this.list()
    // the join code arriving a moment after "is up" fills in that alert (same id, so the bell
    // shows one line), instead of a second "is up"
    if (list[0] && fillsIn(list[0], item)) {
      const full: HistoryItem = { ...item, id: list[0].id, read: false }
      this.history = [full, ...list.slice(1)]
      this.persistHistory()
      return full
    }
    const full: HistoryItem = { ...item, id: (list[0]?.id ?? 0) + 1, read: false }
    this.history = [full, ...list].slice(0, HISTORY_MAX)
    this.persistHistory()
    return full
  }

  markRead(ids?: number[]) {
    this.history = this.list().map(h => (!ids || ids.includes(h.id) ? { ...h, read: true } : h))
    this.persistHistory()
  }

  clear() {
    this.history = []
    this.persistHistory(true)
  }

  unread(): number { return this.list().filter(h => !h.read).length }

  // a burst of alerts is one write a second later
  private persistHistory(now = false) {
    if (this.historyTimer) clearTimeout(this.historyTimer)
    this.historyTimer = null
    const write = () => {
      this.historyTimer = null
      try { mkdirSync(this.dir, { recursive: true }); writeAtomic(this.path('notification-history.json'), JSON.stringify(this.history || [])) } catch { /* the bell still has them in memory */ }
    }
    if (now) write()
    else this.historyTimer = setTimeout(write, 1000)
  }

  flushHistory() {
    if (this.historyTimer) { clearTimeout(this.historyTimer); this.historyTimer = null; this.persistHistory(true) }
  }
}
