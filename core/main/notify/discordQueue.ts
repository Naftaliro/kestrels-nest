// Posting alerts to Discord webhooks, politely: one queue per webhook, players coming and going
// batched into one message per server (a crowd joining is one post, not twenty), at most one
// post every ~1.2 s and 25 a minute per webhook (Discord's limits are about 5 per 2 s and 30 a
// minute per channel), up to 10 embeds per post, Discord's "slow down" (429) obeyed, network
// trouble and Discord hiccups (5xx) retried with growing waits, and a link Discord says is gone
// (401/404) left alone until it's replaced. No Electron here: the post function, the clock and
// the timers are handed in, so all of it is tested without touching the network.
//
// The webhook link is a secret: it's only ever handed to `post`, never logged or put in a
// message.

import type { AlertEvent } from '../../../shared/notify/events'
import { isPlayerAlert } from '../../../shared/notify/events'
import { discordEmbed, playerBurstEmbed, webhookBody, type DiscordEmbed } from '../../../shared/notify/format'
import { errorText } from '../../../shared/errorText'

// status 0: it never got an answer (offline, DNS, timeout)
export interface PostResult { status: number; retryAfterMs?: number; error?: string }
export type PostFn = (url: string, body: string) => Promise<PostResult>

export interface QueueOptions {
  // how long joins/leaves wait for more of the same server before they're posted
  batchMs: number
  minGapMs: number
  perMinute: number
  // tries after the first one, for network trouble and 5xx
  maxRetries: number
  baseBackoffMs: number
  maxBackoffMs: number
  // embeds waiting per webhook; past this the oldest go
  maxQueue: number
}

export const DEFAULT_QUEUE_OPTIONS: QueueOptions = {
  batchMs: 8_000, minGapMs: 1_200, perMinute: 25, maxRetries: 5, baseBackoffMs: 2_000, maxBackoffMs: 60_000, maxQueue: 50,
}

export interface QueueDeps {
  post: PostFn
  username: string
  gameName: (gameId: string) => string
  // each post's outcome per webhook target: the settings keep the last problem to show it
  onResult?: (targetId: string, ok: boolean, message?: string) => void
  now?: () => number
  random?: () => number
  setTimer?: (fn: () => void, ms: number) => unknown
  clearTimer?: (t: unknown) => void
}

// The wait before try number `attempt` (1 = the first retry): doubling from base, capped,
// with +-20% jitter so many webhooks don't all come back at once
export function backoffMs(attempt: number, o: Pick<QueueOptions, 'baseBackoffMs' | 'maxBackoffMs'>, random = Math.random): number {
  const raw = Math.min(o.maxBackoffMs, o.baseBackoffMs * 2 ** Math.max(0, attempt - 1))
  return Math.round(raw * (0.8 + 0.4 * random()))
}

// What a Discord answer means for us
export function classify(r: PostResult): 'ok' | 'slow-down' | 'retry' | 'gone' | 'rejected' {
  if (r.status >= 200 && r.status < 300) return 'ok'
  if (r.status === 429) return 'slow-down'
  if (r.status === 0 || r.status >= 500 || r.status === 408) return 'retry'
  if (r.status === 401 || r.status === 403 || r.status === 404) return 'gone'
  return 'rejected'
}

export function resultMessage(r: PostResult): string | undefined {
  switch (classify(r)) {
    case 'ok': return undefined
    case 'gone': return 'Discord says this webhook no longer exists. Make a new one in Discord and paste it again.'
    case 'slow-down': return 'Discord asked us to slow down. The messages go out a bit later.'
    case 'retry': return r.status === 0 ? "Couldn't reach Discord. Is this computer online?" : `Discord had a problem (${r.status}). Trying again later.`
    default: return `Discord didn't take the message (${r.status}).`
  }
}

type PlayerEvent = Extract<AlertEvent, { kind: 'player-joined' | 'player-left' }>

interface Lane {
  url: string
  pending: DiscordEmbed[]
  // per server: joins and leaves waiting for the batch window to close
  players: Map<string, { events: PlayerEvent[]; timer: unknown }>
  sending: boolean
  timer: unknown
  nextAt: number
  sent: number[]
  attempts: number
  // Discord said the link is gone: nothing more is sent until it's replaced
  gone: boolean
}

export class DiscordQueue {
  private lanes = new Map<string, Lane>()
  private o: QueueOptions
  private now: () => number
  private random: () => number
  private setTimer: (fn: () => void, ms: number) => unknown
  private clearTimer: (t: unknown) => void
  private idle: Array<() => void> = []

  constructor(private deps: QueueDeps, options: Partial<QueueOptions> = {}) {
    this.o = { ...DEFAULT_QUEUE_OPTIONS, ...options }
    this.now = deps.now ?? Date.now
    this.random = deps.random ?? Math.random
    this.setTimer = deps.setTimer ?? ((fn, ms) => setTimeout(fn, ms))
    this.clearTimer = deps.clearTimer ?? (t => clearTimeout(t as ReturnType<typeof setTimeout>))
  }

  private lane(target: { id: string; url: string }): Lane {
    let l = this.lanes.get(target.id)
    // a new link for the same target starts clean (it may be the fix for a gone one)
    if (l && l.url !== target.url) { this.drop(target.id); l = undefined }
    if (!l) {
      l = { url: target.url, pending: [], players: new Map(), sending: false, timer: null, nextAt: 0, sent: [], attempts: 0, gone: false }
      this.lanes.set(target.id, l)
    }
    return l
  }

  // forget a webhook (removed, or its link replaced)
  drop(targetId: string) {
    const l = this.lanes.get(targetId)
    if (!l) return
    if (l.timer) this.clearTimer(l.timer)
    for (const b of l.players.values()) this.clearTimer(b.timer)
    this.lanes.delete(targetId)
  }

  enqueue(target: { id: string; url: string }, e: AlertEvent) {
    const l = this.lane(target)
    if (l.gone) return
    if (isPlayerAlert(e)) {
      const key = `${e.gameId}\u0000${e.profileId ?? ''}`
      let b = l.players.get(key)
      if (!b) {
        b = { events: [], timer: this.setTimer(() => { this.closeBatch(target.id, key); this.pump(target.id) }, this.o.batchMs) }
        l.players.set(key, b)
      }
      b.events.push(e)
      return
    }
    // anything else about that server goes after the joins/leaves that came before it
    const key = `${e.gameId}\u0000${e.profileId ?? ''}`
    if (l.players.has(key)) this.closeBatch(target.id, key)
    this.push(l, discordEmbed(e, this.deps.gameName(e.gameId), this.now()))
    this.pump(target.id)
  }

  private push(l: Lane, embed: DiscordEmbed) {
    l.pending.push(embed)
    if (l.pending.length > this.o.maxQueue) l.pending.splice(0, l.pending.length - this.o.maxQueue)
  }

  private closeBatch(targetId: string, key: string) {
    const l = this.lanes.get(targetId)
    const b = l?.players.get(key)
    if (!l || !b) return
    this.clearTimer(b.timer)
    l.players.delete(key)
    if (b.events.length) this.push(l, playerBurstEmbed(b.events, this.deps.gameName(b.events[0].gameId), this.now()))
  }

  // how long until this lane may post again (0: now)
  private waitFor(l: Lane): number {
    const now = this.now()
    l.sent = l.sent.filter(t => now - t < 60_000)
    const byRate = l.sent.length >= this.o.perMinute ? l.sent[0] + 60_000 - now : 0
    return Math.max(0, l.nextAt - now, byRate)
  }

  private pump(targetId: string) {
    const l = this.lanes.get(targetId)
    if (!l || l.sending || l.timer || l.gone) { this.checkIdle(); return }
    if (!l.pending.length) { this.checkIdle(); return }
    const wait = this.waitFor(l)
    if (wait > 0) {
      l.timer = this.setTimer(() => { l.timer = null; this.pump(targetId) }, wait)
      return
    }
    void this.send(targetId, l)
  }

  private async send(targetId: string, l: Lane) {
    const batch = l.pending.splice(0, 10)
    l.sending = true
    let r: PostResult
    try { r = await this.deps.post(l.url, webhookBody(batch, this.deps.username)) } catch (e) { r = { status: 0, error: errorText(e) } }
    l.sending = false
    // the target was removed or its link replaced while this was out
    if (this.lanes.get(targetId) !== l) { this.checkIdle(); return }
    const now = this.now()
    const kind = classify(r)
    if (kind === 'ok') {
      l.sent.push(now)
      l.attempts = 0
      l.nextAt = now + this.o.minGapMs
      this.deps.onResult?.(targetId, true)
    } else if (kind === 'slow-down') {
      l.pending.unshift(...batch)
      if (l.pending.length > this.o.maxQueue) l.pending.splice(0, l.pending.length - this.o.maxQueue)
      l.attempts++
      l.nextAt = now + Math.max(r.retryAfterMs ?? 0, this.o.minGapMs)
      if (l.attempts > this.o.maxRetries * 2) { l.pending.splice(0, batch.length); l.attempts = 0; this.deps.onResult?.(targetId, false, resultMessage(r)) }
    } else if (kind === 'retry') {
      l.attempts++
      if (l.attempts > this.o.maxRetries) {
        l.attempts = 0
        l.nextAt = now + this.o.minGapMs
        this.deps.onResult?.(targetId, false, resultMessage(r))
      } else {
        l.pending.unshift(...batch)
        l.nextAt = now + backoffMs(l.attempts, this.o, this.random)
      }
    } else {
      l.attempts = 0
      l.nextAt = now + this.o.minGapMs
      if (kind === 'gone') {
        l.gone = true
        l.pending = []
        for (const b of l.players.values()) this.clearTimer(b.timer)
        l.players.clear()
      }
      this.deps.onResult?.(targetId, false, resultMessage(r))
    }
    this.pump(targetId)
  }

  // Posts everything waiting right away (batches closed), within the rate limits. Resolves
  // when nothing is waiting or `ms` is up (the app is quitting)
  flush(ms = 5_000): Promise<void> {
    for (const [id, l] of this.lanes) {
      for (const key of [...l.players.keys()]) this.closeBatch(id, key)
      this.pump(id)
    }
    if (this.isIdle()) return Promise.resolve()
    return new Promise(resolve => {
      const t = this.setTimer(() => resolve(), ms)
      this.idle.push(() => { this.clearTimer(t); resolve() })
    })
  }

  isIdle(): boolean {
    for (const l of this.lanes.values()) if (!l.gone && (l.sending || l.pending.length || l.players.size)) return false
    return true
  }

  private checkIdle() {
    if (!this.idle.length || !this.isIdle()) return
    const waiting = this.idle
    this.idle = []
    for (const fn of waiting) fn()
  }

  // for diagnostics and tests
  pendingCount(targetId: string): number {
    const l = this.lanes.get(targetId)
    if (!l) return 0
    return l.pending.length + [...l.players.values()].reduce((n, b) => n + b.events.length, 0)
  }
  isGone(targetId: string): boolean { return !!this.lanes.get(targetId)?.gone }
}
