// A small client for a game server's JSON admin API over HTTP (Palworld's REST API today;
// others later): injected fetch, Basic or Bearer auth, a timeout, only local addresses unless
// allowed (these APIs are plain http), and every failure turned into a plain message per
// endpoint and status, plus messages for tell-tale error bodies. Lifted from
// games/palworld/shared/restApi.ts (docs/PALWORLD.md section 12).
//
// Pure: no Node, Electron or DOM (btoa and TextEncoder are in Node and browsers alike).

/** The part of fetch this needs. globalThis.fetch fits. */
export type FetchLike = (url: string, init: { method: string; headers: Record<string, string>; body?: string; signal?: AbortSignal }) => Promise<{ status: number; text(): Promise<string> }>

export type AdminErrorKind = 'offline' | 'timeout' | 'auth' | 'bad-request' | 'not-found' | 'server-error' | 'bad-response' | 'not-allowed'

export class AdminApiError extends Error {
  readonly kind: AdminErrorKind
  readonly status?: number
  /** What the server or the network said, for "Details" and diagnostics. */
  readonly detail?: string

  /** `message` is for people: what happened and what to do. */
  constructor(kind: AdminErrorKind, message: string, status?: number, detail?: string) {
    super(message)
    this.name = 'AdminApiError'
    this.kind = kind
    this.status = status
    this.detail = detail
  }
}

export interface JsonAdminClientOptions {
  baseUrl: string
  auth?: { user: string; password: string } | { bearer: string }
  fetch: FetchLike
  timeoutMs?: number
  /** Plain messages per HTTP status, per endpoint ("kick:400" or just "400"). */
  messages?: Record<string, string>
  /** Plain messages for error bodies that contain these strings (checked before the status ones). */
  bodyMessages?: Record<string, string>
  /** Only talk to loopback / private addresses (the default): admin APIs are plain http. */
  allowPublicHost?: boolean
}

export interface JsonAdminClient {
  get<T>(path: string): Promise<T>
  post<T = void>(path: string, body?: Record<string, unknown>): Promise<T>
}

export const DEFAULT_ADMIN_MESSAGES: Record<string, string> = {
  '400': 'The server didn\'t accept that request.',
  '401': 'The server turned down the app\'s admin password. If you changed the admin password by hand, change it back in the app or restart the server from the app.',
  '403': 'The server doesn\'t allow that.',
  '404': 'This server version doesn\'t have that feature.',
  '5xx': 'The server had a problem answering. Try again in a moment.',
}

/** Loopback, private IPv4 ranges, link-local, localhost and *.local names. */
export function isLocalHost(host: string): boolean {
  const h = host.replace(/^\[|\]$/g, '').toLowerCase()
  if (h === 'localhost' || h.endsWith('.local') || h === '::1') return true
  if (/^(fc|fd)[0-9a-f]{2}:/.test(h) || h.startsWith('fe80:')) return true
  return /^(127\.|10\.|192\.168\.|169\.254\.|172\.(1[6-9]|2\d|3[01])\.)/.test(h)
}

function base64Utf8(s: string): string {
  let bin = ''
  for (const b of new TextEncoder().encode(s)) bin += String.fromCharCode(b)
  return btoa(bin)
}

export function basicAuth(user: string, password: string): string {
  return 'Basic ' + base64Utf8(`${user}:${password}`)
}

function messageFor(messages: Record<string, string>, endpoint: string, status: number): string {
  return messages[`${endpoint}:${status}`] ?? messages[String(status)] ?? (status >= 500 ? messages['5xx'] : undefined) ?? `The server answered with an unexpected status (${status}).`
}

function describeError(err: unknown): string {
  if (err && typeof err === 'object') {
    const e = err as { code?: string; message?: string; cause?: { code?: string; message?: string } }
    return [e.cause?.code ?? e.code, e.cause?.message ?? e.message].filter(Boolean).join(': ')
  }
  return String(err)
}

export function createJsonAdminClient(o: JsonAdminClientOptions): JsonAdminClient {
  const base = o.baseUrl.replace(/\/+$/, '')
  const url = new URL(base)
  if (url.protocol !== 'http:' && url.protocol !== 'https:') throw new Error('Admin API address must be http(s)')
  if (!o.allowPublicHost && !isLocalHost(url.hostname)) {
    throw new AdminApiError('not-allowed', 'The app only talks to a server\'s admin API on this PC or your home network.')
  }
  const messages = { ...DEFAULT_ADMIN_MESSAGES, ...o.messages }
  const timeoutMs = o.timeoutMs ?? 5000

  async function call(method: 'GET' | 'POST', path: string, body?: Record<string, unknown>): Promise<string> {
    const endpoint = path.replace(/^\/+/, '').split(/[/?]/)[0]
    const headers: Record<string, string> = { Accept: 'application/json' }
    if (o.auth) headers.Authorization = 'bearer' in o.auth ? `Bearer ${o.auth.bearer}` : basicAuth(o.auth.user, o.auth.password)
    let payload: string | undefined
    if (method === 'POST') {
      // some servers (Palworld) answer 411 to a POST without a body, so always send one
      payload = JSON.stringify(body ?? {})
      headers['Content-Type'] = 'application/json'
    }
    const ac = new AbortController()
    const timer = setTimeout(() => ac.abort(), timeoutMs)
    let res: { status: number; text(): Promise<string> }
    try {
      res = await o.fetch(`${base}/${path.replace(/^\/+/, '')}`, { method, headers, body: payload, signal: ac.signal })
    } catch (err) {
      const detail = describeError(err)
      if (ac.signal.aborted) throw new AdminApiError('timeout', 'The server took too long to answer. It may be busy saving or starting up.', undefined, detail)
      throw new AdminApiError('offline', 'The server isn\'t answering. It may still be starting, or it has stopped.', undefined, detail)
    } finally {
      clearTimeout(timer)
    }
    const text = await res.text().catch(() => '')
    if (res.status >= 200 && res.status < 300) return text
    const kind: AdminErrorKind = res.status === 401 ? 'auth' : res.status === 404 ? 'not-found' : res.status >= 500 ? 'server-error' : 'bad-request'
    const special = Object.entries(o.bodyMessages ?? {}).find(([needle]) => text.includes(needle))
    throw new AdminApiError(kind, special ? special[1] : messageFor(messages, endpoint, res.status), res.status, text.slice(0, 300))
  }

  const parse = <T>(text: string, path: string): T => {
    if (!text.trim()) return undefined as T
    try {
      return JSON.parse(text) as T
    } catch {
      throw new AdminApiError('bad-response', 'The server sent an answer the app couldn\'t read.', 200, `${path}: ${text.slice(0, 200)}`)
    }
  }

  return {
    get: async <T>(path: string) => parse<T>(await call('GET', path), path),
    post: async <T>(path: string, body?: Record<string, unknown>) => {
      const text = await call('POST', path, body)
      // most POSTs answer with an empty body or plain text ("OK")
      try { return (text.trim() ? JSON.parse(text) : undefined) as T } catch { return undefined as T }
    },
  }
}

/** Ask until `probe` answers. Fails fast on auth errors (a wrong password won't fix itself). */
export async function waitForAdminApi<T>(probe: () => Promise<T>, o: { timeoutMs: number; intervalMs?: number; sleep?: (ms: number) => Promise<void>; now?: () => number; signal?: AbortSignal }): Promise<T> {
  const sleep = o.sleep ?? (ms => new Promise<void>(r => setTimeout(r, ms)))
  const now = o.now ?? Date.now
  const end = now() + o.timeoutMs
  let last: unknown
  for (;;) {
    if (o.signal?.aborted) throw new AdminApiError('offline', 'Stopped waiting for the server.')
    try {
      return await probe()
    } catch (err) {
      last = err
      if (err instanceof AdminApiError && err.kind === 'auth') throw err
    }
    if (now() >= end) throw last instanceof AdminApiError ? last : new AdminApiError('timeout', 'The server didn\'t come up in time.')
    await sleep(o.intervalMs ?? 1000)
  }
}
