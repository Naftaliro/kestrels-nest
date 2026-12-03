// Worlds, backups and the WorldOption.sav trap. Pure: folder listings come in through an
// FsProbe. Facts from the real v1.0.5.102999 server (docs/PALWORLD.md section 7):
//
//   Pal/Saved/SaveGames/0/<world id: 32 hex>/
//     Level.sav, LevelMeta.sav            the world (written at every autosave and at shutdown)
//     Players/<player uid: 32 hex>.sav    one per player who has joined (+ <uid>_dps.sav)
//     WorldOption.sav                     ONLY if someone put it there: overrides the WHOLE ini
//     backup/world/<yyyy.MM.dd-HH.mm.ss>/ the game's own rolling backups (bIsUseBackupSaveData)
//   Pal/Saved/Config/<OS>Server/GameUserSettings.ini: DedicatedServerName=<world id> picks
//     the world. A name with no folder makes the server create a new world with that id.
//
// Every .sav is a 12-byte header + compressed GVAS. 1.0 writes "PlM" (Oodle), which Node
// can't decompress; older saves are "PlZ" (zlib). We only read the header.

import { SETTINGS_FILE, WORLD_OPTION_FILE, type ServerPlatform } from './constants'
import { joinPath, serverPaths, type FsProbe } from './paths'

export const WORLD_ID = /^[0-9A-F]{32}$/i

// ── GameUserSettings.ini: which world runs ──────────────────────────────────

export function readDedicatedServerName(gameUserSettings: string): string | null {
  const m = gameUserSettings.match(/^\s*DedicatedServerName\s*=\s*(\S*)\s*$/m)
  return m && m[1] ? m[1] : null
}

/**
 * GameUserSettings.ini with DedicatedServerName set (added under
 * [/Script/Pal.PalGameLocalSettings] when missing). Requires the server stopped: the server
 * writes this file when it shuts down.
 */
export function setDedicatedServerName(gameUserSettings: string, worldId: string): string {
  if (!WORLD_ID.test(worldId)) throw new Error('A world id is 32 hexadecimal characters')
  const eol = /\r\n/.test(gameUserSettings) ? '\r\n' : '\n'
  if (/^\s*DedicatedServerName\s*=.*$/m.test(gameUserSettings)) {
    return gameUserSettings.replace(/^(\s*DedicatedServerName\s*=).*$/m, `$1${worldId}`)
  }
  const section = '[/Script/Pal.PalGameLocalSettings]'
  const idx = gameUserSettings.indexOf(section)
  if (idx < 0) {
    const base = gameUserSettings.replace(/(\r?\n)*$/, '')
    return `${base}${base ? eol + eol : ''}${section}${eol}DedicatedServerName=${worldId}${eol}`
  }
  const lineEnd = gameUserSettings.indexOf('\n', idx)
  const at = lineEnd < 0 ? gameUserSettings.length : lineEnd + 1
  const prefix = lineEnd < 0 ? gameUserSettings + eol : gameUserSettings.slice(0, at)
  return `${prefix}DedicatedServerName=${worldId}${eol}${gameUserSettings.slice(at)}`
}

/** A new world id in the server's own format (uppercase hex). */
export function newWorldId(randomBytes: (n: number) => Uint8Array): string {
  return Array.from(randomBytes(16), b => b.toString(16).padStart(2, '0')).join('').toUpperCase()
}

// ── .sav headers ────────────────────────────────────────────────────────────

export type SavFormat = 'PlM' | 'PlZ' | 'CNK' | 'unknown'

export interface SavHeader {
  format: SavFormat
  /** 0x31 compressed once, 0x32 twice (zlib saves). */
  saveType: number
  uncompressedSize: number
  compressedSize: number
}

export function readSavHeader(bytes: Uint8Array): SavHeader | null {
  if (bytes.length < 12) return null
  const u32 = (o: number) => (bytes[o] | (bytes[o + 1] << 8) | (bytes[o + 2] << 16) | (bytes[o + 3] << 24)) >>> 0
  const magic = String.fromCharCode(bytes[8], bytes[9], bytes[10])
  const format: SavFormat = magic === 'PlM' || magic === 'PlZ' || magic === 'CNK' ? magic : 'unknown'
  return { format, saveType: bytes[11], uncompressedSize: u32(0), compressedSize: u32(4) }
}

// ── Worlds ──────────────────────────────────────────────────────────────────

export interface GameBackup {
  /** Folder name, yyyy.MM.dd-HH.mm.ss (server local time). */
  name: string
  /** ISO-like local time parsed from the name ("2026-12-03T13:05:37"). */
  takenAt: string | null
  path: string
}

export interface WorldInfo {
  id: string
  path: string
  /** DedicatedServerName points at it: this is the world the server loads. */
  active: boolean
  /** Level.sav exists. A brand-new world has none until its first save (seen: 50 s to 2+ min). */
  saved: boolean
  players: string[]
  hasWorldOption: boolean
  /** Renamed WorldOption files we (or someone) set aside. */
  disabledWorldOptions: string[]
  backups: GameBackup[]
  sizeBytes: number
  modifiedAtMs?: number
}

export function parseBackupName(name: string): string | null {
  const m = name.match(/^(\d{4})\.(\d{2})\.(\d{2})-(\d{2})\.(\d{2})\.(\d{2})$/)
  return m ? `${m[1]}-${m[2]}-${m[3]}T${m[4]}:${m[5]}:${m[6]}` : null
}

export function discoverServerWorlds(platform: ServerPlatform, serverDir: string, fs: FsProbe): WorldInfo[] {
  const p = serverPaths(platform, serverDir)
  const active = readDedicatedServerName(fs.readText(p.gameUserSettings) ?? '')
  const list = (dir: string) => fs.list?.(dir) ?? []
  const worlds: WorldInfo[] = []
  for (const e of list(p.saveRoot)) {
    if (!e.isDirectory || !WORLD_ID.test(e.name)) continue
    const dir = joinPath(platform, p.saveRoot, e.name)
    const files = list(dir)
    const level = files.find(f => f.name === 'Level.sav' && !f.isDirectory)
    const players = list(joinPath(platform, dir, 'Players'))
      .filter(f => !f.isDirectory && /^[0-9A-F]{32}\.sav$/i.test(f.name))
      .map(f => f.name.slice(0, 32).toUpperCase())
    const backupDir = joinPath(platform, dir, 'backup', 'world')
    const backups = list(backupDir)
      .filter(f => f.isDirectory)
      .map(f => ({ name: f.name, takenAt: parseBackupName(f.name), path: joinPath(platform, backupDir, f.name) }))
      .sort((a, b) => a.name.localeCompare(b.name))
    const size = files.filter(f => !f.isDirectory).reduce((s, f) => s + (f.size ?? 0), 0)
    worlds.push({
      id: e.name.toUpperCase(),
      path: dir,
      active: !!active && active.toUpperCase() === e.name.toUpperCase(),
      saved: !!level,
      players,
      hasWorldOption: files.some(f => f.name === WORLD_OPTION_FILE && !f.isDirectory),
      disabledWorldOptions: files.filter(f => f.name.startsWith(`${WORLD_OPTION_FILE}.`)).map(f => f.name),
      backups,
      sizeBytes: size,
      modifiedAtMs: level?.mtimeMs,
    })
  }
  return worlds.sort((a, b) => Number(b.active) - Number(a.active) || a.id.localeCompare(b.id))
}

// ── WorldOption.sav ─────────────────────────────────────────────────────────

export interface WorldOptionWarning {
  worldId: string
  path: string
  /** For the screen, plain words. */
  title: string
  message: string
  /** Settings that the file silently overrides, to show what's at stake. */
  overrides: string[]
  /** What the "Use my settings" button does (and how it's undone). */
  fix: { action: 'rename'; from: string; to: string; undo: string; requiresStopped: true }
}

/**
 * The warning for a world whose WorldOption.sav makes the server ignore PalWorldSettings.ini.
 * Verified on v1.0.5.102999: with the file present the server took ExpRate, raids, server name
 * and even the admin password from it (missing keys fell back to the game defaults, so the
 * REST API answered "Unauthorized (AdminPassword is empty)" and the join password was gone).
 */
export function worldOptionWarning(platform: ServerPlatform, world: WorldInfo, now: Date): WorldOptionWarning | null {
  if (!world.hasWorldOption) return null
  const from = joinPath(platform, world.path, WORLD_OPTION_FILE)
  const stamp = now.toISOString().replace(/[-:]/g, '').replace(/\..*$/, '').replace('T', '-')
  const to = `${from}.disabled-by-gamehub-${stamp}`
  return {
    worldId: world.id,
    path: from,
    title: 'This world ignores your server settings',
    message:
      'The world has its own settings file (WorldOption.sav, usually brought along from a co-op world). ' +
      'While it is there, the server ignores everything in the Configs tab, including the passwords, ' +
      'so the app can\'t save or stop the server safely. Set it aside to use your settings.',
    overrides: ['Every gameplay rate and rule', 'Server name and description', 'Join password', 'Admin password (the app needs it)', 'Max players'],
    fix: {
      action: 'rename', from, to, requiresStopped: true,
      undo: 'Rename the file back to WorldOption.sav (the app can do it) and restart the server.',
    },
  }
}

// ── Backups ─────────────────────────────────────────────────────────────────

export interface BackupPlan {
  /** Folders and files to copy, absolute. */
  include: string[]
  /** Inside the included folders, left out (the game's own backups are big and rebuildable). */
  exclude: string[]
  /** Copying while the server writes can catch a half-written Level.sav. */
  requiresStopped: boolean
  notes: string[]
}

/**
 * What a gamehub snapshot of a server holds. `running` = the server is up: then the caller
 * must call REST /save first and copy right after (an autosave every 30 s by default can still
 * land mid-copy, so restore is always from a stopped server).
 */
export function serverBackupPlan(platform: ServerPlatform, serverDir: string, worldId: string, o: { includeGameBackups?: boolean; running?: boolean } = {}): BackupPlan {
  const p = serverPaths(platform, serverDir)
  const world = joinPath(platform, p.saveRoot, worldId)
  const include = [world, p.settings, p.gameUserSettings, p.banlist]
  const exclude = o.includeGameBackups ? [] : [joinPath(platform, world, 'backup')]
  const notes: string[] = []
  if (o.running) notes.push('Save through the admin API right before copying; the server keeps running.')
  return { include, exclude, requiresStopped: false, notes }
}

/** What each save operation needs. Restoring/importing/switching while the server runs gets overwritten by its next save. */
export const SAVE_REQUIRES_STOPPED = {
  snapshot: false,
  restore: true,
  import: true,
  switchWorld: true,
  disableWorldOption: true,
  editSettings: true,
} as const

/** The settings file path for the warning text ("edit this, not that"). */
export function settingsPathFor(platform: ServerPlatform, serverDir: string): string {
  return joinPath(platform, serverPaths(platform, serverDir).configDir, SETTINGS_FILE)
}
