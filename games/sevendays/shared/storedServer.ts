// A 7 Days to Die server as the app keeps it (<game data>/servers/<id>/server.json). The game's
// own settings live in the server's serverconfig.xml, in the server's data folder (the Configs
// tab edits that); this file holds where things are and what the app manages around it.
// The telnet password (only when "admin from other PCs" is on) is NOT in here: the core's secret
// store keeps it (key telnetKeyOf(id)). Pure: the main side reads and writes the file.

import type { PortSpec } from '../../../shared/games/types'
import { DEFAULT_PORTS, PUBLIC_BRANCH } from './constants'

export interface SnapshotSettings {
  /** Minutes between snapshots while players are online (0 = only when it stops). */
  everyMinutes: number
  keepLast: number
  dailyDays: number
}

export interface StoredServer {
  id: string
  name: string
  /** The dedicated server program's folder. Servers on the same Steam branch can share one. */
  installDir: string
  /**
   * The server's own folder (-UserDataFolder): its serverconfig.xml, worlds (Saves/,
   * GeneratedWorlds/), serveradmin.xml and Mods/. Nothing of the server lives in the install.
   */
  dataDir: string
  createdAt: string
  /** Steam branch of the server program ("public", "v2.6", "latest_experimental"). */
  branch: string
  /** ServerPort (TCP+UDP); the server also uses the next three UDP ports. */
  port: number
  /** TelnetPort: the admin console the app uses to save, stop and list players. */
  telnetPort: number
  /** WebDashboardPort, used only when the dashboard is on. */
  webPort: number
  /**
   * Admin from other PCs: a telnet password (kept by the app) is set, and then the server listens
   * for telnet on every network interface, not just this PC. Off: no password, this PC only.
   */
  remoteAdmin: boolean
  /** The game's web dashboard (map, players). Off unless the user turns it on. */
  webDashboard: boolean
  /** Seconds of in-game warning before a normal stop (the game's own shutdown has none). */
  shutdownWaitS: number
  snapshots: SnapshotSettings
  /** What the server said its game rules were the last time it ran (getsandboxoptions), non-default options only. */
  sandboxSeen?: { code: string; options: Array<{ name: string; step: number; label: string; defaultStep: number; defaultLabel: string }> }
}

export const SERVER_ID = /^s-[a-z0-9]{6,20}$/
export const isServerId = (v: unknown): v is string => typeof v === 'string' && SERVER_ID.test(v)

/** The secret-store key of a server's telnet password (only made when remote admin is on). */
export const telnetKeyOf = (id: string) => `server/${id}/telnet`

/** A Steam branch name SteamCMD takes (and nothing that could become another argument). */
export const isBranchName = (v: unknown): v is string => typeof v === 'string' && /^[A-Za-z0-9._-]{1,40}$/.test(v)

export const STORED_DEFAULTS: Omit<StoredServer, 'id' | 'name' | 'installDir' | 'dataDir' | 'createdAt'> = {
  branch: PUBLIC_BRANCH,
  port: DEFAULT_PORTS.game,
  telnetPort: DEFAULT_PORTS.telnet,
  webPort: DEFAULT_PORTS.web,
  remoteAdmin: false,
  webDashboard: false,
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
    name: cleanName(str(r.name, 80, 'My 7 Days server')),
    installDir: typeof r.installDir === 'string' ? r.installDir : '',
    dataDir: typeof r.dataDir === 'string' ? r.dataDir : '',
    createdAt: typeof r.createdAt === 'string' ? r.createdAt : new Date(0).toISOString(),
    branch: isBranchName(r.branch) ? r.branch : PUBLIC_BRANCH,
    port: int(r.port, 1024, 65530, STORED_DEFAULTS.port),
    telnetPort: int(r.telnetPort, 1024, 65535, STORED_DEFAULTS.telnetPort),
    webPort: int(r.webPort, 1024, 65535, STORED_DEFAULTS.webPort),
    remoteAdmin: bool(r.remoteAdmin, false),
    webDashboard: bool(r.webDashboard, false),
    shutdownWaitS: int(r.shutdownWaitS, 0, 60, STORED_DEFAULTS.shutdownWaitS),
    snapshots: {
      everyMinutes: int(snaps.everyMinutes, 0, 24 * 60, STORED_DEFAULTS.snapshots.everyMinutes),
      keepLast: int(snaps.keepLast, 1, 500, STORED_DEFAULTS.snapshots.keepLast),
      dailyDays: int(snaps.dailyDays, 0, 365, STORED_DEFAULTS.snapshots.dailyDays),
    },
    ...(seen(r.sandboxSeen) ? { sandboxSeen: seen(r.sandboxSeen)! } : {}),
  }
}

function seen(v: unknown): StoredServer['sandboxSeen'] | undefined {
  if (!v || typeof v !== 'object') return undefined
  const o = v as Record<string, unknown>
  if (typeof o.code !== 'string' || !/^[A-Z]{0,1000}$/.test(o.code) || !Array.isArray(o.options)) return undefined
  const options = o.options.filter((x): x is NonNullable<StoredServer['sandboxSeen']>['options'][number] => !!x && typeof x === 'object' && typeof (x as { name?: unknown }).name === 'string' && typeof (x as { label?: unknown }).label === 'string').slice(0, 200)
  return { code: o.code, options }
}

/** Server names end up in an XML attribute and in the server browser: no quotes, angle brackets or line breaks. */
export function cleanName(s: string): string {
  return s.replace(/["<>\r\n\t]/g, '').trim().slice(0, 80) || 'My 7 Days server'
}

export function newServer(id: string, installDir: string, dataDir: string, input: Partial<StoredServer> = {}, now = new Date()): StoredServer {
  return normalizeServer({ ...STORED_DEFAULTS, ...input, id, installDir, dataDir, createdAt: now.toISOString() })
}

/** Fields the window may change through "servers:update" (everything else is the app's). */
const EDITABLE: Array<keyof StoredServer> = ['name', 'port', 'telnetPort', 'webPort', 'remoteAdmin', 'webDashboard', 'shutdownWaitS', 'snapshots']

export function applyEdit(s: StoredServer, patch: unknown): StoredServer {
  if (!patch || typeof patch !== 'object') return s
  const p = patch as Record<string, unknown>
  const next: Record<string, unknown> = { ...s }
  for (const k of EDITABLE) if (k in p) next[k] = p[k]
  return normalizeServer(next as unknown as StoredServer)
}

/**
 * The ports this server uses. Telnet and the web dashboard are local-only: never opened in the
 * firewall, never "forward this" (the web dashboard only when the user turned it on).
 */
export function serverPorts(s: Pick<StoredServer, 'port' | 'telnetPort' | 'webPort' | 'webDashboard'>): PortSpec[] {
  return [
    { port: s.port, protocol: 'tcp', purpose: 'Players join on this port (TCP and UDP)', public: true },
    { port: s.port, protocol: 'udp', purpose: 'Players join on this port (TCP and UDP)', public: true },
    { port: s.port + 1, protocol: 'udp', purpose: 'Game traffic', public: true },
    { port: s.port + 2, protocol: 'udp', purpose: 'Game traffic', public: true },
    { port: s.port + 3, protocol: 'udp', purpose: 'Game traffic', public: true },
    { port: s.telnetPort, protocol: 'tcp', purpose: 'Admin console the app uses (keep it closed to the internet)', localOnly: true },
    ...(s.webDashboard ? [{ port: s.webPort, protocol: 'tcp' as const, purpose: 'Web dashboard (keep it closed to the internet)', localOnly: true }] : []),
  ]
}

/** A port or folder another server of ours already has (null: fine). */
export function portClash(s: StoredServer, others: StoredServer[]): string | null {
  const mine = (x: StoredServer) => [x.port, x.port + 1, x.port + 2, x.port + 3, x.telnetPort, ...(x.webDashboard ? [x.webPort] : [])]
  const own = new Set(mine(s))
  if (own.size !== mine(s).length) return 'Two of this server\'s own ports are the same. Pick a different admin console or web dashboard port (Server tab, Advanced).'
  for (const o of others) {
    if (o.id === s.id) continue
    const hit = mine(o).find(p => own.has(p))
    if (hit) return `"${o.name}" uses port ${hit} too. Give this server other ports (Server tab, Advanced): game ports come in blocks of four.`
    if (o.dataDir && o.dataDir === s.dataDir) return `"${o.name}" keeps its worlds in the same folder. Each server needs its own.`
  }
  return null
}

/** Ports for the next new server: the first block of four game ports (and console/web ports) no other server of ours has. */
export function freePorts(others: StoredServer[]): Pick<StoredServer, 'port' | 'telnetPort' | 'webPort'> {
  const used = new Set(others.flatMap(o => [o.port, o.port + 1, o.port + 2, o.port + 3, o.telnetPort, o.webPort]))
  let port: number = DEFAULT_PORTS.game
  while ([0, 1, 2, 3].some(i => used.has(port + i))) port += 10
  let telnet: number = DEFAULT_PORTS.telnet
  while (used.has(telnet) || (telnet >= port && telnet <= port + 3)) telnet += 10
  let web: number = DEFAULT_PORTS.web
  while (used.has(web) || web === telnet || (web >= port && web <= port + 3)) web += 10
  return { port, telnetPort: telnet, webPort: web }
}

/** Default install folder name for a branch: servers on the same branch share it. */
export function installFolderFor(branch: string): string {
  return branch === PUBLIC_BRANCH ? 'game' : `game-${branch.replace(/[^A-Za-z0-9._-]/g, '_')}`
}
