// Moving a co-op world (played in the game, hosted by a friend) onto a dedicated server.
//
// What we do: copy the world files, point the server at it, keep the server's own settings.
// What we don't do: edit .sav files. 1.0 saves are Oodle-compressed ("PlM"), which Node can't
// read or write, and the host-character fix rewrites ids inside Level.sav and the player
// files. The plan explains the choice and hands over exact inputs for a community tool.
// docs/PALWORLD.md section 8 has the reasoning and the tools.

import type { ModFileOp } from '../../../shared/games/types'
import { WORLD_OPTION_FILE, type ServerPlatform } from './constants'
import { joinPath, serverPaths, type FsProbe } from './paths'
import { COOP_HOST_UID, steamPlayerUid } from './playerUid'
import { WORLD_ID } from './saves'

export interface CoopWorldSource {
  /** The co-op world folder: <client SaveGames>/<SteamID64>/<world id>. */
  worldDir: string
  /** Path style of worldDir (a Proton prefix on Linux is still a Linux path). */
  platform: ServerPlatform
}

export interface MigrationInput {
  platform: ServerPlatform
  serverDir: string
  source: CoopWorldSource
  fs: FsProbe
  serverRunning: boolean
  /** Replace a server world with the same id (the core snapshots it first). */
  overwrite?: boolean
}

export type HostChoice = 'new-character' | 'community-tool'

export interface HostCharacterInfo {
  /** The world has a co-op host save (Players/000...001.sav). */
  present: boolean
  /** The host's SteamID64, from the account folder the world sits in. */
  hostSteamId?: string
  /** The save name the dedicated server will use for the host (checked formula, see playerUid.ts). */
  newUid?: string
  choices: Array<{ id: HostChoice; label: string; detail: string }>
}

export interface MigrationPlan {
  worldId: string
  /** Things that stop the plan (shown as errors). */
  blockers: string[]
  /** File operations for the core (allowed-path checked), in order. */
  ops: ModFileOp[]
  /** GameUserSettings.ini gets DedicatedServerName=<worldId> (saves.setDedicatedServerName). */
  setActiveWorld: string
  /** The core takes a snapshot of these before running ops. */
  snapshotFirst: string[]
  skipped: Array<{ file: string; why: string }>
  host: HostCharacterInfo
  /** Plain-language caveats, most important first. */
  caveats: string[]
}

const COPY = /^(Level\.sav|LevelMeta\.sav)$/
const PLAYER = /^[0-9A-F]{32}(_dps)?\.sav$/i

export function planCoopMigration(i: MigrationInput): MigrationPlan {
  const blockers: string[] = []
  const skipped: MigrationPlan['skipped'] = []
  const sep = i.source.platform === 'win32' ? /[\\/]/ : /\//
  const parts = i.source.worldDir.replace(/[\\/]+$/, '').split(sep)
  const worldId = (parts.at(-1) ?? '').toUpperCase()
  const account = parts.at(-2) ?? ''
  const hostSteamId = /^\d{17}$/.test(account) ? account : undefined
  if (!WORLD_ID.test(worldId)) blockers.push('That folder isn\'t a Palworld world (its name should be 32 letters and digits).')
  if (i.serverRunning) blockers.push('Stop the server first; it would overwrite the world when it saves.')

  const files = i.fs.list?.(i.source.worldDir) ?? []
  const players = i.fs.list?.(joinPath(i.source.platform, i.source.worldDir, 'Players')) ?? []
  if (!files.some(f => f.name === 'Level.sav')) blockers.push('The world has no Level.sav. Load it once in the game so it gets saved, then try again.')

  const sp = serverPaths(i.platform, i.serverDir)
  const target = joinPath(i.platform, sp.saveRoot, worldId)
  const exists = i.fs.exists(target)
  if (exists && !i.overwrite) blockers.push('The server already has a world with this id. Choose "Replace it" (a snapshot is taken first) or cancel.')

  const ops: ModFileOp[] = [{ op: 'mkdir', path: target }]
  const src = (...p: string[]) => joinPath(i.source.platform, i.source.worldDir, ...p)
  for (const f of files) {
    if (f.isDirectory) {
      if (f.name === 'backup') skipped.push({ file: 'backup/', why: 'The game\'s own rolling copies; not needed on the server.' })
      continue
    }
    if (COPY.test(f.name)) ops.push({ op: 'copy', from: src(f.name), to: joinPath(i.platform, target, f.name) })
    else if (f.name === WORLD_OPTION_FILE) skipped.push({ file: f.name, why: 'Would make the server ignore your settings, including the passwords the app needs.' })
    else if (f.name === 'LocalData.sav') skipped.push({ file: f.name, why: 'Only the game uses it (map pins, seen Pals); a server never reads it.' })
    else skipped.push({ file: f.name, why: 'Not part of a server world.' })
  }
  if (players.length) ops.push({ op: 'mkdir', path: joinPath(i.platform, target, 'Players') })
  for (const f of players) {
    if (!f.isDirectory && PLAYER.test(f.name)) ops.push({ op: 'copy', from: src('Players', f.name), to: joinPath(i.platform, target, 'Players', f.name) })
  }

  const hostPresent = players.some(f => f.name.toUpperCase() === `${COOP_HOST_UID}.SAV`)
  const newUid = hostSteamId ? steamPlayerUid(hostSteamId) : undefined
  const host: HostCharacterInfo = {
    present: hostPresent,
    ...(hostSteamId ? { hostSteamId } : {}),
    ...(newUid ? { newUid } : {}),
    choices: hostPresent
      ? [
          {
            id: 'new-character',
            label: 'The host starts a new character',
            detail: 'Nothing is edited. Everyone else keeps their character; the host\'s old one stays in the save but isn\'t used.',
          },
          {
            id: 'community-tool',
            label: 'Move the host\'s character with a community tool (advanced)',
            detail: `Not built into the app: it rewrites the save files. With the server stopped, run a tool that supports Palworld 1.0 saves on the server's copy of the world, moving player ${COOP_HOST_UID} to ${newUid ?? 'the host\'s new id (join once to see it)'}. Keep the snapshot the app takes.`,
          },
        ]
      : [],
  }

  const caveats: string[] = []
  if (hostPresent) caveats.push('In a co-op world the host\'s character is saved under a placeholder id. On a dedicated server the host gets a new id, so the game asks them to make a new character unless the character is moved.')
  caveats.push('Friends who joined the co-op world keep their characters (their ids don\'t change).')
  caveats.push('Guilds and base Pals can act up after a host character is moved: if base Pals stop working, have each player drop and pick up their Pals once.')
  caveats.push('The server uses its own settings from the Configs tab, not the co-op world\'s settings.')
  if (i.source.platform !== i.platform) caveats.push('The world comes from a different operating system; worlds are the same format on Windows and Linux, but check that everyone\'s character is there before playing on.')

  return {
    worldId,
    blockers,
    ops,
    setActiveWorld: worldId,
    snapshotFirst: exists ? [target] : [],
    skipped,
    host,
    caveats,
  }
}
