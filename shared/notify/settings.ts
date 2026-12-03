// Alert settings: which events the app tells you about, pop-ups and desktop notifications,
// quiet hours, the tray, and the Discord webhooks (one per server or per game). Where each
// alert goes is decided here (routeAlert) so it's tested. Webhook links are NOT in these
// settings: they live in the secret store and the window only sees them masked.
// Pure: no Node, Electron or DOM.

import { ALERT_KINDS, isAlertKind, type AlertEvent, type AlertKind } from './events'

export type KindToggles = Record<AlertKind, boolean>

export interface WebhookTarget {
  // ours, not Discord's ("wh_" + random)
  id: string
  // what the list shows ("Friday night", "All Valheim servers")
  label: string
  gameId: string
  // one server; none: every server of the game
  profileId?: string
  enabled: boolean
  // what this channel hears about (friends usually want less than the host)
  events: KindToggles
  // the link, masked (discord.com/api/webhooks/1234…/••••abcd)
  masked: string
  // the last time Discord said no, in plain words (cleared by a post that works)
  lastError?: string
}

export interface QuietHours {
  enabled: boolean
  // "HH:MM", local time. from > to wraps past midnight (23:00 to 08:00)
  from: string
  to: string
  // a crash still pops up during quiet hours
  crashesStillShow: boolean
}

export interface NotifySettings {
  version: 1
  // what goes in the bell (and the pop-ups and desktop notifications)
  events: KindToggles
  // pop-ups inside the app
  toasts: boolean
  // the system's own notifications, when the app isn't the window in front
  desktop: boolean
  // pop-ups and desktop notifications wait; the bell still lists everything. Discord isn't
  // affected (that's for your friends)
  quietHours: QuietHours
  // an icon in the tray / notification area with the running servers
  tray: boolean
  // closing the window while servers run: hide to the tray and keep them going (no question)
  keepRunningOnClose: boolean
  webhooks: WebhookTarget[]
  // older settings already brought over ("pz:<profile id>" for a Knox server's Discord link)
  migrated: string[]
}

export const appDefaults = (): KindToggles => Object.fromEntries(ALERT_KINDS.map(k => [k.kind, k.app])) as KindToggles
export const discordDefaults = (): KindToggles => Object.fromEntries(ALERT_KINDS.map(k => [k.kind, k.discord])) as KindToggles

export function defaultNotifySettings(): NotifySettings {
  return {
    version: 1,
    events: appDefaults(),
    toasts: true,
    desktop: true,
    quietHours: { enabled: false, from: '23:00', to: '08:00', crashesStillShow: true },
    tray: false,
    keepRunningOnClose: false,
    webhooks: [],
    migrated: [],
  }
}

const TIME = /^([01]\d|2[0-3]):([0-5]\d)$/
export const isTime = (v: unknown): v is string => typeof v === 'string' && TIME.test(v)
const minutesOf = (hhmm: string) => Number(hhmm.slice(0, 2)) * 60 + Number(hhmm.slice(3, 5))

export function inQuietHours(now: Date, q: Pick<QuietHours, 'enabled' | 'from' | 'to'>): boolean {
  if (!q.enabled || !isTime(q.from) || !isTime(q.to)) return false
  const from = minutesOf(q.from), to = minutesOf(q.to)
  if (from === to) return false
  const m = now.getHours() * 60 + now.getMinutes()
  return from < to ? m >= from && m < to : m >= from || m < to
}

function cleanToggles(raw: unknown, base: KindToggles): KindToggles {
  const out = { ...base }
  if (raw && typeof raw === 'object') {
    for (const [k, v] of Object.entries(raw as Record<string, unknown>)) if (isAlertKind(k) && typeof v === 'boolean') out[k] = v
  }
  return out
}

const GAME_ID = /^[a-z0-9][a-z0-9-]{0,31}$/
const TARGET_ID = /^wh_[a-z0-9]{6,32}$/

function cleanTarget(raw: unknown): WebhookTarget | null {
  if (!raw || typeof raw !== 'object') return null
  const r = raw as Record<string, unknown>
  if (typeof r.id !== 'string' || !TARGET_ID.test(r.id) || typeof r.gameId !== 'string' || !GAME_ID.test(r.gameId)) return null
  return {
    id: r.id,
    label: typeof r.label === 'string' && r.label.trim() ? r.label.trim().slice(0, 80) : 'Discord channel',
    gameId: r.gameId,
    ...(typeof r.profileId === 'string' && r.profileId && r.profileId.length <= 64 ? { profileId: r.profileId } : {}),
    enabled: r.enabled !== false,
    events: cleanToggles(r.events, discordDefaults()),
    masked: typeof r.masked === 'string' ? r.masked.slice(0, 80) : '',
    ...(typeof r.lastError === 'string' && r.lastError ? { lastError: r.lastError.slice(0, 300) } : {}),
  }
}

// Settings as read from disk: anything missing or of the wrong type gets its default
export function normalizeNotifySettings(raw: unknown): NotifySettings {
  const d = defaultNotifySettings()
  if (!raw || typeof raw !== 'object') return d
  const r = raw as Record<string, unknown>
  const q = (r.quietHours && typeof r.quietHours === 'object' ? r.quietHours : {}) as Record<string, unknown>
  return {
    version: 1,
    events: cleanToggles(r.events, d.events),
    toasts: typeof r.toasts === 'boolean' ? r.toasts : d.toasts,
    desktop: typeof r.desktop === 'boolean' ? r.desktop : d.desktop,
    quietHours: {
      enabled: q.enabled === true,
      from: isTime(q.from) ? q.from : d.quietHours.from,
      to: isTime(q.to) ? q.to : d.quietHours.to,
      crashesStillShow: typeof q.crashesStillShow === 'boolean' ? q.crashesStillShow : true,
    },
    tray: typeof r.tray === 'boolean' ? r.tray : d.tray,
    keepRunningOnClose: typeof r.keepRunningOnClose === 'boolean' ? r.keepRunningOnClose : d.keepRunningOnClose,
    webhooks: Array.isArray(r.webhooks) ? r.webhooks.map(cleanTarget).filter((t): t is WebhookTarget => !!t).slice(0, 50) : [],
    migrated: Array.isArray(r.migrated) ? r.migrated.filter((m): m is string => typeof m === 'string').slice(0, 500) : [],
  }
}

// What the window may change in one go (webhooks have their own calls). Unknown keys and
// wrong types are dropped
export function applyNotifyPatch(current: NotifySettings, patch: unknown): NotifySettings {
  if (!patch || typeof patch !== 'object') return current
  const p = patch as Record<string, unknown>
  const next: NotifySettings = { ...current, quietHours: { ...current.quietHours } }
  if (p.events) next.events = cleanToggles(p.events, current.events)
  for (const k of ['toasts', 'desktop', 'tray', 'keepRunningOnClose'] as const) if (typeof p[k] === 'boolean') next[k] = p[k] as boolean
  if (p.quietHours && typeof p.quietHours === 'object') {
    const q = p.quietHours as Record<string, unknown>
    if (typeof q.enabled === 'boolean') next.quietHours.enabled = q.enabled
    if (isTime(q.from)) next.quietHours.from = q.from
    if (isTime(q.to)) next.quietHours.to = q.to
    if (typeof q.crashesStillShow === 'boolean') next.quietHours.crashesStillShow = q.crashesStillShow
  }
  return next
}

// A webhook edit from the window: label, on/off, which events. Not the link, not the scope
export function applyTargetPatch(t: WebhookTarget, patch: unknown): WebhookTarget {
  if (!patch || typeof patch !== 'object') return t
  const p = patch as Record<string, unknown>
  return {
    ...t,
    ...(typeof p.label === 'string' && p.label.trim() ? { label: p.label.trim().slice(0, 80) } : {}),
    ...(typeof p.enabled === 'boolean' ? { enabled: p.enabled } : {}),
    ...(p.events ? { events: cleanToggles(p.events, t.events) } : {}),
  }
}

// ── Where one alert goes ────────────────────────────────────────────────────

export interface AlertRoute {
  // listed under the bell
  center: boolean
  // a pop-up in the app
  toast: boolean
  // a desktop notification
  desktop: boolean
  // the Discord webhooks that get it
  webhooks: WebhookTarget[]
}

export function targetMatches(t: WebhookTarget, e: Pick<AlertEvent, 'gameId' | 'profileId'>): boolean {
  return t.gameId === e.gameId && (!t.profileId || t.profileId === e.profileId)
}

export function routeAlert(e: AlertEvent, s: NotifySettings, ctx: { now: Date; windowFocused: boolean }): AlertRoute {
  const center = s.events[e.kind] === true
  const quiet = inQuietHours(ctx.now, s.quietHours) && !(e.kind === 'server-crashed' && s.quietHours.crashesStillShow)
  return {
    center,
    toast: center && s.toasts && !quiet,
    // the app in front already shows the pop-up
    desktop: center && s.desktop && !quiet && !ctx.windowFocused,
    webhooks: s.webhooks.filter(t => t.enabled && t.events[e.kind] === true && targetMatches(t, e)),
  }
}

// ── Knox Launcher's Discord settings (PZ server profiles) ────────────────────

export interface LegacyDiscord {
  gameId: string
  profileId: string
  serverName: string
  webhook: string
  // Knox's "Also post when players join or leave"
  playerEvents: boolean
}

// What Knox posted: online, crashed (and couldn't start), stopped, restart warnings; joins and
// leaves only with playerEvents
export function knoxEvents(playerEvents: boolean): KindToggles {
  const t = Object.fromEntries(ALERT_KINDS.map(k => [k.kind, false])) as KindToggles
  t['server-ready'] = true
  t['server-crashed'] = true
  t['server-stopped'] = true
  t['server-restarting'] = true
  t['player-joined'] = playerEvents
  t['player-left'] = playerEvents
  return t
}

export interface MigrationResult {
  settings: NotifySettings
  // links to put in the secret store, by target id
  secrets: Array<{ id: string; url: string }>
  // the profiles whose old field can be cleared (moved, or not a link that ever worked)
  done: string[]
}

// Brings old per-server Discord links over as webhook targets. The caller clears the old field
// for every profile in `done`, so this runs once per link; a link that's already a target for
// that server (`exists`) isn't added twice. `valid` checks the link (shared/notify/webhook.ts)
// and returns it as stored, `mask` shows it, `newId` makes target ids
export function migrateLegacyDiscord(
  s: NotifySettings, legacy: LegacyDiscord[],
  helpers: { valid: (url: string) => string | null; mask: (url: string) => string; newId: () => string; exists?: (gameId: string, profileId: string, url: string) => boolean },
): MigrationResult {
  const settings: NotifySettings = { ...s, webhooks: [...s.webhooks], migrated: [...s.migrated] }
  const secrets: MigrationResult['secrets'] = []
  const done: string[] = []
  for (const l of legacy) {
    if (!l.webhook) continue
    done.push(l.profileId)
    const key = `${l.gameId}:${l.profileId}`
    if (!settings.migrated.includes(key)) settings.migrated.push(key)
    const url = helpers.valid(l.webhook)
    // Knox never posted to a link that didn't pass its own check either
    if (!url) continue
    if (helpers.exists?.(l.gameId, l.profileId, url) || secrets.some(x => x.url === url && settings.webhooks.find(t => t.id === x.id)?.profileId === l.profileId)) continue
    const id = helpers.newId()
    settings.webhooks.push({
      id, label: l.serverName || 'Server', gameId: l.gameId, profileId: l.profileId, enabled: true,
      events: knoxEvents(l.playerEvents), masked: helpers.mask(url),
    })
    secrets.push({ id, url })
  }
  return { settings, secrets, done }
}
