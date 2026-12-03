import { describe, it, expect } from 'vitest'
import {
  defaultNotifySettings, normalizeNotifySettings, applyNotifyPatch, applyTargetPatch, inQuietHours, routeAlert,
  migrateLegacyDiscord, knoxEvents, discordDefaults, type NotifySettings, type WebhookTarget,
} from './settings'
import { cleanAlert, ALERT_KINDS, type AlertEvent } from './events'
import { parseWebhookUrl, maskWebhook } from './webhook'

const at = (h: number, m = 0) => new Date(2026, 11, 3, h, m)
const URL1 = 'https://discord.com/api/webhooks/123456789012345678/abcdefghijklmnopqrstuvwxyz0123456789ABCDEFGHIJ'
const URL2 = 'https://discordapp.com/api/webhooks/223456789012345678/bbcdefghijklmnopqrstuvwxyz0123456789ABCDEFGHIJ'

function target(over: Partial<WebhookTarget> = {}): WebhookTarget {
  return { id: 'wh_aaaaaaaa', label: 'x', gameId: 'pz', enabled: true, events: discordDefaults(), masked: 'm', ...over }
}

describe('defaults', () => {
  it('has crashes, server ready and player joins on; saves off', () => {
    const d = defaultNotifySettings()
    expect(d.events['server-crashed']).toBe(true)
    expect(d.events['server-ready']).toBe(true)
    expect(d.events['player-joined']).toBe(true)
    expect(d.events['server-saved']).toBe(false)
    expect(d.tray).toBe(false)
    expect(d.keepRunningOnClose).toBe(false)
    expect(d.toasts && d.desktop).toBe(true)
    expect(discordDefaults()['server-saved']).toBe(false)
    // every kind has a label and both defaults
    for (const k of ALERT_KINDS) expect(k.label.length).toBeGreaterThan(5)
  })
})

describe('reading and changing settings', () => {
  it('fills in what is missing and drops what is wrong', () => {
    const s = normalizeNotifySettings({
      events: { 'server-saved': true, 'nope': true, 'player-joined': 'yes' },
      toasts: false, quietHours: { enabled: true, from: '25:00', to: '07:30' },
      webhooks: [{ id: 'wh_abcdef12', gameId: 'pz', label: 'Friday', events: { 'server-saved': true }, masked: 'm' }, { id: 'bad', gameId: 'pz' }, { id: 'wh_abcdef13', gameId: 'Not A Game' }],
    })
    expect(s.events['server-saved']).toBe(true)
    expect(s.events['player-joined']).toBe(true)
    expect((s.events as Record<string, boolean>).nope).toBeUndefined()
    expect(s.toasts).toBe(false)
    expect(s.quietHours).toEqual({ enabled: true, from: '23:00', to: '07:30', crashesStillShow: true })
    expect(s.webhooks).toHaveLength(1)
    expect(s.webhooks[0].events['server-saved']).toBe(true)
    expect(s.webhooks[0].events['server-crashed']).toBe(true)
    expect(normalizeNotifySettings('garbage')).toEqual(defaultNotifySettings())
  })

  it('takes only known keys from the window', () => {
    const s = applyNotifyPatch(defaultNotifySettings(), { tray: true, keepRunningOnClose: true, webhooks: [], migrated: ['x'], events: { 'server-saved': true }, quietHours: { enabled: true, from: '22:15', to: 'soon' } })
    expect(s.tray).toBe(true)
    expect(s.keepRunningOnClose).toBe(true)
    expect(s.events['server-saved']).toBe(true)
    expect(s.quietHours.from).toBe('22:15')
    expect(s.quietHours.to).toBe('08:00')
    expect(s.migrated).toEqual([])
    const t = applyTargetPatch(target(), { label: '  Friends  ', enabled: false, gameId: 'valheim', profileId: 'evil', events: { 'player-left': false } })
    expect(t).toMatchObject({ label: 'Friends', enabled: false, gameId: 'pz' })
    expect(t.profileId).toBeUndefined()
    expect(t.events['player-left']).toBe(false)
  })
})

describe('quiet hours', () => {
  it('wraps past midnight', () => {
    const q = { enabled: true, from: '23:00', to: '08:00' }
    expect(inQuietHours(at(23, 30), q)).toBe(true)
    expect(inQuietHours(at(2), q)).toBe(true)
    expect(inQuietHours(at(7, 59), q)).toBe(true)
    expect(inQuietHours(at(8), q)).toBe(false)
    expect(inQuietHours(at(12), q)).toBe(false)
    expect(inQuietHours(at(22, 59), q)).toBe(false)
  })
  it('works within a day, and is off when off or empty', () => {
    expect(inQuietHours(at(13), { enabled: true, from: '12:00', to: '14:00' })).toBe(true)
    expect(inQuietHours(at(14), { enabled: true, from: '12:00', to: '14:00' })).toBe(false)
    expect(inQuietHours(at(2), { enabled: false, from: '23:00', to: '08:00' })).toBe(false)
    expect(inQuietHours(at(2), { enabled: true, from: '08:00', to: '08:00' })).toBe(false)
  })
})

describe('where an alert goes', () => {
  const e = (kind: AlertEvent['kind'], extra: Partial<AlertEvent> = {}) => cleanAlert({ gameId: 'pz', profileId: 'p1', kind, player: 'alice', ...extra })!
  const s = (over: Partial<NotifySettings> = {}): NotifySettings => ({ ...defaultNotifySettings(), ...over })

  it('follows the event toggles; desktop only when the app is not in front', () => {
    expect(routeAlert(e('server-ready'), s(), { now: at(12), windowFocused: false })).toMatchObject({ center: true, toast: true, desktop: true })
    expect(routeAlert(e('server-ready'), s(), { now: at(12), windowFocused: true })).toMatchObject({ center: true, toast: true, desktop: false })
    expect(routeAlert(e('server-saved'), s(), { now: at(12), windowFocused: false })).toMatchObject({ center: false, toast: false, desktop: false })
    expect(routeAlert(e('server-ready'), s({ toasts: false, desktop: false }), { now: at(12), windowFocused: false })).toMatchObject({ center: true, toast: false, desktop: false })
  })

  it('keeps quiet during quiet hours, except crashes when asked', () => {
    const quiet = s({ quietHours: { enabled: true, from: '23:00', to: '08:00', crashesStillShow: true } })
    expect(routeAlert(e('player-joined'), quiet, { now: at(1), windowFocused: false })).toMatchObject({ center: true, toast: false, desktop: false })
    expect(routeAlert(e('server-crashed'), quiet, { now: at(1), windowFocused: false })).toMatchObject({ toast: true, desktop: true })
    const reallyQuiet = s({ quietHours: { ...quiet.quietHours, crashesStillShow: false } })
    expect(routeAlert(e('server-crashed'), reallyQuiet, { now: at(1), windowFocused: false }).desktop).toBe(false)
  })

  it('picks the webhooks for that game and server, with their own event lists', () => {
    const webhooks = [
      target({ id: 'wh_server1', profileId: 'p1' }),
      target({ id: 'wh_server2', profileId: 'p2' }),
      target({ id: 'wh_wholegame' }),
      target({ id: 'wh_valheim', gameId: 'valheim' }),
      target({ id: 'wh_off', enabled: false }),
      target({ id: 'wh_nojoins', events: { ...discordDefaults(), 'player-joined': false } }),
    ]
    const ids = (kind: AlertEvent['kind']) => routeAlert(e(kind), s({ webhooks }), { now: at(1), windowFocused: true }).webhooks.map(w => w.id)
    expect(ids('server-crashed')).toEqual(['wh_server1', 'wh_wholegame', 'wh_nojoins'])
    expect(ids('player-joined')).toEqual(['wh_server1', 'wh_wholegame'])
    // quiet hours don't touch Discord; app toggles don't either
    expect(ids('player-left')).toEqual(['wh_server1', 'wh_wholegame', 'wh_nojoins'])
  })
})

describe("Knox Launcher's PZ Discord settings", () => {
  let n = 0
  const helpers = { valid: (u: string) => parseWebhookUrl(u)?.url ?? null, mask: maskWebhook, newId: () => `wh_test${String(++n).padStart(4, '0')}` }

  it('moves each server link to a webhook for that server with the events Knox posted', () => {
    const r = migrateLegacyDiscord(defaultNotifySettings(), [
      { gameId: 'pz', profileId: 'p1', serverName: 'Friday night', webhook: ` ${URL1} `, playerEvents: true },
      { gameId: 'pz', profileId: 'p2', serverName: 'Solo', webhook: URL2, playerEvents: false },
    ], helpers)
    expect(r.done).toEqual(['p1', 'p2'])
    expect(r.settings.webhooks).toHaveLength(2)
    const [a, b] = r.settings.webhooks
    expect(a).toMatchObject({ label: 'Friday night', gameId: 'pz', profileId: 'p1', enabled: true, masked: maskWebhook(URL1) })
    expect(a.events).toEqual(knoxEvents(true))
    expect(a.events['player-joined'] && a.events['player-left']).toBe(true)
    expect(b.events['player-joined'] || b.events['player-left']).toBe(false)
    expect(b.events['server-ready'] && b.events['server-crashed'] && b.events['server-stopped'] && b.events['server-restarting']).toBe(true)
    expect(b.events['backup-done'] || b.events['server-saved'] || b.events['server-started']).toBe(false)
    expect(r.secrets).toEqual([{ id: a.id, url: URL1 }, { id: b.id, url: URL2 }])
    // no link in the settings themselves
    expect(JSON.stringify(r.settings)).not.toContain('abcdefghijklmnopqrstuvwxyz')
    expect(r.settings.migrated).toEqual(['pz:p1', 'pz:p2'])
  })

  it("drops a link Knox wouldn't have posted to, and doesn't add one twice", () => {
    const first = migrateLegacyDiscord(defaultNotifySettings(), [{ gameId: 'pz', profileId: 'p1', serverName: 'A', webhook: 'https://example.com/x', playerEvents: true }], helpers)
    expect(first.settings.webhooks).toEqual([])
    expect(first.done).toEqual(['p1'])
    const stored = new Map<string, string>()
    const once = migrateLegacyDiscord(defaultNotifySettings(), [{ gameId: 'pz', profileId: 'p1', serverName: 'A', webhook: URL1, playerEvents: false }], helpers)
    for (const x of once.secrets) stored.set(x.id, x.url)
    const exists = (g: string, p: string, url: string) => once.settings.webhooks.some(t => t.gameId === g && t.profileId === p && stored.get(t.id) === url)
    const again = migrateLegacyDiscord(once.settings, [{ gameId: 'pz', profileId: 'p1', serverName: 'A', webhook: URL1, playerEvents: false }], { ...helpers, exists })
    expect(again.settings.webhooks).toHaveLength(1)
    expect(again.secrets).toEqual([])
    expect(again.settings.migrated).toEqual(['pz:p1'])
    // the same server with a new link (Knox profile imported again) is added next to it
    const newer = migrateLegacyDiscord(once.settings, [{ gameId: 'pz', profileId: 'p1', serverName: 'A', webhook: URL2, playerEvents: false }], { ...helpers, exists })
    expect(newer.settings.webhooks).toHaveLength(2)
  })

  it('skips profiles without a link', () => {
    const r = migrateLegacyDiscord(defaultNotifySettings(), [{ gameId: 'pz', profileId: 'p1', serverName: 'A', webhook: '', playerEvents: true }], helpers)
    expect(r.done).toEqual([])
    expect(r.settings.migrated).toEqual([])
  })
})

describe('cleaning alerts from anywhere', () => {
  it('keeps known kinds and fields, caps lengths, drops the rest', () => {
    expect(cleanAlert({ kind: 'player-joined', gameId: 'pz', player: 'a'.repeat(100), online: 2.4, extra: 'x' })).toEqual({ kind: 'player-joined', gameId: 'pz', player: 'a'.repeat(64), online: 2 })
    expect(cleanAlert({ kind: 'player-joined', gameId: 'pz' })).toBeNull()
    expect(cleanAlert({ kind: 'nope', gameId: 'pz' })).toBeNull()
    expect(cleanAlert({ kind: 'server-ready', gameId: '../x' })).toBeNull()
    expect(cleanAlert({ kind: 'server-crashed', gameId: 'pz', how: 'exploded' })).toEqual({ kind: 'server-crashed', gameId: 'pz' })
    expect(cleanAlert({ kind: 'update-available', gameId: 'pz', what: 'weird', names: ['a', 3, ''] })).toEqual({ kind: 'update-available', gameId: 'pz', what: 'game', names: ['a'] })
    expect(cleanAlert({ kind: 'server-restarting', gameId: 'pz', minutes: -3 })).toMatchObject({ minutes: 0 })
    expect(cleanAlert(null)).toBeNull()
  })
})
