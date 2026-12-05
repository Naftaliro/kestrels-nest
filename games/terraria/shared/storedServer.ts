// A Terraria server as the app keeps it (<game data>/servers/<id>/server.json), and where its
// files are. Everything a server has lives in its own folder (installDir), never in the
// player's Documents:
//
//   <installDir>/server/            the program (vanilla zip contents or tModLoader + dotnet/)
//   <installDir>/server/kestrels-nest-install.json   what's installed (version, where from, hash)
//   <installDir>/data/              the save folder: Worlds/ (and tModLoader's Mods/, ModConfigs/)
//   <installDir>/workshop/          tModLoader: SteamCMD's Workshop downloads (steamapps/workshop)
//   <installDir>/serverconfig.txt   the server's settings (Configs tab)
//   <installDir>/banlist.txt
//
// The join password is in serverconfig.txt (the server reads it from there); the Configs tab
// shows it hidden and share codes carry it only when the host says so. Pure.

import type { PortSpec } from '../../../shared/games/types'
import { DEFAULT_PLAYERS, DEFAULT_PORT, MAX_PLAYERS, type ServerPlatform, type Variant } from './constants'
import { join } from './launch'
import type { NewWorldOptions } from './worldGen'

export interface SnapshotSettings {
  /** Minutes between snapshots while players are on (0 = only when it stops). */
  everyMinutes: number
  keepLast: number
  dailyDays: number
}

export interface StoredServer {
  id: string
  name: string
  variant: Variant
  installDir: string
  createdAt: string
  port: number
  players: number
  /** the world file it loads, inside data/Worlds ("My_World.wld") */
  worldFile: string
  /** a world still to be made on the next start (cleared once the file exists) */
  newWorld?: NewWorldOptions & { seedCode?: string }
  /** Windows vanilla: run the portable build (our fix for PCs without XNA) */
  portable?: boolean
  /** tModLoader on Linux without the ICU library: .NET's invariant mode (our fix) */
  noIcu?: boolean
  /** tModLoader on Linux: the console encoding that worked (see docs/TERRARIA.md) */
  stdinEncoding?: 'utf8' | 'utf16le'
  /** tModLoader: stay on this release instead of the newest ("v2026.10.3.1") */
  pinnedVersion?: string
  extraArgs: string[]
  snapshots: SnapshotSettings
}

export const SERVER_ID = /^s-[a-z0-9]{6,20}$/
export const isServerId = (v: unknown): v is string => typeof v === 'string' && SERVER_ID.test(v)

export const STORED_DEFAULTS = {
  port: DEFAULT_PORT,
  players: DEFAULT_PLAYERS,
  extraArgs: [] as string[],
  snapshots: { everyMinutes: 30, keepLast: 24, dailyDays: 7 },
}

const int = (v: unknown, lo: number, hi: number, d: number) => (Number.isInteger(v) && (v as number) >= lo && (v as number) <= hi ? (v as number) : d)
const str = (v: unknown, max: number, d: string) => (typeof v === 'string' && v.trim() ? v.trim().slice(0, max) : d)
const WORLD_FILE = /^[A-Za-z0-9_\-. ]{1,64}\.wld$/

export function normalizeServer(raw: Partial<StoredServer> & { id: string }): StoredServer {
  const r = raw as Record<string, unknown>
  const snaps = (r.snapshots && typeof r.snapshots === 'object' ? r.snapshots : {}) as Record<string, unknown>
  const nw = r.newWorld && typeof r.newWorld === 'object' ? r.newWorld as Record<string, unknown> : null
  return {
    id: raw.id,
    name: str(r.name, 80, 'My Terraria server').replace(/["\r\n]/g, ''),
    variant: r.variant === 'tmodloader' ? 'tmodloader' : 'vanilla',
    installDir: typeof r.installDir === 'string' ? r.installDir : '',
    createdAt: typeof r.createdAt === 'string' ? r.createdAt : new Date(0).toISOString(),
    port: int(r.port, 1024, 65535, DEFAULT_PORT),
    players: int(r.players, 1, MAX_PLAYERS, DEFAULT_PLAYERS),
    worldFile: typeof r.worldFile === 'string' && WORLD_FILE.test(r.worldFile) && !/[\\/]/.test(r.worldFile) ? r.worldFile : 'World.wld',
    ...(nw && typeof nw.name === 'string' ? {
      newWorld: {
        name: nw.name.slice(0, 27),
        size: nw.size === 'medium' || nw.size === 'large' ? nw.size : 'small',
        difficulty: nw.difficulty === 'expert' || nw.difficulty === 'master' || nw.difficulty === 'journey' ? nw.difficulty : 'classic',
        evil: nw.evil === 'corruption' || nw.evil === 'crimson' ? nw.evil : 'random',
        ...(typeof nw.seed === 'string' && nw.seed ? { seed: nw.seed.slice(0, 50) } : {}),
        ...(typeof nw.seedCode === 'string' && nw.seedCode ? { seedCode: nw.seedCode.slice(0, 60) } : {}),
      },
    } : {}),
    ...(r.portable === true ? { portable: true } : {}),
    ...(r.noIcu === true ? { noIcu: true } : {}),
    ...(r.stdinEncoding === 'utf8' || r.stdinEncoding === 'utf16le' ? { stdinEncoding: r.stdinEncoding } : {}),
    ...(typeof r.pinnedVersion === 'string' && /^v\d{4}\.\d{1,2}\.\d{1,3}\.\d{1,3}$/.test(r.pinnedVersion) ? { pinnedVersion: r.pinnedVersion } : {}),
    extraArgs: Array.isArray(r.extraArgs) ? r.extraArgs.filter((a): a is string => typeof a === 'string' && !!a.trim() && !/["\r\n\0]/.test(a)).slice(0, 20) : [],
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

/** What the window may change with "servers:update". */
const EDITABLE: Array<keyof StoredServer> = ['name', 'port', 'players', 'extraArgs', 'snapshots', 'pinnedVersion']

export function applyEdit(s: StoredServer, patch: unknown): StoredServer {
  if (!patch || typeof patch !== 'object') return s
  const p = patch as Record<string, unknown>
  const next: Record<string, unknown> = { ...s }
  for (const k of EDITABLE) if (k in p) next[k] = p[k]
  if ('pinnedVersion' in p && !p.pinnedVersion) delete next.pinnedVersion
  return normalizeServer(next as unknown as StoredServer)
}

export function serverPorts(s: Pick<StoredServer, 'port'>): PortSpec[] {
  return [{ port: s.port, protocol: 'tcp', purpose: 'Players join on this port', public: true }]
}

export interface ServerLayout {
  programDir: string
  installRecord: string
  dataDir: string
  worldsDir: string
  modsDir: string
  modConfigsDir: string
  workshopRoot: string
  workshopDir: string
  workshopContent: string
  configFile: string
  banlist: string
  worldPath: string
}

export function layoutOf(platform: ServerPlatform, s: Pick<StoredServer, 'installDir' | 'worldFile'>): ServerLayout {
  const j = (...p: string[]) => join(platform, s.installDir, ...p)
  return {
    programDir: j('server'),
    installRecord: j('server', 'kestrels-nest-install.json'),
    dataDir: j('data'),
    worldsDir: j('data', 'Worlds'),
    modsDir: j('data', 'Mods'),
    modConfigsDir: j('data', 'ModConfigs'),
    workshopRoot: j('workshop'),
    workshopDir: j('workshop', 'steamapps', 'workshop'),
    workshopContent: j('workshop', 'steamapps', 'workshop', 'content', '1281930'),
    configFile: j('serverconfig.txt'),
    banlist: j('banlist.txt'),
    worldPath: j('data', 'Worlds', s.worldFile),
  }
}

/** A port another of our servers already uses (null: fine). */
export function portClash(s: StoredServer, others: StoredServer[]): string | null {
  for (const o of others) {
    if (o.id === s.id) continue
    if (o.port === s.port) return `"${o.name}" uses port ${s.port} too. Give this server another one (Server tab, Settings).`
    if (o.installDir && o.installDir === s.installDir) return `"${o.name}" uses the same folder. Each server needs its own.`
  }
  return null
}

/** What gets installed in the program folder, written after a good install. */
export interface InstallRecord {
  variant: Variant
  version: string
  source: 'terraria.org' | 'github' | 'steam-game'
  /** vanilla: "1462"; tModLoader: the tag */
  code?: string
  sha256?: string
  installedAt: string
  /** tModLoader: the .NET runtime in dotnet/ */
  dotnet?: string
  /** Windows vanilla: portable/ is there too */
  portable?: boolean
}

export function parseInstallRecord(text: string | undefined): InstallRecord | null {
  try {
    const j = JSON.parse(text || '') as Record<string, unknown>
    if ((j.variant !== 'vanilla' && j.variant !== 'tmodloader') || typeof j.version !== 'string') return null
    return {
      variant: j.variant, version: j.version.slice(0, 40),
      source: j.source === 'github' ? 'github' : j.source === 'steam-game' ? 'steam-game' : 'terraria.org',
      ...(typeof j.code === 'string' ? { code: j.code.slice(0, 40) } : {}),
      ...(typeof j.sha256 === 'string' ? { sha256: j.sha256.slice(0, 64) } : {}),
      installedAt: typeof j.installedAt === 'string' ? j.installedAt : '',
      ...(typeof j.dotnet === 'string' ? { dotnet: j.dotnet.slice(0, 20) } : {}),
      ...(j.portable === true ? { portable: true } : {}),
    }
  } catch {
    return null
  }
}

/** Files that must be there for each kind (relative to the program folder). */
export function requiredProgramFiles(platform: ServerPlatform, variant: Variant, o: { portable?: boolean } = {}): string[] {
  if (variant === 'tmodloader') return ['tModLoader.dll', 'tModLoader.runtimeconfig.json', platform === 'win32' ? 'dotnet/dotnet.exe' : 'dotnet/dotnet']
  if (platform === 'linux') return ['TerrariaServer.bin.x86_64', 'TerrariaServer.exe']
  return o.portable ? ['TerrariaServer.exe', 'portable/TerrariaServer.exe', 'portable/FNA.dll'] : ['TerrariaServer.exe']
}
