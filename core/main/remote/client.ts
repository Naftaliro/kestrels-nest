// The desktop app as a client of headless hosts (docs/HEADLESS.md section 6): adding a host
// (its address, the certificate to check, a pairing code), asking a host whether it still
// knows this PC, and removing it again. The HTTP goes through a ClientTransport: in the app
// Electron's net in the host's own pinned session (clientElectron.ts), in the tests Node
// against a real RemoteServer. Nothing here sends the device key anywhere but to its host
// through that host's pinned session, and nothing hands it to the window. No Electron.

import { HOST_ID, isLoopbackHost, normalizeFingerprint, originOf, parseHostAddress, parseOrigin, partitionFor,
  type InspectResult, type OpenResult, type PairInput, type PairResult, type RemoteHostView, type RemoteScheme, type RemoteStatus } from '../../../shared/remote/client'
import { viewOf, type RemoteHost, type RemoteHostStore } from './hostStore'
import { BRAND } from '../../../shared/brand'
import { errorText } from '../../../shared/errorText'

// A session to talk to a host through: its partition, the origin, and the one certificate it
// accepts there (null: plain http on this computer)
export interface HostRef { partition: string; origin: string; fingerprint: string | null }

export type HttpOutcome =
  | { kind: 'response'; status: number; body: Record<string, unknown> | null; token?: string }
  | { kind: 'cert-changed'; seen: string | null }
  | { kind: 'offline'; detail: string }

export type PeekResult = { ok: true; fingerprint: string } | { ok: false; kind: 'offline' | 'not-found' | 'not-tls' | 'timeout'; detail: string }

export interface ClientTransport {
  // One request through the host's session. token: this PC's device key, sent as the host's
  // cookie (null: none). The device cookie the answer sets (pairing) comes back as token
  request(ref: HostRef, r: { method: 'GET' | 'POST'; path: string; body?: unknown; token: string | null; timeoutMs: number }): Promise<HttpOutcome>
  // The certificate an https address shows, without trusting it and without sending anything
  peekCertificate(a: { host: string; port: number }, timeoutMs: number): Promise<PeekResult>
  // drops a session's cookies and connections (a pairing's scratch session, a removed host)
  forget(partition: string): Promise<void>
}

export interface StatusInfo { status: RemoteStatus; seenFingerprint?: string; message?: string; checkedAt?: number }

export interface ClientOptions {
  // this PC's name on hosts it pairs with
  deviceName(): string
  isOpen(id: string): boolean
  // the list or a status changed (the window refreshes)
  onChange(): void
  now?(): number
}

const PROBE_MS = 5_000
const PAIR_MS = 10_000
const BYE_MS = 3_000

const DEVICE_ID = /^d_[0-9a-f]{12}$/

function serverMessage(body: Record<string, unknown> | null): string {
  const e = body && typeof body.error === 'string' ? body.error : ''
  // plain text from the host, shown as text; kept short
  return e.replace(/\s+/g, ' ').trim().slice(0, 300)
}

const NAME_PROBLEM = (host: string) => `The host doesn't answer to the name "${host}". Use one of the addresses it printed when it started, or start it with --allow-host ${host}.`

export function hostRef(h: RemoteHost): HostRef {
  return { partition: partitionFor(h.id, h.fingerprint), origin: h.origin, fingerprint: h.fingerprint }
}

export function openProblem(h: { name: string; origin: string }, s: StatusInfo): string {
  switch (s.status) {
    case 'offline': return `${h.name} didn't answer. Check that it's running (kestrels-nest --headless) and that this PC can reach ${h.origin}.`
    case 'removed': return `${h.name} doesn't know this PC any more (it was removed there, or not used for 90 days). Pair it again in Settings.`
    case 'cert-changed': return `${h.name} showed a different certificate than the one you checked when pairing. That happens when the host makes a new one, but it can also mean someone is in between. Check the fingerprint the host prints and pair again in Settings.`
    case 'busy': return `${h.name} is making this PC wait after too many tries. Try again in a few minutes.`
    default: return s.message || `${h.name} can't be opened right now.`
  }
}

export class RemoteClient {
  private statuses = new Map<string, StatusInfo>()
  private probing = new Map<string, Promise<StatusInfo>>()
  private now: () => number

  constructor(private store: RemoteHostStore, private t: ClientTransport, private o: ClientOptions) {
    this.now = o.now ?? Date.now
  }

  views(): RemoteHostView[] {
    return this.store.list().map(h => viewOf(h, this.statuses.get(h.id) ?? { status: 'checking' }, this.o.isOpen(h.id)))
  }

  view(id: string): RemoteHostView | null {
    return this.views().find(v => v.id === id) ?? null
  }

  status(id: string): StatusInfo {
    return this.statuses.get(id) ?? { status: 'checking' }
  }

  // the host's window found out something (revoked, certificate) before a check did
  markStatus(id: string, s: StatusInfo): void {
    if (!this.store.get(id)) return
    this.statuses.set(id, { ...s, checkedAt: this.now() })
    this.o.onChange()
  }

  // ── adding a host ─────────────────────────────────────────────────────────

  // What's at that address: the certificate to check (https), and that it's a headless
  // Kestrel's Nest at all. Sends nothing secret: a TLS hello, then one request without a key
  async inspect(address: unknown): Promise<InspectResult | { ok: false; error: string }> {
    const parsed = parseHostAddress(address)
    if (!parsed.ok) return parsed
    const a = parsed.address
    const loopback = isLoopbackHost(a.host)
    // nothing typed: https, and on this computer plain http too (headless without --lan)
    const schemes: RemoteScheme[] = a.scheme ? [a.scheme] : loopback ? ['https', 'http'] : ['https']
    let last = 'Nothing answered at that address.'
    for (const scheme of schemes) {
      let fingerprint: string | null = null
      if (scheme === 'https') {
        const peek = await this.t.peekCertificate(a, PROBE_MS)
        if (!peek.ok) {
          last = peek.kind === 'not-found' ? `"${a.host}" wasn't found on the network. Check the name, or use the host's IP address.`
            : peek.kind === 'not-tls' ? (loopback ? 'Something answered, but not over https.' : 'Something answered, but not over https. A host on the network has to be started with --lan.')
            : peek.kind === 'timeout' ? `No answer from ${a.host}:${a.port}. Is the host running, and is the port open in its firewall?`
            : `Nothing answered at ${a.host}:${a.port}. Is the host running (kestrels-nest --headless${loopback ? '' : ' --lan'})?`
          if (peek.kind === 'not-tls' && schemes.length > 1) continue
          return { ok: false, error: last }
        }
        fingerprint = normalizeFingerprint(peek.fingerprint)
        if (!fingerprint) return { ok: false, error: 'The host\'s certificate couldn\'t be read.' }
      }
      const origin = originOf(a, scheme)
      const ref: HostRef = { partition: `kn-remote-probe-${fingerprint ? fingerprint.replace(/:/g, '').slice(0, 16).toLowerCase() : 'http'}`, origin, fingerprint }
      const r = await this.t.request(ref, { method: 'GET', path: '/api/session', token: null, timeoutMs: PROBE_MS })
      if (r.kind === 'cert-changed') return { ok: false, error: 'The host\'s certificate changed while checking it. Try again.' }
      if (r.kind === 'offline') { last = `Nothing answered at ${origin}.`; continue }
      if (r.status === 421) return { ok: false, error: NAME_PROBLEM(a.host) }
      if (r.status === 429) return { ok: false, error: 'The host is making this PC wait after too many tries. Try again in a few minutes.' }
      // a headless host answers a stranger with 401 and its own JSON
      if (!((r.status === 401 || r.status === 200) && r.body && typeof r.body.ok === 'boolean')) {
        return { ok: false, error: `Something answered at ${origin}, but it isn't ${BRAND.name} running headless (kestrels-nest --headless).` }
      }
      const existing = this.store.byOrigin(origin)
      return {
        ok: true,
        origin,
        https: scheme === 'https',
        fingerprint,
        suggestedName: existing?.name ?? (loopback ? 'This computer' : a.host),
        ...(existing ? { existingId: existing.id } : {}),
      }
    }
    return { ok: false, error: last }
  }

  // Trades a pairing code for this PC's device key, through a scratch session that accepts only
  // the certificate the user was shown. The key goes straight into the encrypted store
  async pair(input: PairInput): Promise<PairResult> {
    const fail = (reason: Extract<PairResult, { ok: false }>['reason'], error: string): PairResult => ({ ok: false, reason, error })
    if (!input || typeof input !== 'object') return fail('problem', 'Nothing to pair with.')
    const o = parseOrigin(input.origin)
    if (!o) return fail('problem', 'That address isn\'t usable.')
    const fingerprint = o.scheme === 'https' ? normalizeFingerprint(input.fingerprint) : null
    if (o.scheme === 'https' && !fingerprint) return fail('problem', 'The host\'s certificate wasn\'t checked. Start again.')
    const code = typeof input.code === 'string' ? input.code.trim().slice(0, 32) : ''
    if (!code) return fail('wrong-code', 'Type the pairing code the host shows.')
    const replace = typeof input.replaceId === 'string' && input.replaceId ? this.store.get(input.replaceId) : undefined
    if (input.replaceId && !replace) return fail('problem', 'That host isn\'t in the list any more.')
    const clash = this.store.byOrigin(input.origin)
    if (clash && clash.id !== replace?.id) return fail('problem', `That address is already in the list as "${clash.name}". Use "Pair again" there.`)
    const deviceName = (typeof input.deviceName === 'string' && input.deviceName.trim() ? input.deviceName : this.o.deviceName()).trim().slice(0, 40)

    const scratch: HostRef = { partition: `kn-remote-pair-${Math.random().toString(16).slice(2, 10)}`, origin: input.origin, fingerprint }
    let r: HttpOutcome
    try {
      r = await this.t.request(scratch, { method: 'POST', path: '/api/pair', body: { code, name: deviceName }, token: null, timeoutMs: PAIR_MS })
    } finally {
      void this.t.forget(scratch.partition).catch(() => undefined)
    }
    if (r.kind === 'cert-changed') return fail('cert-changed', 'The host showed a different certificate than the one on screen, so nothing was sent. Start again and compare the fingerprint with the one the host prints.')
    if (r.kind === 'offline') return fail('offline', 'The host didn\'t answer. Is it still running?')
    const msg = serverMessage(r.body)
    if (r.status === 429) return fail('locked', msg || 'Too many wrong codes. The host makes everyone wait 15 minutes; try again after that.')
    if (r.status === 403) {
      if (/isn't right/i.test(msg) || !msg) return fail('wrong-code', 'That code isn\'t right. Check it on the host and type it again. After a few wrong tries the host makes everyone wait 15 minutes.')
      // expired, used up, none made, too many devices: the host's own words say what to do
      return fail('no-code', msg)
    }
    if (r.status === 421) return fail('problem', NAME_PROBLEM(o.host))
    if (r.status !== 200 || !r.body || r.body.ok !== true) return fail('problem', msg || `The host answered ${r.status}.`)
    if (!r.token) return fail('problem', 'The host paired this PC but didn\'t hand out a key. Is it a matching version?')

    const device = r.body.device && typeof r.body.device === 'object' ? r.body.device as Record<string, unknown> : {}
    const deviceId = typeof device.id === 'string' && DEVICE_ID.test(device.id) ? device.id : undefined
    let host: RemoteHost
    try {
      host = this.store.save({
        replaceId: replace?.id,
        name: input.name || replace?.name || o.host,
        origin: input.origin,
        fingerprint,
        deviceId,
        deviceName: typeof device.name === 'string' ? device.name : deviceName,
      }, r.token, this.now())
    } catch (e) {
      return fail('problem', errorText(e))
    }
    this.statuses.set(host.id, { status: 'online', checkedAt: this.now() })
    // paired again: the host's old entry for this PC goes (best effort; its key is gone here)
    if (replace?.deviceId && replace.deviceId !== deviceId) {
      void this.t.request(hostRef(host), { method: 'POST', path: '/api/devices/revoke', body: { id: replace.deviceId }, token: r.token, timeoutMs: BYE_MS }).catch(() => undefined)
    }
    if (replace && (replace.fingerprint !== host.fingerprint || replace.origin !== host.origin)) void this.t.forget(hostRef(replace).partition).catch(() => undefined)
    this.o.onChange()
    return { ok: true, host: viewOf(host, this.status(host.id), this.o.isOpen(host.id)) }
  }

  // ── is it there, and does it still know this PC ───────────────────────────

  probe(id: string): Promise<StatusInfo> {
    const running = this.probing.get(id)
    if (running) return running
    const p = this.doProbe(id).then(s => {
      const before = this.statuses.get(id)
      this.statuses.set(id, s)
      if (!before || before.status !== s.status || before.seenFingerprint !== s.seenFingerprint) this.o.onChange()
      return s
    }).finally(() => this.probing.delete(id))
    this.probing.set(id, p)
    return p
  }

  private async doProbe(id: string): Promise<StatusInfo> {
    const h = this.store.get(id)
    const at = this.now()
    if (!h) return { status: 'problem', message: 'Not in the list.', checkedAt: at }
    let token: string | undefined
    try { token = this.store.token(id) } catch {
      return { status: 'problem', message: 'This PC\'s key for that host can\'t be unlocked right now. On Linux, unlock your keyring; if this profile came from another PC, pair again.', checkedAt: at }
    }
    if (!token) return { status: 'removed', message: 'This PC has no key for that host. Pair it again.', checkedAt: at }
    const r = await this.t.request(hostRef(h), { method: 'GET', path: '/api/session', token, timeoutMs: PROBE_MS })
    if (r.kind === 'cert-changed') return { status: 'cert-changed', ...(r.seen ? { seenFingerprint: normalizeFingerprint(r.seen) ?? undefined } : {}), checkedAt: at }
    if (r.kind === 'offline') return { status: 'offline', checkedAt: at }
    if (r.status === 200 && r.body?.ok === true) return { status: 'online', checkedAt: at }
    if (r.status === 401) return { status: 'removed', checkedAt: at }
    if (r.status === 429) return { status: 'busy', checkedAt: at }
    if (r.status === 421) return { status: 'problem', message: NAME_PROBLEM(parseOrigin(h.origin)?.host ?? h.origin), checkedAt: at }
    return { status: 'problem', message: serverMessage(r.body) || `The host answered ${r.status}.`, checkedAt: at }
  }

  async checkAll(): Promise<RemoteHostView[]> {
    await Promise.all(this.store.list().map(h => this.probe(h.id)))
    return this.views()
  }

  // Before a host's window opens: it's there and still knows this PC. The key is for the
  // window's session only (clientElectron.ts), never for the window's page
  async prepareOpen(id: string): Promise<({ ok: true; host: RemoteHost; ref: HostRef; token: string }) | Extract<OpenResult, { ok: false }>> {
    const h = typeof id === 'string' && HOST_ID.test(id) ? this.store.get(id) : undefined
    if (!h) return { ok: false, status: 'problem', error: 'That host isn\'t in the list any more.' }
    const s = await this.probe(id)
    if (s.status !== 'online') return { ok: false, status: s.status, error: openProblem(h, s) }
    let token: string | undefined
    try { token = this.store.token(id) } catch { token = undefined }
    if (!token) return { ok: false, status: 'removed', error: openProblem(h, { status: 'removed' }) }
    return { ok: true, host: h, ref: hostRef(h), token }
  }

  // ── the list ──────────────────────────────────────────────────────────────

  rename(id: string, name: unknown): RemoteHostView[] {
    if (typeof id !== 'string' || !HOST_ID.test(id)) throw new Error('Pick a host.')
    this.store.rename(id, name)
    this.o.onChange()
    return this.views()
  }

  // Off the list, its key deleted, and (when it's reachable and still has the certificate that
  // was checked) the host told to forget this PC
  async remove(id: string): Promise<{ ok: true; toldHost: boolean }> {
    if (typeof id !== 'string' || !HOST_ID.test(id)) throw new Error('Pick a host.')
    const h = this.store.get(id)
    if (!h) return { ok: true, toldHost: false }
    let toldHost = false
    let token: string | undefined
    try { token = this.store.token(id) } catch { token = undefined }
    if (token) {
      const r = await this.t.request(hostRef(h), { method: 'POST', path: '/api/logout', body: {}, token, timeoutMs: BYE_MS }).catch(() => null)
      toldHost = !!r && r.kind === 'response' && r.status === 200
    }
    this.store.remove(id)
    this.statuses.delete(id)
    await this.t.forget(hostRef(h).partition).catch(() => undefined)
    this.o.onChange()
    return { ok: true, toldHost }
  }
}
