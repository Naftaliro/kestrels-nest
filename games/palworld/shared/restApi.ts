// Client for Palworld's REST admin API (docs.palworldgame.com, API > REST API; checked
// against a real v1.0.5.102999 server, docs/PALWORLD.md section 5).
//
//   http://<host>:<RESTAPIPort>/v1/api/<endpoint>, HTTP Basic auth, user "admin",
//   password = AdminPassword. Needs RESTAPIEnabled=True. Listens on 0.0.0.0 (all
//   interfaces): fine on a home LAN, never forward the port.
//
// Two layers: the generic JSON admin client (shared/net/adminApi.ts, lifted from here) does
// transport, auth, timeouts and plain messages; `createPalworldApi` adds Palworld's endpoints.
// fetch is injected (globalThis.fetch works; tests pass a fake).

import type { ServerEvent } from '../../../shared/games/types'

// ── Generic layer (now in shared/net/adminApi.ts, re-exported for this module) ──

import { createJsonAdminClient, AdminApiError, waitForAdminApi, type FetchLike } from '../../../shared/net/adminApi'
import { errorText } from '../../../shared/errorText'
export { createJsonAdminClient, AdminApiError, isLocalHost, waitForAdminApi } from '../../../shared/net/adminApi'
export type { FetchLike, AdminErrorKind, JsonAdminClient, JsonAdminClientOptions } from '../../../shared/net/adminApi'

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
export function waitForApi(api: Pick<PalworldApi, 'info'>, o: { timeoutMs: number; intervalMs?: number; sleep?: (ms: number) => Promise<void>; now?: () => number; signal?: AbortSignal }): Promise<PalServerInfo> {
  return waitForAdminApi(() => api.info(), o)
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
    return { saved, shutdownAccepted: false, message: errorText(err) }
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
