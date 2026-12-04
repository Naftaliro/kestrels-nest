// A Satisfactory server as the app keeps it (<game data>/servers/<id>/server.json). Passwords and
// the API token are NOT in here: the core's secret store keeps them (keys below). The server's
// own state (claimed, its name, options, the world) lives in the server's files and is reached
// through its HTTPS API. Pure.

import type { PortSpec } from '../../../shared/games/types'
import { DEFAULT_MAX_PLAYERS, DEFAULT_PORTS, MAX_PLAYERS, STARTING_LOCATIONS, type StartingLocation } from './constants'
import { cleanExtraArgs, isIpv4 } from './launch'

export interface SnapshotSettings {
  /** Minutes between snapshots while players are online (0 = only when it stops). */
  everyMinutes: number
  keepLast: number
  dailyDays: number
}

export interface StoredServer {
  id: string
  /** What the server calls itself (the game's Server Manager shows it). */
  name: string
  installDir: string
  createdAt: string
  /** UDP game + TCP HTTPS API. */
  port: number
  /** TCP reliable messaging. */
  reliablePort: number
  /** Game.ini MaxPlayers (the game's default is 4). */
  maxPlayers: number
  /** The world (session) this server plays. Saves of one session belong to one server. */
  sessionName: string
  /** How a new world starts, when the app makes one. */
  newGame: { startingLocation: StartingLocation; skipTutorial: boolean }
  /** -multihome: listen on this address only. */
  bindAddress?: string
  seasonalEvents: boolean
  extraArgs: string[]
  /** The server has been claimed by the app (its admin password set). */
  claimed: boolean
  /** The certificate's fingerprint the app trusts (sha256 base64, from the server's log or first use). */
  certPin?: string
  /** Changes the app makes through the API on the next start (made while it was stopped). */
  pending?: { options?: Record<string, string>; advanced?: Record<string, string>; joinPassword?: boolean; rename?: boolean }
  snapshots: SnapshotSettings
}

export const SERVER_ID = /^s-[a-z0-9]{6,20}$/
export const isServerId = (v: unknown): v is string => typeof v === 'string' && SERVER_ID.test(v)

/** Secret-store keys. */
export const adminKeyOf = (id: string) => `server/${id}/admin`
export const joinKeyOf = (id: string) => `server/${id}/join`
export const tokenKeyOf = (id: string) => `server/${id}/token`

export const STORED_DEFAULTS: Omit<StoredServer, 'id' | 'name' | 'installDir' | 'createdAt' | 'sessionName'> = {
  port: DEFAULT_PORTS.game,
  reliablePort: DEFAULT_PORTS.reliable,
  maxPlayers: DEFAULT_MAX_PLAYERS,
  newGame: { startingLocation: 'Grass Fields', skipTutorial: false },
  seasonalEvents: true,
  extraArgs: [],
  claimed: false,
  snapshots: { everyMinutes: 30, keepLast: 24, dailyDays: 7 },
}

const int = (v: unknown, lo: number, hi: number, d: number) => (Number.isInteger(v) && (v as number) >= lo && (v as number) <= hi ? (v as number) : d)
const bool = (v: unknown, d: boolean) => (typeof v === 'boolean' ? v : d)

/** Names the server and the save files can take (a session name becomes part of file names). */
export function cleanName(v: unknown, max: number): string {
  return typeof v === 'string' ? v.replace(/[\\/:*?"<>|\x00-\x1f]/g, '').replace(/\s+/g, ' ').trim().replace(/^[. ]+/, '').slice(0, max) : ''
}

const strMap = (v: unknown): Record<string, string> | undefined => {
  if (!v || typeof v !== 'object') return undefined
  const out: Record<string, string> = {}
  for (const [k, x] of Object.entries(v as Record<string, unknown>)) if (/^FG\.[A-Za-z0-9.]{1,80}$/.test(k) && typeof x === 'string' && x.length <= 100) out[k] = x
  return Object.keys(out).length ? out : undefined
}

export function normalizeServer(raw: Partial<StoredServer> & { id: string }): StoredServer {
  const r = raw as Record<string, unknown>
  const snaps = (r.snapshots && typeof r.snapshots === 'object' ? r.snapshots : {}) as Record<string, unknown>
  const ng = (r.newGame && typeof r.newGame === 'object' ? r.newGame : {}) as Record<string, unknown>
  const pend = (r.pending && typeof r.pending === 'object' ? r.pending : {}) as Record<string, unknown>
  const name = cleanName(r.name, 64) || 'My Satisfactory server'
  const pending = {
    ...(strMap(pend.options) ? { options: strMap(pend.options) } : {}),
    ...(strMap(pend.advanced) ? { advanced: strMap(pend.advanced) } : {}),
    ...(pend.joinPassword === true ? { joinPassword: true } : {}),
    ...(pend.rename === true ? { rename: true } : {}),
  }
  return {
    id: raw.id,
    name,
    installDir: typeof r.installDir === 'string' ? r.installDir : '',
    createdAt: typeof r.createdAt === 'string' ? r.createdAt : new Date(0).toISOString(),
    port: int(r.port, 1024, 65535, STORED_DEFAULTS.port),
    reliablePort: int(r.reliablePort, 1024, 65535, STORED_DEFAULTS.reliablePort),
    maxPlayers: int(r.maxPlayers, 1, MAX_PLAYERS, STORED_DEFAULTS.maxPlayers),
    sessionName: cleanName(r.sessionName, 64) || name,
    newGame: {
      startingLocation: (STARTING_LOCATIONS as readonly string[]).includes(ng.startingLocation as string) ? ng.startingLocation as StartingLocation : 'Grass Fields',
      skipTutorial: bool(ng.skipTutorial, false),
    },
    ...(typeof r.bindAddress === 'string' && isIpv4(r.bindAddress) ? { bindAddress: r.bindAddress } : {}),
    seasonalEvents: bool(r.seasonalEvents, true),
    extraArgs: cleanExtraArgs(Array.isArray(r.extraArgs) ? r.extraArgs.filter((a): a is string => typeof a === 'string') : []),
    claimed: bool(r.claimed, false),
    ...(typeof r.certPin === 'string' && /^[A-Za-z0-9+/=]{40,64}$/.test(r.certPin) ? { certPin: r.certPin } : {}),
    ...(Object.keys(pending).length ? { pending } : {}),
    snapshots: {
      everyMinutes: int(snaps.everyMinutes, 0, 24 * 60, STORED_DEFAULTS.snapshots.everyMinutes),
      keepLast: int(snaps.keepLast, 1, 500, STORED_DEFAULTS.snapshots.keepLast),
      dailyDays: int(snaps.dailyDays, 0, 365, STORED_DEFAULTS.snapshots.dailyDays),
    },
  }
}

export function newServer(id: string, installDir: string, input: Partial<StoredServer> = {}, now = new Date()): StoredServer {
  return normalizeServer({ ...STORED_DEFAULTS, ...input, id, installDir, createdAt: now.toISOString() } as StoredServer)
}

/** What the window may change through "servers:update" (the rest is the app's). */
const EDITABLE: Array<keyof StoredServer> = ['name', 'port', 'reliablePort', 'maxPlayers', 'bindAddress', 'seasonalEvents', 'extraArgs', 'snapshots', 'newGame']

export function applyEdit(s: StoredServer, patch: unknown): StoredServer {
  if (!patch || typeof patch !== 'object') return s
  const p = patch as Record<string, unknown>
  const next: Record<string, unknown> = { ...s }
  for (const k of EDITABLE) if (k in p) next[k] = p[k]
  if ('bindAddress' in p && !p.bindAddress) delete next.bindAddress
  const out = normalizeServer(next as unknown as StoredServer)
  // a new name goes to the server through the API (RenameServer) on its next start
  if (out.name !== s.name && s.claimed) out.pending = { ...(out.pending || {}), rename: true }
  return out
}

/** The ports. The game port is UDP (game) AND TCP (the HTTPS API, which the game's Server Manager uses too). */
export function serverPorts(s: Pick<StoredServer, 'port' | 'reliablePort'>): PortSpec[] {
  return [
    { port: s.port, protocol: 'udp', purpose: 'Players join on this port', public: true },
    { port: s.port, protocol: 'tcp', purpose: "The server's HTTPS API (the game's Server Manager uses it to connect)", public: true },
    { port: s.reliablePort, protocol: 'tcp', purpose: 'Reliable messaging (players get stuck loading without it)', public: true },
  ]
}

/** A clash with another server of ours (null: fine). */
export function portClash(s: StoredServer, others: StoredServer[]): string | null {
  const mine = new Set([s.port, s.reliablePort])
  if (s.port === s.reliablePort) return 'The game port and the reliable port must be different.'
  for (const o of others) {
    if (o.id === s.id) continue
    if (mine.has(o.port) || mine.has(o.reliablePort)) return `"${o.name}" uses port ${mine.has(o.reliablePort) ? o.reliablePort : o.port} too. Give this server other ports (Server tab, Advanced).`
    if (o.installDir && o.installDir === s.installDir) return `"${o.name}" runs from the same server folder. Each server needs its own.`
    if (o.sessionName.toLowerCase() === s.sessionName.toLowerCase()) return `"${o.name}" plays a world with the same name. All servers on this PC share one save folder, so each needs its own world name.`
  }
  return null
}

/** Free ports for a new server next to the others (7777/8888, then +10 each). */
export function freePorts(others: Array<Pick<StoredServer, 'port' | 'reliablePort'>>): { port: number; reliablePort: number } {
  const used = new Set(others.flatMap(o => [o.port, o.reliablePort]))
  let port: number = DEFAULT_PORTS.game
  let reliable: number = DEFAULT_PORTS.reliable
  while (used.has(port)) port += 10
  while (used.has(reliable) || reliable === port) reliable += 10
  return { port, reliablePort: reliable }
}

/** A world name no other server of ours uses ("Name", "Name 2", ...). */
export function uniqueSessionName(want: string, taken: string[]): string {
  const base = cleanName(want, 60) || 'My factory'
  const lower = new Set(taken.map(t => t.toLowerCase()))
  if (!lower.has(base.toLowerCase())) return base
  for (let i = 2; i < 1000; i++) if (!lower.has(`${base} ${i}`.toLowerCase())) return `${base} ${i}`
  return `${base} ${Date.now()}`
}

export function publicView(s: StoredServer) {
  return { ...s }
}
