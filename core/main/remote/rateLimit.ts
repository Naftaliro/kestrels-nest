// Failures counted per key (an IP address, or "everyone") in a sliding window; too many and the
// key is locked out for a while. Used for pairing codes and for bad device tokens. No Electron.

export interface LimitOptions {
  // this many failures inside windowMs...
  max: number
  windowMs: number
  // ...lock the key for this long
  lockMs: number
}

export class FailureLimiter {
  private fails = new Map<string, number[]>()
  private locked = new Map<string, number>()

  constructor(private opts: LimitOptions, private now: () => number = Date.now) {}

  // ms until the key may try again, 0 when it may now
  blockedFor(key: string): number {
    const until = this.locked.get(key)
    if (!until) return 0
    const left = until - this.now()
    if (left > 0) return left
    this.locked.delete(key)
    this.fails.delete(key)
    return 0
  }

  // one more failure; true when that locked the key
  fail(key: string): boolean {
    const t = this.now()
    const list = (this.fails.get(key) || []).filter(x => t - x < this.opts.windowMs)
    list.push(t)
    this.fails.set(key, list)
    if (list.length >= this.opts.max) {
      this.locked.set(key, t + this.opts.lockMs)
      return true
    }
    // memory stays bounded however many addresses try
    if (this.fails.size > 10_000) this.prune(t)
    return false
  }

  reset(key: string): void {
    this.fails.delete(key)
    this.locked.delete(key)
  }

  private prune(t: number) {
    for (const [k, list] of this.fails) if (!list.some(x => t - x < this.opts.windowMs)) this.fails.delete(k)
    for (const [k, until] of this.locked) if (until <= t) this.locked.delete(k)
  }
}
