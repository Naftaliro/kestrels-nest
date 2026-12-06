import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { mkdtempSync, rmSync, readFileSync, existsSync, writeFileSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import { NotifyStore, HISTORY_MAX, FILL_IN_MS, fillsIn, type SecretBox } from './store'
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
  it('keeps settings without any link in them, and links encrypted apart in the secret store', () => {
    const s = new NotifyStore(dir, fakeBox())
    s.saveSettings({ ...defaultNotifySettings(), tray: true })
    s.setWebhookUrl('wh_abcdef12', URL1)
    const settingsText = readFileSync(join(dir, 'notifications.json'), 'utf-8')
    const secretsText = readFileSync(join(dir, 'secrets.json'), 'utf-8')
    expect(settingsText).not.toContain('webhooks/1234')
    expect(secretsText).not.toContain(URL1)
    expect(secretsText).not.toContain('abcdefghijklmnop')
    expect(JSON.parse(secretsText)['notify/webhook/wh_abcdef12'].enc).toBe('os')
    expect(existsSync(join(dir, 'notification-secrets.json'))).toBe(false)
    const again = new NotifyStore(dir, fakeBox())
    expect(again.settings().tray).toBe(true)
    expect(again.webhookUrl('wh_abcdef12')).toBe(URL1)
    expect(again.allWebhookUrls()).toEqual([URL1])
    expect(again.secretsEncrypted()).toBe(true)
    again.removeWebhookUrl('wh_abcdef12')
    expect(new NotifyStore(dir, fakeBox()).webhookUrl('wh_abcdef12')).toBeUndefined()
  })

  it('falls back to plain text without a keyring', () => {
    const plain = new NotifyStore(dir, fakeBox(false))
    plain.setWebhookUrl('wh_abcdef12', URL1)
    expect(JSON.parse(readFileSync(join(dir, 'secrets.json'), 'utf-8'))['notify/webhook/wh_abcdef12']).toEqual({ v: URL1, enc: 'plain' })
    expect(plain.secretsEncrypted()).toBe(false)
  })

  it('moves links from notification-secrets.json over once, then deletes that file', () => {
    // what older versions wrote: { version, encrypted, items } with the box's encryption
    const box = fakeBox()
    const URL2 = URL1.replace('123456789012345678', '223456789012345678')
    writeFileSync(join(dir, 'notification-secrets.json'), JSON.stringify({ version: 1, encrypted: true, items: { wh_aaaa1111: box.encrypt(URL1), wh_bbbb2222: box.encrypt(URL2) } }))
    const s = new NotifyStore(dir, box)
    expect(s.webhookUrl('wh_aaaa1111')).toBe(URL1)
    expect(s.webhookUrl('wh_bbbb2222')).toBe(URL2)
    expect(existsSync(join(dir, 'notification-secrets.json'))).toBe(false)
    const text = readFileSync(join(dir, 'secrets.json'), 'utf-8')
    expect(text).not.toContain('abcdefghijklmnop')
    expect(Object.keys(JSON.parse(text)).sort()).toEqual(['notify/webhook/wh_aaaa1111', 'notify/webhook/wh_bbbb2222'])
    // a second start reads the new store only
    expect(new NotifyStore(dir, box).allWebhookUrls().sort()).toEqual([URL1, URL2].sort())
  })

  it('a plain-text old file moves too, and a link this machine cannot decrypt is dropped', () => {
    writeFileSync(join(dir, 'notification-secrets.json'), JSON.stringify({ encrypted: false, items: { wh_plain001: URL1 } }))
    expect(new NotifyStore(dir, fakeBox()).webhookUrl('wh_plain001')).toBe(URL1)
    writeFileSync(join(dir, 'notification-secrets.json'), JSON.stringify({ encrypted: true, items: { wh_abcdef12: 'garbage' } }))
    const broken: SecretBox = { ...fakeBox(), decrypt: () => { throw new Error('cannot decrypt') } }
    const s = new NotifyStore(dir, broken)
    expect(s.webhookUrl('wh_abcdef12')).toBeUndefined()
    expect(existsSync(join(dir, 'notification-secrets.json'))).toBe(false)
    // the one moved before is still there (and readable with the real box)
    expect(new NotifyStore(dir, fakeBox()).webhookUrl('wh_plain001')).toBe(URL1)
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

  it('a join code a moment after "is up" fills in that alert instead of adding a second one', () => {
    vi.useFakeTimers()
    const s = new NotifyStore(dir, null)
    const up = (at: number, joinCode?: string, profileId = 's-1') => ({ at, event: { gameId: 'valheim', profileId, kind: 'server-ready' as const, ...(joinCode ? { joinCode } : {}) }, title: 'GH is up', body: joinCode ? `Join code: ${joinCode}.` : 'Friends can join now.', tone: 'success' as const })
    const a = s.add(up(1000))
    s.markRead()
    const b = s.add(up(4000, '123456'))
    expect(b.id).toBe(a.id)
    expect(s.list().map(h => h.body)).toEqual(['Join code: 123456.'])
    expect(s.unread()).toBe(1)
    // another server, a code-only alert with nothing to fill in, or much later: a new line
    s.add(up(5000, undefined, 's-2'))
    s.add(up(6000, '999999'))
    expect(s.list()).toHaveLength(3)
    expect(fillsIn(up(0), up(FILL_IN_MS + 1, '1'))).toBe(false)
    expect(fillsIn(up(0), up(FILL_IN_MS, '1'))).toBe(true)
    expect(fillsIn(up(0, '1'), up(10, '2'))).toBe(false)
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
