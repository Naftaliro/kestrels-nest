// Client for Palworld's REST admin API (docs.palworldgame.com, API > REST API; checked
// against a real v1.0.5.102999 server, docs/PALWORLD.md section 5).
//
//   http://<host>:<RESTAPIPort>/v1/api/<endpoint>, HTTP Basic auth, user "admin",
//   password = AdminPassword. Needs RESTAPIEnabled=True. Listens on 0.0.0.0 (all
//   interfaces): fine on a home LAN, never forward the port.
//
// Two layers, so the first can move to core as the generic "REST admin adapter"
// (docs/PALWORLD.md section 10): `createJsonAdminClient` does transport, auth, timeouts and
// turns failures into plain messages; `createPalworldApi` adds Palworld's endpoints.
// fetch is injected (globalThis.fetch works; tests pass a fake).

import type { ServerEvent } from '../../../shared/games/types'

// ── Generic layer ───────────────────────────────────────────────────────────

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
  auth?: { user: string; password: string }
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

const DEFAULT_MESSAGES: Record<string, string> = {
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

function basicAuth(user: string, password: string): string {
  return 'Basic ' + Buffer.from(`${user}:${password}`, 'utf8').toString('base64')
}

function messageFor(messages: Record<string, string>, endpoint: string, status: number): string {
  return messages[`${endpoint}:${status}`] ?? messages[String(status)] ?? (status >= 500 ? messages['5xx'] : undefined) ?? `The server answered with an unexpected status (${status}).`
}

export function createJsonAdminClient(o: JsonAdminClientOptions): JsonAdminClient {
  const base = o.baseUrl.replace(/\/+$/, '')
  const url = new URL(base)
  if (url.protocol !== 'http:' && url.protocol !== 'https:') throw new Error('Admin API address must be http(s)')
  if (!o.allowPublicHost && !isLocalHost(url.hostname)) {
    throw new AdminApiError('not-allowed', 'The app only talks to a server\'s admin API on this PC or your home network.')
  }
  const messages = { ...DEFAULT_MESSAGES, ...o.messages }
  const timeoutMs = o.timeoutMs ?? 5000

  async function call(method: 'GET' | 'POST', path: string, body?: Record<string, unknown>): Promise<string> {
    const endpoint = path.replace(/^\/+/, '').split(/[/?]/)[0]
    const headers: Record<string, string> = { Accept: 'application/json' }
    if (o.auth) headers.Authorization = basicAuth(o.auth.user, o.auth.password)
    let payload: string | undefined
    if (method === 'POST') {
      // Palworld answers 411 to a POST without a body, so always send one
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
    // a server can say why in the body (Palworld: "Unauthorized (AdminPassword is empty)")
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

function describeError(err: unknown): string {
  if (err && typeof err === 'object') {
    const e = err as { code?: string; message?: string; cause?: { code?: string; message?: string } }
    return [e.cause?.code ?? e.code, e.cause?.message ?? e.message].filter(Boolean).join(': ')
  }
  return String(err)
}

// ── Palworld ────────────────────────────────────────────────────────────────

export interface PalServerInfo {
  version: string
  servername: string
  description: string
  worldguid: string
}

export interface PalPlayer {
  name: string
  accountName: string
  playerId: string
  /** "steam_7656...", the id kick/ban/unban take. */
  userId: string
  ip: string
  ping: number
  location_x: number
  location_y: number
  level: number
  building_count: number
}

export interface PalMetrics {
  serverfps: number
  /** Not in the docs, sent by v1.0.5. */
  serverfpsaverage?: number
  currentplayernum: number
  serverframetime: number
  maxplayernum: number
  uptime: number
  basecampnum: number
  days: number
}

/** The live settings. Same keys as the ini except passwords (never sent) and `autoSaveSpan` (lower-case a). */
export type PalSettings = Record<string, string | number | boolean | string[]>

export interface PalworldApi {
  info(): Promise<PalServerInfo>
  players(): Promise<PalPlayer[]>
  settings(): Promise<PalSettings>
  metrics(): Promise<PalMetrics>
  announce(message: string): Promise<void>
  kick(userId: string, message?: string): Promise<void>
  ban(userId: string, message?: string): Promise<void>
  unban(userId: string): Promise<void>
  save(): Promise<void>
  /** Warns everyone in game, saves and quits after `waitSeconds` (at least 1). */
  shutdown(waitSeconds: number, message?: string): Promise<void>
  /** Quits at once WITHOUT saving. Only for a server that won't shut down normally. */
  forceStop(): Promise<void>
  /** Needs -enable-gamedata-api; 404 otherwise. */
  gameData(): Promise<unknown>
}

export const PALWORLD_REST_MESSAGES: Record<string, string> = {
  'kick:400': 'That player isn\'t online (or the id is wrong).',
  'ban:400': 'The server didn\'t accept that player id. It looks like steam_7656119...',
  'unban:400': 'The server didn\'t accept that player id. It looks like steam_7656119...',
  'announce:400': 'The message was empty or not accepted.',
  'shutdown:400': 'The server didn\'t accept the shutdown request.',
  'game-data:404': 'Live map data is off on this server (it needs the -enable-gamedata-api start option).',
}

export const PALWORLD_REST_BODY_MESSAGES: Record<string, string> = {
  // seen when a WorldOption.sav without an admin password overrides the ini (saves.ts)
  'AdminPassword is empty': 'The server is running without an admin password, so the app can\'t control it. This usually means the world has a WorldOption.sav that overrides your settings; the Saves tab can set it aside.',
  'waittime is larger than 1': 'The wait before shutting down must be at least 1 second.',
}

export function createPalworldApi(o: { host?: string; port: number; adminPassword: string; fetch: FetchLike; timeoutMs?: number }): PalworldApi {
  const host = o.host ?? '127.0.0.1'
  const c = createJsonAdminClient({
    baseUrl: `http://${host.includes(':') ? `[${host}]` : host}:${o.port}/v1/api`,
    auth: { user: 'admin', password: o.adminPassword },
    fetch: o.fetch,
    timeoutMs: o.timeoutMs,
    messages: PALWORLD_REST_MESSAGES,
    bodyMessages: PALWORLD_REST_BODY_MESSAGES,
  })
  const msg = (s?: string) => (s ? { message: s } : {})
  return {
    info: () => c.get<PalServerInfo>('info'),
    players: async () => (await c.get<{ players?: PalPlayer[] }>('players'))?.players ?? [],
    settings: () => c.get<PalSettings>('settings'),
    metrics: () => c.get<PalMetrics>('metrics'),
    announce: async message => {
      if (!message.trim()) throw new AdminApiError('bad-request', 'Type a message first.')
      await c.post('announce', { message })
    },
    kick: async (userid, message) => { await c.post('kick', { userid, ...msg(message) }) },
    ban: async (userid, message) => { await c.post('ban', { userid, ...msg(message) }) },
    unban: async userid => { await c.post('unban', { userid }) },
    save: async () => { await c.post('save') },
    shutdown: async (waittime, message) => {
      // the server refuses 0 ("Bad Request. waittime is larger than 1.")
      if (!Number.isInteger(waittime) || waittime < 1) throw new AdminApiError('bad-request', 'The wait before shutting down must be at least 1 second.')
      await c.post('shutdown', { waittime, ...msg(message) })
    },
    forceStop: async () => { await c.post('stop') },
    gameData: () => c.get<unknown>('game-data'),
  }
}

// ── Built on top ────────────────────────────────────────────────────────────

/** Ask until the API answers. Resolves with the info, rejects with the last error after timeoutMs. */
export async function waitForApi(api: Pick<PalworldApi, 'info'>, o: { timeoutMs: number; intervalMs?: number; sleep?: (ms: number) => Promise<void>; now?: () => number }): Promise<PalServerInfo> {
  const sleep = o.sleep ?? (ms => new Promise<void>(r => setTimeout(r, ms)))
  const now = o.now ?? Date.now
  const end = now() + o.timeoutMs
  let last: unknown
  for (;;) {
    try {
      return await api.info()
    } catch (err) {
      last = err
      // a wrong password won't fix itself
      if (err instanceof AdminApiError && err.kind === 'auth') throw err
    }
    if (now() >= end) throw last instanceof AdminApiError ? last : new AdminApiError('timeout', 'The server didn\'t come up in time.')
    await sleep(o.intervalMs ?? 1000)
  }
}

export interface StopResult {
  saved: boolean
  /** The shutdown request was accepted; the process should exit after the wait. */
  shutdownAccepted: boolean
  message?: string
}

/**
 * The normal way to stop: save, then shutdown with an in-game countdown. The caller waits for
 * the process to exit and kills it only after its own timeout. A failed save doesn't block the
 * shutdown (shutdown saves again on its own: seen in the real test).
 */
export async function gracefulStop(api: Pick<PalworldApi, 'save' | 'shutdown'>, o: { waitSeconds: number; message?: string }): Promise<StopResult> {
  let saved = false
  try {
    await api.save()
    saved = true
  } catch {
    // keep going; shutdown saves too
  }
  try {
    const wait = Math.max(1, Math.round(o.waitSeconds))
    await api.shutdown(wait, o.message ?? `Server is shutting down in ${wait} seconds. The world is saved.`)
    return { saved, shutdownAccepted: true }
  } catch (err) {
    return { saved, shutdownAccepted: false, message: err instanceof Error ? err.message : String(err) }
  }
}

/** Joined/left events from two player lists (the API is the reliable source; see logParser.ts). */
export function diffPlayers(before: PalPlayer[], after: PalPlayer[]): ServerEvent[] {
  const key = (p: PalPlayer) => p.userId || p.playerId || p.name
  const was = new Map(before.map(p => [key(p), p]))
  const now = new Map(after.map(p => [key(p), p]))
  const out: ServerEvent[] = []
  for (const [k, p] of now) if (!was.has(k)) out.push({ kind: 'player-joined', name: p.name, id: p.userId || undefined })
  for (const [k, p] of was) if (!now.has(k)) out.push({ kind: 'player-left', name: p.name, id: p.userId || undefined })
  return out
}

/** "steam_76561198000000000" for a bare SteamID64; other platform ids are passed through. */
export function normalizeUserId(input: string): string | null {
  const s = input.trim()
  if (/^\d{17}$/.test(s)) return `steam_${s}`
  if (/^steam_\d{17}$/i.test(s)) return `steam_${s.slice(6)}`
  if (/^[a-z0-9]+_[A-Za-z0-9-]+$/i.test(s)) return s
  return null
}
