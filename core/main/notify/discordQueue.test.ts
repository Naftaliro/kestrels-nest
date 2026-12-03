// The Discord queue against a fake post function (never the network): batching, rate limits,
// retries with backoff, Discord's 429 and links that are gone.

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { DiscordQueue, backoffMs, classify, resultMessage, type PostResult } from './discordQueue'
import type { AlertEvent } from '../../../shared/notify/events'

const URL1 = 'https://discord.com/api/webhooks/123456789012345678/abcdefghijklmnopqrstuvwxyz0123456789ABCDEFGHIJ'
const URL2 = 'https://discord.com/api/webhooks/223456789012345678/bbcdefghijklmnopqrstuvwxyz0123456789ABCDEFGHIJ'
const T = { id: 'wh_one', url: URL1 }

const ev = (kind: AlertEvent['kind'], extra: Record<string, unknown> = {}): AlertEvent => ({ gameId: 'pz', profileId: 'p1', serverName: 'Friday', kind, ...extra } as AlertEvent)
const joined = (player: string, online: number) => ev('player-joined', { player, online })

interface Call { url: string; body: { username: string; embeds: Array<{ description: string; color: number }>; allowed_mentions: unknown } }

function setup(answers: Array<PostResult | Error> = [], opts = {}) {
  const calls: Call[] = []
  const results: Array<[string, boolean, string | undefined]> = []
  const post = vi.fn(async (url: string, body: string) => {
    calls.push({ url, body: JSON.parse(body) })
    const a = answers.shift() ?? { status: 204 }
    if (a instanceof Error) throw a
    return a
  })
  const q = new DiscordQueue({ post, username: 'GameHub', gameName: () => 'Project Zomboid', onResult: (id, ok, m) => results.push([id, ok, m]), random: () => 0.5 }, opts)
  return { q, post, calls, results }
}

// lets the fake post's promise settle
const settle = async () => { for (let i = 0; i < 5; i++) await Promise.resolve() }

beforeEach(() => { vi.useFakeTimers(); vi.setSystemTime(new Date('2026-12-03T12:00:00Z')) })
afterEach(() => { vi.useRealTimers() })

describe('backoff and answers', () => {
  it('doubles from the base up to the cap, with jitter', () => {
    const o = { baseBackoffMs: 2000, maxBackoffMs: 60_000 }
    expect(backoffMs(1, o, () => 0.5)).toBe(2000)
    expect(backoffMs(2, o, () => 0.5)).toBe(4000)
    expect(backoffMs(3, o, () => 0.5)).toBe(8000)
    expect(backoffMs(10, o, () => 0.5)).toBe(60_000)
    expect(backoffMs(1, o, () => 0)).toBe(1600)
    expect(backoffMs(1, o, () => 1)).toBe(2400)
  })
  it('knows what Discord meant', () => {
    expect(classify({ status: 204 })).toBe('ok')
    expect(classify({ status: 429 })).toBe('slow-down')
    expect(classify({ status: 0 })).toBe('retry')
    expect(classify({ status: 502 })).toBe('retry')
    expect(classify({ status: 404 })).toBe('gone')
    expect(classify({ status: 401 })).toBe('gone')
    expect(classify({ status: 400 })).toBe('rejected')
    expect(resultMessage({ status: 404 })).toMatch(/no longer exists/)
    expect(resultMessage({ status: 0 })).toMatch(/online/)
    expect(resultMessage({ status: 204 })).toBeUndefined()
  })
})

describe('the Discord queue', () => {
  it('posts a status alert right away', async () => {
    const { q, calls, results } = setup()
    q.enqueue(T, ev('server-ready', { address: '1.2.3.4:16261' }))
    await settle()
    expect(calls).toHaveLength(1)
    expect(calls[0].url).toBe(URL1)
    expect(calls[0].body.username).toBe('GameHub')
    expect(calls[0].body.allowed_mentions).toEqual({ parse: [] })
    expect(calls[0].body.embeds[0].description).toContain('is online')
    expect(results).toEqual([['wh_one', true, undefined]])
  })

  it('batches a burst of joins and leaves into one message per server', async () => {
    const { q, calls } = setup()
    q.enqueue(T, joined('alice', 1))
    q.enqueue(T, joined('bob', 2))
    vi.advanceTimersByTime(3000)
    q.enqueue(T, joined('carol', 3))
    q.enqueue(T, ev('player-left', { player: 'alice', online: 2 }))
    // another server's joins are their own batch
    q.enqueue(T, { ...joined('zed', 1), profileId: 'p2', serverName: 'Other' })
    await settle()
    expect(calls).toHaveLength(0)
    expect(q.pendingCount('wh_one')).toBe(5)
    // the first server's batch closes 8 s after its first join, the other's 8 s after its own
    vi.advanceTimersByTime(5000)
    await settle()
    expect(calls).toHaveLength(1)
    vi.advanceTimersByTime(3000)
    await settle()
    expect(calls).toHaveLength(2)
    expect(calls[0].body.embeds[0].description).toBe('**Friday**\n➡️ bob, carol joined\n⬅️ alice left\n2 players online')
    expect(calls[1].body.embeds[0].description).toBe('➡️ zed joined (1 player online)')
  })

  it("closes a server's player batch when something else about it happens, keeping the order", async () => {
    const { q, calls } = setup()
    q.enqueue(T, joined('alice', 1))
    q.enqueue(T, ev('server-crashed', { how: 'restarting' }))
    await settle()
    // one post, the join first
    expect(calls).toHaveLength(1)
    const d = calls[0].body.embeds.map(e => e.description)
    expect(d).toEqual(['➡️ alice joined (1 player online)', '💥 **Friday** crashed, restarting it...'])
    expect(q.isIdle()).toBe(true)
  })

  it('keeps a gap between posts and puts up to 10 waiting alerts in one post', async () => {
    const { q, calls } = setup()
    for (let i = 0; i < 13; i++) q.enqueue(T, ev('server-restarting', { minutes: i + 1 }))
    await settle()
    expect(calls).toHaveLength(1)
    expect(calls[0].body.embeds).toHaveLength(1)
    vi.advanceTimersByTime(1199)
    await settle()
    expect(calls).toHaveLength(1)
    vi.advanceTimersByTime(1)
    await settle()
    expect(calls).toHaveLength(2)
    expect(calls[1].body.embeds).toHaveLength(10)
    vi.advanceTimersByTime(1200)
    await settle()
    expect(calls[2].body.embeds).toHaveLength(2)
    expect(q.isIdle()).toBe(true)
  })

  it('posts at most perMinute times a minute', async () => {
    const { q, calls } = setup([], { perMinute: 3, minGapMs: 100 })
    for (let i = 0; i < 5; i++) {
      q.enqueue(T, ev('server-stopped'))
      await settle()
      vi.advanceTimersByTime(100)
      await settle()
    }
    expect(calls).toHaveLength(3)
    vi.advanceTimersByTime(60_000)
    await settle()
    expect(calls).toHaveLength(4)
    expect(calls[3].body.embeds).toHaveLength(2)
  })

  it("waits as long as Discord's 429 says, then sends the same message", async () => {
    const { q, calls } = setup([{ status: 429, retryAfterMs: 7000 }])
    q.enqueue(T, ev('server-stopped'))
    await settle()
    expect(calls).toHaveLength(1)
    vi.advanceTimersByTime(6999)
    await settle()
    expect(calls).toHaveLength(1)
    vi.advanceTimersByTime(1)
    await settle()
    expect(calls).toHaveLength(2)
    expect(calls[1].body).toEqual(calls[0].body)
  })

  it('retries network trouble and 5xx with growing waits, then gives up and says why', async () => {
    const { q, calls, results } = setup([new Error('ECONNRESET'), { status: 502 }, { status: 0 }, { status: 503 }, { status: 500 }, { status: 0 }], { maxRetries: 5 })
    q.enqueue(T, ev('server-crashed'))
    await settle()
    const waits = [2000, 4000, 8000, 16000, 32000]
    for (const w of waits) {
      vi.advanceTimersByTime(w - 1)
      await settle()
      const before = calls.length
      vi.advanceTimersByTime(1)
      await settle()
      expect(calls.length).toBe(before + 1)
    }
    expect(calls).toHaveLength(6)
    expect(results.at(-1)).toEqual(['wh_one', false, "Couldn't reach Discord. Is this computer online?"])
    // given up: nothing more for that alert
    vi.advanceTimersByTime(120_000)
    await settle()
    expect(calls).toHaveLength(6)
    expect(q.isIdle()).toBe(true)
  })

  it('a retry that works carries on normally', async () => {
    const { q, calls, results } = setup([{ status: 502 }, { status: 204 }])
    q.enqueue(T, ev('server-crashed'))
    await settle()
    vi.advanceTimersByTime(2000)
    await settle()
    expect(calls).toHaveLength(2)
    expect(results.at(-1)).toEqual(['wh_one', true, undefined])
  })

  it('stops posting to a link Discord says is gone, until the link is replaced', async () => {
    const { q, calls, results } = setup([{ status: 404 }])
    q.enqueue(T, ev('server-ready'))
    await settle()
    expect(results.at(-1)?.[2]).toMatch(/no longer exists/)
    expect(q.isGone('wh_one')).toBe(true)
    q.enqueue(T, ev('server-stopped'))
    q.enqueue(T, joined('a', 1))
    vi.advanceTimersByTime(60_000)
    await settle()
    expect(calls).toHaveLength(1)
    // a new link for the same target starts clean
    q.enqueue({ id: 'wh_one', url: URL2 }, ev('server-stopped'))
    await settle()
    expect(calls).toHaveLength(2)
    expect(calls[1].url).toBe(URL2)
  })

  it("doesn't retry a message Discord refused (400)", async () => {
    const { q, calls, results } = setup([{ status: 400 }])
    q.enqueue(T, ev('server-ready'))
    await settle()
    vi.advanceTimersByTime(60_000)
    await settle()
    expect(calls).toHaveLength(1)
    expect(results.at(-1)).toEqual(['wh_one', false, "Discord didn't take the message (400)."])
    expect(q.isGone('wh_one')).toBe(false)
  })

  it('keeps each webhook separate', async () => {
    const { q, calls } = setup([{ status: 404 }])
    q.enqueue(T, ev('server-ready'))
    q.enqueue({ id: 'wh_two', url: URL2 }, ev('server-ready'))
    await settle()
    expect(calls.map(c => c.url)).toEqual([URL1, URL2])
    q.enqueue({ id: 'wh_two', url: URL2 }, ev('server-stopped'))
    vi.advanceTimersByTime(1200)
    await settle()
    expect(calls).toHaveLength(3)
  })

  it('drops the oldest when too much is waiting', async () => {
    const { q } = setup([{ status: 429, retryAfterMs: 600_000 }], { maxQueue: 5 })
    for (let i = 0; i < 20; i++) q.enqueue(T, ev('server-restarting', { minutes: i }))
    await settle()
    expect(q.pendingCount('wh_one')).toBe(5)
  })

  it('flush sends what is waiting (batches too) and resolves when done', async () => {
    const { q, calls } = setup()
    q.enqueue(T, joined('alice', 1))
    const done = vi.fn()
    void q.flush(5000).then(done)
    await settle()
    expect(calls).toHaveLength(1)
    expect(done).toHaveBeenCalled()
  })

  it('a removed webhook gets nothing more', async () => {
    const { q, calls } = setup()
    q.enqueue(T, joined('alice', 1))
    q.drop('wh_one')
    vi.advanceTimersByTime(60_000)
    await settle()
    expect(calls).toHaveLength(0)
  })
})
