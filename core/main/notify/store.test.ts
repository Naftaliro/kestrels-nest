import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { mkdtempSync, rmSync, readFileSync, existsSync, writeFileSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import { NotifyStore, HISTORY_MAX, type SecretBox } from './store'
import { defaultNotifySettings } from '../../../shared/notify/settings'

const URL1 = 'https://discord.com/api/webhooks/123456789012345678/abcdefghijklmnopqrstuvwxyz0123456789ABCDEFGHIJ'

// a stand-in for the system keychain: reversible, and obviously not the plain text
const fakeBox = (on = true): SecretBox => ({
  available: () => on,
  encrypt: t => Buffer.from(t.split('').reverse().join('')).toString('base64'),
  decrypt: d => Buffer.from(d, 'base64').toString().split('').reverse().join(''),
})

let dir: string
beforeEach(() => { dir = mkdtempSync(join(tmpdir(), 'gh-notify-')) })
afterEach(() => { vi.useRealTimers(); rmSync(dir, { recursive: true, force: true }) })

describe('alert settings and webhook links on disk', () => {
  it('keeps settings without any link in them, and links encrypted apart', () => {
    const s = new NotifyStore(dir, fakeBox())
    s.saveSettings({ ...defaultNotifySettings(), tray: true })
    s.setWebhookUrl('wh_abcdef12', URL1)
    const settingsText = readFileSync(join(dir, 'notifications.json'), 'utf-8')
    const secretsText = readFileSync(join(dir, 'notification-secrets.json'), 'utf-8')
    expect(settingsText).not.toContain('webhooks/1234')
    expect(secretsText).not.toContain(URL1)
    expect(secretsText).not.toContain('abcdefghijklmnop')
    expect(JSON.parse(secretsText).encrypted).toBe(true)
    const again = new NotifyStore(dir, fakeBox())
    expect(again.settings().tray).toBe(true)
    expect(again.webhookUrl('wh_abcdef12')).toBe(URL1)
    expect(again.allWebhookUrls()).toEqual([URL1])
    again.removeWebhookUrl('wh_abcdef12')
    expect(new NotifyStore(dir, fakeBox()).webhookUrl('wh_abcdef12')).toBeUndefined()
  })

  it('falls back to plain text without a keyring, and drops links it can no longer read', () => {
    const plain = new NotifyStore(dir, fakeBox(false))
    plain.setWebhookUrl('wh_abcdef12', URL1)
    expect(JSON.parse(readFileSync(join(dir, 'notification-secrets.json'), 'utf-8'))).toMatchObject({ encrypted: false, items: { wh_abcdef12: URL1 } })
    expect(plain.secretsEncrypted()).toBe(false)
    // encrypted somewhere else: the keychain can't open it
    writeFileSync(join(dir, 'notification-secrets.json'), JSON.stringify({ encrypted: true, items: { wh_abcdef12: 'garbage' } }))
    const broken: SecretBox = { ...fakeBox(), decrypt: () => { throw new Error('cannot decrypt') } }
    expect(new NotifyStore(dir, broken).webhookUrl('wh_abcdef12')).toBeUndefined()
  })

  it('reads broken files as defaults', () => {
    writeFileSync(join(dir, 'notifications.json'), '{not json')
    writeFileSync(join(dir, 'notification-history.json'), '"nope"')
    const s = new NotifyStore(dir, null)
    expect(s.settings()).toEqual(defaultNotifySettings())
    expect(s.list()).toEqual([])
  })
})

describe('notification history', () => {
  const item = (n: number) => ({ at: n, event: { gameId: 'pz', kind: 'server-ready' as const }, title: `t${n}`, body: '', tone: 'success' as const })

  it('keeps the newest first, counts unread, marks read, clears', () => {
    vi.useFakeTimers()
    const s = new NotifyStore(dir, null)
    const a = s.add(item(1))
    const b = s.add(item(2))
    expect(s.list().map(h => h.title)).toEqual(['t2', 't1'])
    expect(b.id).toBe(a.id + 1)
    expect(s.unread()).toBe(2)
    s.markRead([a.id])
    expect(s.unread()).toBe(1)
    s.markRead()
    expect(s.unread()).toBe(0)
    // written a second later, once
    expect(existsSync(join(dir, 'notification-history.json'))).toBe(false)
    vi.advanceTimersByTime(1000)
    expect(JSON.parse(readFileSync(join(dir, 'notification-history.json'), 'utf-8'))).toHaveLength(2)
    expect(new NotifyStore(dir, null).list()[0].title).toBe('t2')
    s.clear()
    expect(JSON.parse(readFileSync(join(dir, 'notification-history.json'), 'utf-8'))).toEqual([])
  })

  it(`keeps at most ${HISTORY_MAX}`, () => {
    vi.useFakeTimers()
    const s = new NotifyStore(dir, null)
    for (let i = 0; i < HISTORY_MAX + 20; i++) s.add(item(i))
    expect(s.list()).toHaveLength(HISTORY_MAX)
    expect(s.list()[0].title).toBe(`t${HISTORY_MAX + 19}`)
    s.flushHistory()
    expect(JSON.parse(readFileSync(join(dir, 'notification-history.json'), 'utf-8'))).toHaveLength(HISTORY_MAX)
  })
})
