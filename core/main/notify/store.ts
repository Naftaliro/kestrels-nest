// Where alerts keep their things, in the app's data folder:
//   notifications.json          the settings (shared/notify/settings.ts), no links in it
//   notification-secrets.json   the Discord webhook links by target id, encrypted with the
//                               system's keychain when it has one (Electron safeStorage)
//   notification-history.json   the last 200 alerts, for the bell
// No Electron here (the encryption is handed in), so it's tested on a temp folder.

import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync, chmodSync } from 'fs'
import { join } from 'path'
import { normalizeNotifySettings, type NotifySettings } from '../../../shared/notify/settings'
import type { AlertEvent, AlertTone } from '../../../shared/notify/events'

export interface SecretBox {
  // false: links are kept as plain text (Linux without a keyring), readable only by this user
  available(): boolean
  encrypt(text: string): string
  decrypt(data: string): string
}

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
  private secrets(): Record<string, string> {
    if (this.secretsCache) return this.secretsCache
    const raw = readJson(this.path('notification-secrets.json')) as { encrypted?: boolean; items?: Record<string, unknown> } | undefined
    const out: Record<string, string> = {}
    for (const [id, v] of Object.entries(raw?.items || {})) {
      if (typeof v !== 'string') continue
      try {
        out[id] = raw?.encrypted ? (this.box?.available() ? this.box.decrypt(v) : '') : v
      } catch { /* encrypted on another account or machine: that link has to be pasted again */ }
      if (!out[id]) delete out[id]
    }
    this.secretsCache = out
    return out
  }

  private saveSecrets(items: Record<string, string>) {
    const encrypted = !!this.box?.available()
    const stored = Object.fromEntries(Object.entries(items).map(([id, url]) => [id, encrypted ? this.box!.encrypt(url) : url]))
    mkdirSync(this.dir, { recursive: true })
    writeAtomic(this.path('notification-secrets.json'), JSON.stringify({ version: 1, encrypted, items: stored }, null, 2), true)
    this.secretsCache = { ...items }
  }

  webhookUrl(targetId: string): string | undefined {
    return this.secrets()[targetId]
  }

  setWebhookUrl(targetId: string, url: string) {
    this.saveSecrets({ ...this.secrets(), [targetId]: url })
  }

  removeWebhookUrl(targetId: string) {
    const s = { ...this.secrets() }
    delete s[targetId]
    this.saveSecrets(s)
  }

  // every stored link, for scrubbing them out of diagnostics
  allWebhookUrls(): string[] {
    return Object.values(this.secrets())
  }

  secretsEncrypted(): boolean { return !!this.box?.available() }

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
