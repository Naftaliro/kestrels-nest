// How the app remembers a Don't Starve Together server (servers/<id>/server.json). The game's
// own settings live in the cluster's files (cluster.ini and friends); this keeps what the app
// needs to run it: where it is, its ports, caves on or off, online or home network, which
// Workshop mods it has (on/off and their options are in modoverrides.lua), snapshot rules.

import type { PortSpec } from '../../../shared/games/types'
import { DEFAULT_PORTS } from './constants'
import { portProblems, type Access, type ClusterPorts } from './cluster'
import { WORKSHOP_ID } from './modFiles'
import type { ModSideDst } from './modinfo'
import { DEFAULT_WORLD, cleanSettings, playstyleOf, type WorldChoice } from './worldgen'

export interface StoredMod {
  id: string
  // the Workshop title (the mod's own name comes from modinfo once downloaded)
  title?: string
  addedAt: string
  // from the Workshop tags, then from modinfo.lua
  side?: ModSideDst
  // added as part of a Workshop collection
  collection?: string
}

export interface StoredServer {
  id: string
  name: string
  createdAt: string
  // the dedicated server's install (shared by all of the app's DST servers)
  installDir: string
  // -persistent_storage_root: the cluster is <dataRoot>/DoNotStarveTogether/<id>
  dataRoot: string
  caves: boolean
  access: Access
  ports: ClusterPorts
  // only this PC (127.0.0.1) can connect: for testing
  localOnly?: boolean
  // how the world was asked for (the files say what it really is once it exists)
  world: WorldChoice
  mods: StoredMod[]
  // mods friends should get for themselves (client-only mods), for the share code
  clientMods: StoredMod[]
  snapshots: { everyMinutes: number; keepLast: number; dailyDays: number }
}

export const isServerId = (id: unknown): id is string => typeof id === 'string' && /^s-[a-f0-9]{10}$/.test(id)

const DEFAULT_SNAPSHOTS = { everyMinutes: 30, keepLast: 24, dailyDays: 7 }

const int = (v: unknown, d: number, lo: number, hi: number) => (Number.isInteger(v) && (v as number) >= lo && (v as number) <= hi ? (v as number) : d)

function mods(list: unknown): StoredMod[] {
  if (!Array.isArray(list)) return []
  const seen = new Set<string>()
  const out: StoredMod[] = []
  for (const m of list) {
    if (!m || typeof m !== 'object') continue
    const r = m as Record<string, unknown>
    const id = String(r.id ?? '')
    if (!WORKSHOP_ID.test(id) || seen.has(id)) continue
    seen.add(id)
    out.push({
      id,
      ...(typeof r.title === 'string' && r.title.trim() ? { title: r.title.trim().slice(0, 200) } : {}),
      addedAt: typeof r.addedAt === 'string' ? r.addedAt : new Date(0).toISOString(),
      ...(r.side === 'server' || r.side === 'all' || r.side === 'client' ? { side: r.side } : {}),
      ...(typeof r.collection === 'string' && WORKSHOP_ID.test(r.collection) ? { collection: r.collection } : {}),
    })
    if (out.length >= 500) break
  }
  return out
}

export function normalizePorts(p: unknown): ClusterPorts {
  const r = (p && typeof p === 'object' ? p : {}) as Record<string, unknown>
  return {
    master: int(r.master, DEFAULT_PORTS.master, 1024, 65535),
    caves: int(r.caves, DEFAULT_PORTS.caves, 1024, 65535),
    shard: int(r.shard, DEFAULT_PORTS.shard, 1024, 65535),
    steamMaster: int(r.steamMaster, DEFAULT_PORTS.steamMaster, 1024, 65535),
    steamCaves: int(r.steamCaves, DEFAULT_PORTS.steamCaves, 1024, 65535),
    authMaster: int(r.authMaster, DEFAULT_PORTS.authMaster, 1024, 65535),
    authCaves: int(r.authCaves, DEFAULT_PORTS.authCaves, 1024, 65535),
  }
}

export function normalizeServer(raw: Record<string, unknown> & { id: string }): StoredServer {
  const w = (raw.world && typeof raw.world === 'object' ? raw.world : {}) as Record<string, unknown>
  const snaps = (raw.snapshots && typeof raw.snapshots === 'object' ? raw.snapshots : {}) as Record<string, unknown>
  return {
    id: raw.id,
    name: typeof raw.name === 'string' && raw.name.trim() ? raw.name.trim().slice(0, 80) : 'My DST server',
    createdAt: typeof raw.createdAt === 'string' ? raw.createdAt : new Date(0).toISOString(),
    installDir: typeof raw.installDir === 'string' ? raw.installDir : '',
    dataRoot: typeof raw.dataRoot === 'string' ? raw.dataRoot : '',
    caves: raw.caves !== false,
    access: raw.access === 'home' ? 'home' : 'internet',
    ports: normalizePorts(raw.ports),
    ...(raw.localOnly === true ? { localOnly: true } : {}),
    world: { playstyle: playstyleOf(w.playstyle).id, settings: cleanSettings((w.settings && typeof w.settings === 'object' ? w.settings : {}) as Record<string, unknown>) },
    mods: mods(raw.mods),
    clientMods: mods(raw.clientMods),
    snapshots: {
      everyMinutes: int(snaps.everyMinutes, DEFAULT_SNAPSHOTS.everyMinutes, 0, 24 * 60),
      keepLast: int(snaps.keepLast, DEFAULT_SNAPSHOTS.keepLast, 1, 500),
      dailyDays: int(snaps.dailyDays, DEFAULT_SNAPSHOTS.dailyDays, 0, 365),
    },
  }
}

export function newServer(id: string, o: { name: string; installDir: string; dataRoot: string; caves: boolean; access: Access; ports: ClusterPorts; world?: WorldChoice; localOnly?: boolean }, now = new Date()): StoredServer {
  return normalizeServer({ id, createdAt: now.toISOString(), mods: [], clientMods: [], world: o.world || DEFAULT_WORLD, ...o })
}

// What the Server tab may change in place
export function applyEdit(s: StoredServer, patch: unknown): StoredServer {
  const p = (patch && typeof patch === 'object' ? patch : {}) as Record<string, unknown>
  const next: StoredServer = { ...s }
  if (typeof p.caves === 'boolean') next.caves = p.caves
  if (p.access === 'home' || p.access === 'internet') next.access = p.access
  if (p.ports && typeof p.ports === 'object') next.ports = normalizePorts({ ...s.ports, ...(p.ports as object) })
  if (typeof p.localOnly === 'boolean') { if (p.localOnly) next.localOnly = true; else delete next.localOnly }
  if (p.world && typeof p.world === 'object') {
    const w = p.world as Record<string, unknown>
    next.world = { playstyle: playstyleOf(w.playstyle ?? s.world.playstyle).id, settings: cleanSettings((w.settings && typeof w.settings === 'object' ? w.settings : s.world.settings) as Record<string, unknown>) }
  }
  if (p.snapshots && typeof p.snapshots === 'object') {
    const q = p.snapshots as Record<string, unknown>
    next.snapshots = {
      everyMinutes: int(q.everyMinutes, s.snapshots.everyMinutes, 0, 24 * 60),
      keepLast: int(q.keepLast, s.snapshots.keepLast, 1, 500),
      dailyDays: int(q.dailyDays, s.snapshots.dailyDays, 0, 365),
    }
  }
  const problems = portProblems(next.ports, next.access, next.caves)
  if (problems.length) throw new Error(problems[0])
  return next
}

// The ports as the firewall and the screens see them
export function serverPorts(s: StoredServer): PortSpec[] {
  const out: PortSpec[] = [
    { port: s.ports.master, protocol: 'udp', purpose: 'Players join the surface on this port', public: true },
    { port: s.ports.steamMaster, protocol: 'udp', purpose: 'Steam server list (surface)', public: true },
    { port: s.ports.shard, protocol: 'udp', purpose: 'Link between the surface and the caves (this PC only)', localOnly: true },
  ]
  if (s.caves) {
    out.splice(1, 0, { port: s.ports.caves, protocol: 'udp', purpose: 'Players go down to the caves on this port', public: true })
    out.push({ port: s.ports.steamCaves, protocol: 'udp', purpose: 'Steam server list (caves)', public: true })
  }
  return out
}

// two servers that would fight over a port while both run
export function portClash(s: StoredServer, others: StoredServer[]): string | null {
  const mine = new Set(Object.values(s.ports))
  for (const o of others) {
    const hit = Object.values(o.ports).find(p => mine.has(p))
    if (hit) return `"${o.name}" is running on port ${hit}, which this server uses too. Stop it first, or give this one other ports.`
  }
  return null
}
