// "Open my servers' ports on my router while they run" (UPnP): opt-in, one app-wide setting
// (CoreSettings.routerPorts). While a server runs, its public ports (PortSpec.public; never a
// local-only one such as Palworld's REST API or DST's shard link) are forwarded to this PC.
// Each forward has a lease the router ends by itself if the app goes away; it's renewed while
// the server runs, and removed when the server stops (unless another running server uses the
// same port). A server left running when the app quits keeps its forward until the lease ends. A router that can't do it (UPnP off, CGNAT) is reported with the reason,
// and the Server tab says what to do instead (forward by hand, playit.gg, the game's own relay).
// Server starts and stops come from the alert bus, so it works for every game with no game code.

export type Protocol = 'UDP' | 'TCP'
export interface RouterPort { port: number; protocol: Protocol }

export interface GameRouterState {
  state: 'off' | 'idle' | 'opening' | 'open' | 'failed'
  ports: RouterPort[]
  // the address friends use, when the router said it
  externalIp: string | null
  // why it failed, in a sentence, and what kind of failure
  error?: string
  reason?: 'no-router' | 'refused' | 'cgnat' | 'other'
}

export interface RouterPortsDeps {
  enabled(): boolean
  // the server's ports (only public, not local-only ones are forwarded)
  portsOf(gameId: string, profileId: string): Promise<Array<{ port: number; protocol: string; public?: boolean; localOnly?: boolean }>>
  open(port: number, protocol: Protocol, description: string, leaseSeconds: number): Promise<{ externalIp: string | null }>
  close(port: number, protocol: Protocol): Promise<void>
  nameOf(gameId: string): string
  log?(line: string): void
}

export const LEASE_SECONDS = 2 * 3600
export const RENEW_MS = 60 * 60 * 1000

// the public ports, one entry per port and protocol, in a stable order
export function portsToOpen(specs: Array<{ port: number; protocol: string; public?: boolean; localOnly?: boolean }>): RouterPort[] {
  const seen = new Set<string>()
  const out: RouterPort[] = []
  const add = (port: number, protocol: Protocol) => {
    if (!Number.isInteger(port) || port < 1 || port > 65535) return
    const key = `${protocol}:${port}`
    if (seen.has(key)) return
    seen.add(key)
    out.push({ port, protocol })
  }
  for (const p of specs) if (p.public && !p.localOnly) add(p.port, p.protocol.toLowerCase() === 'tcp' ? 'TCP' : 'UDP')
  return out.sort((a, b) => a.port - b.port || a.protocol.localeCompare(b.protocol))
}

export class RouterPorts {
  // the servers running now, "gameId|profileId"
  private running = new Set<string>()
  private states = new Map<string, GameRouterState>()
  private opened = new Map<string, RouterPort[]>()
  private timers = new Map<string, ReturnType<typeof setInterval>>()
  // one change at a time per server
  private chains = new Map<string, Promise<void>>()

  constructor(private deps: RouterPortsDeps) {}

  // what the game's Server tab shows: its running servers together (the worst one wins, so a
  // failure isn't hidden by another server that worked)
  state(gameId: string): GameRouterState {
    if (!this.deps.enabled()) return { state: 'off', ports: [], externalIp: null }
    const mine = [...this.states.entries()].filter(([k]) => k.startsWith(`${gameId}|`)).map(([, v]) => v)
    const rank = { failed: 4, opening: 3, open: 2, idle: 1, off: 0 } as const
    const worst = mine.sort((a, b) => rank[b.state] - rank[a.state])[0]
    if (!worst) return { state: 'idle', ports: [], externalIp: null }
    const ports = worst.state === 'open' ? portsToOpen(mine.filter(m => m.state === 'open').flatMap(m => m.ports.map(p => ({ ...p, public: true })))) : worst.ports
    return { ...worst, ports }
  }

  serverStarted(gameId: string, profileId: string): Promise<void> {
    const key = `${gameId}|${profileId}`
    if (this.running.has(key)) return Promise.resolve()
    this.running.add(key)
    return this.queue(key, () => this.openAll(key))
  }

  serverStopped(gameId: string, profileId: string): Promise<void> {
    const key = `${gameId}|${profileId}`
    if (!this.running.delete(key)) return Promise.resolve()
    return this.queue(key, () => this.closeAll(key))
  }

  // the setting was turned on or off: act on what's running now
  settingChanged(): Promise<void> {
    const jobs = [...this.running].map(k => this.queue(k, () => this.deps.enabled() ? this.openAll(k) : this.closeAll(k)))
    return Promise.all(jobs).then(() => undefined)
  }

  private queue(key: string, job: () => Promise<void>): Promise<void> {
    const next = (this.chains.get(key) || Promise.resolve()).then(job, job)
    this.chains.set(key, next.catch(() => undefined))
    return next
  }

  private async openAll(key: string): Promise<void> {
    if (!this.deps.enabled() || this.opened.has(key)) return
    const [gameId, profileId] = key.split('|')
    let ports: RouterPort[]
    try { ports = portsToOpen(await this.deps.portsOf(gameId, profileId)) } catch (e) {
      this.states.set(key, { state: 'failed', ports: [], externalIp: null, error: e instanceof Error ? e.message : String(e), reason: 'other' })
      return
    }
    if (!ports.length) { this.states.set(key, { state: 'idle', ports: [], externalIp: null }); return }
    this.states.set(key, { state: 'opening', ports, externalIp: null })
    const done: RouterPort[] = []
    let externalIp: string | null = null
    for (const p of ports) {
      try {
        const r = await this.deps.open(p.port, p.protocol, `${this.deps.nameOf(gameId)} server`, LEASE_SECONDS)
        externalIp = r.externalIp ?? externalIp
        done.push(p)
      } catch (e) {
        // undo the half that worked: a half-open server only confuses people
        for (const d of done) await this.deps.close(d.port, d.protocol).catch(() => undefined)
        const reason = (e as { reason?: GameRouterState['reason'] }).reason || 'other'
        this.states.set(key, { state: 'failed', ports, externalIp: null, error: e instanceof Error ? e.message : String(e), reason })
        this.deps.log?.(`Router ports for ${gameId}: ${e instanceof Error ? e.message : e}`)
        return
      }
    }
    this.opened.set(key, ports)
    this.states.set(key, { state: 'open', ports, externalIp })
    this.deps.log?.(`Router ports for ${gameId} open: ${ports.map(p => `${p.port}/${p.protocol}`).join(', ')}`)
    const t = setInterval(() => { void this.queue(key, () => this.renew(key)) }, RENEW_MS)
    ;(t as { unref?: () => void }).unref?.()
    this.timers.set(key, t)
  }

  private async renew(key: string): Promise<void> {
    const ports = this.opened.get(key)
    if (!ports || !this.deps.enabled()) return
    const gameId = key.split('|')[0]
    for (const p of ports) {
      await this.deps.open(p.port, p.protocol, `${this.deps.nameOf(gameId)} server`, LEASE_SECONDS).catch(e => {
        this.deps.log?.(`Router ports for ${gameId}: renewing ${p.port}/${p.protocol} failed: ${e instanceof Error ? e.message : e}`)
      })
    }
  }

  private async closeAll(key: string): Promise<void> {
    const t = this.timers.get(key)
    if (t) clearInterval(t)
    this.timers.delete(key)
    const ports = this.opened.get(key) || []
    this.opened.delete(key)
    // a port another running server still uses stays open
    const inUse = new Set([...this.opened.values()].flat().map(p => `${p.protocol}:${p.port}`))
    for (const p of ports) if (!inUse.has(`${p.protocol}:${p.port}`)) await this.deps.close(p.port, p.protocol).catch(() => undefined)
    this.states.delete(key)
  }
}
