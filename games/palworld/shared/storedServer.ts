// A Palworld server as the app keeps it (<game data>/servers/<id>/server.json). The game's
// own settings live in PalWorldSettings.ini inside the server's install folder (the Configs
// tab edits that); this file holds what the app starts it with and how it looks after it.
// The admin password is NOT in here: the core's secret store keeps it (key adminKeyOf(id)).
// Pure: the main side reads and writes the file.

import type { PortSpec } from '../../../shared/games/types'
import { DEFAULT_PORTS, MAX_PLAYERS } from './constants'
import { PROFILE_DEFAULTS, type PalworldServerProfile } from './launch'

export interface SnapshotSettings {
  /** Minutes between snapshots while players are online (0 = only when it stops). */
  everyMinutes: number
  keepLast: number
  dailyDays: number
}

export interface StoredServer {
  id: string
  name: string
  /** The dedicated server's install folder. One per server: worlds and settings live inside it. */
  installDir: string
  createdAt: string
  /** Game port (UDP), -port. */
  port: number
  /** -players. Overrides ServerPlayerMaxNum; the app keeps both the same. */
  players: number
  /** "Let console (Xbox/PlayStation) friends join": a community server (-publiclobby). */
  consoleFriends: boolean
  /** RESTAPIPort: the admin API the app uses (TCP, local only). */
  restPort: number
  publicIp?: string
  publicPort?: number
  perfThreads: boolean
  workerThreads?: number
  /** One start without mods (troubleshooting), cleared after that start. */
  noModsOnce?: boolean
  extraArgs: string[]
  /** Seconds of in-game warning before a normal stop. */
  shutdownWaitS: number
  snapshots: SnapshotSettings
}

export const SERVER_ID = /^s-[a-z0-9]{6,20}$/

export const isServerId = (v: unknown): v is string => typeof v === 'string' && SERVER_ID.test(v)

/** The secret-store key of a server's admin password. */
export const adminKeyOf = (id: string) => `server/${id}/admin`

export const STORED_DEFAULTS: Omit<StoredServer, 'id' | 'name' | 'installDir' | 'createdAt'> = {
  port: DEFAULT_PORTS.game,
  players: PROFILE_DEFAULTS.players,
  consoleFriends: false,
  restPort: DEFAULT_PORTS.rest,
  perfThreads: false,
  extraArgs: [],
  shutdownWaitS: 10,
  snapshots: { everyMinutes: 30, keepLast: 24, dailyDays: 7 },
}

const int = (v: unknown, lo: number, hi: number, d: number) => (Number.isInteger(v) && (v as number) >= lo && (v as number) <= hi ? (v as number) : d)
const bool = (v: unknown, d: boolean) => (typeof v === 'boolean' ? v : d)
const str = (v: unknown, max: number, d: string) => (typeof v === 'string' && v.trim() ? v.trim().slice(0, max) : d)

/** Anything read from disk (or sent by the window), made safe and complete. */
export function normalizeServer(raw: Partial<StoredServer> & { id: string }): StoredServer {
  const r = raw as Record<string, unknown>
  const snaps = (r.snapshots && typeof r.snapshots === 'object' ? r.snapshots : {}) as Record<string, unknown>
  return {
    id: raw.id,
    name: str(r.name, 80, 'My Palworld server').replace(/"/g, ''),
    installDir: typeof r.installDir === 'string' ? r.installDir : '',
    createdAt: typeof r.createdAt === 'string' ? r.createdAt : new Date(0).toISOString(),
    port: int(r.port, 1024, 65535, STORED_DEFAULTS.port),
    players: int(r.players, 1, MAX_PLAYERS, STORED_DEFAULTS.players),
    consoleFriends: bool(r.consoleFriends, false),
    restPort: int(r.restPort, 1024, 65535, STORED_DEFAULTS.restPort),
    ...(typeof r.publicIp === 'string' && r.publicIp.trim() ? { publicIp: r.publicIp.trim() } : {}),
    ...(Number.isInteger(r.publicPort) ? { publicPort: r.publicPort as number } : {}),
    perfThreads: bool(r.perfThreads, false),
    ...(Number.isInteger(r.workerThreads) ? { workerThreads: r.workerThreads as number } : {}),
    ...(r.noModsOnce === true ? { noModsOnce: true } : {}),
    extraArgs: Array.isArray(r.extraArgs) ? r.extraArgs.filter((a): a is string => typeof a === 'string' && !!a.trim()).slice(0, 20) : [],
    shutdownWaitS: int(r.shutdownWaitS, 1, 30, STORED_DEFAULTS.shutdownWaitS),
    snapshots: {
      everyMinutes: int(snaps.everyMinutes, 0, 24 * 60, STORED_DEFAULTS.snapshots.everyMinutes),
      keepLast: int(snaps.keepLast, 1, 500, STORED_DEFAULTS.snapshots.keepLast),
      dailyDays: int(snaps.dailyDays, 0, 365, STORED_DEFAULTS.snapshots.dailyDays),
    },
  }
}

export function newServer(id: string, installDir: string, input: Partial<StoredServer> = {}, now = new Date()): StoredServer {
  return normalizeServer({ ...STORED_DEFAULTS, ...input, id, installDir, createdAt: now.toISOString() })
}

/** Fields the window may change through "servers:update" (everything else is the app's). */
const EDITABLE: Array<keyof StoredServer> = ['name', 'port', 'players', 'consoleFriends', 'restPort', 'publicIp', 'publicPort', 'perfThreads', 'workerThreads', 'extraArgs', 'shutdownWaitS', 'snapshots', 'noModsOnce']

export function applyEdit(s: StoredServer, patch: unknown): StoredServer {
  if (!patch || typeof patch !== 'object') return s
  const p = patch as Record<string, unknown>
  const next: Record<string, unknown> = { ...s }
  for (const k of EDITABLE) if (k in p) next[k] = p[k]
  if ('publicIp' in p && !p.publicIp) delete next.publicIp
  if ('publicPort' in p && !p.publicPort) delete next.publicPort
  return normalizeServer(next as unknown as StoredServer)
}

/** The launch builder's profile for a stored server. */
export function launchProfile(s: StoredServer): PalworldServerProfile {
  return {
    port: s.port,
    players: s.players,
    community: s.consoleFriends,
    ...(s.publicIp ? { publicIp: s.publicIp } : {}),
    ...(s.publicPort ? { publicPort: s.publicPort } : {}),
    perfThreads: s.perfThreads,
    ...(s.workerThreads ? { workerThreads: s.workerThreads } : {}),
    ...(s.noModsOnce ? { noMods: true } : {}),
    extraArgs: s.extraArgs,
  }
}

/** The ports this server uses. The admin API is local-only: never opened, never "forward this". */
export function serverPorts(s: Pick<StoredServer, 'port' | 'restPort' | 'consoleFriends'>): PortSpec[] {
  return [
    { port: s.port, protocol: 'udp', purpose: 'Players join on this port', public: true },
    ...(s.consoleFriends ? [{ port: DEFAULT_PORTS.query, protocol: 'udp' as const, purpose: 'The in-game server list (console friends)', public: true }] : []),
    { port: s.restPort, protocol: 'tcp', purpose: 'Admin API the app uses (keep it closed)', localOnly: true },
  ]
}

/** What the window may see about a server (never the admin password). */
export function publicView(s: StoredServer) {
  return { ...s }
}

/** A port that can't be used because another server of ours has it (null: fine). */
export function portClash(s: StoredServer, others: StoredServer[]): string | null {
  for (const o of others) {
    if (o.id === s.id) continue
    if (o.port === s.port) return `"${o.name}" uses game port ${s.port} too. Give this server another one (Server tab, Advanced).`
    if (o.restPort === s.restPort) return `"${o.name}" uses admin API port ${s.restPort} too. Give this server another one.`
    if (o.installDir && o.installDir === s.installDir) return `"${o.name}" runs from the same server folder. Each server needs its own.`
  }
  return null
}
