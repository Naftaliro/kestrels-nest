// A Palworld server's world: snapshots (the core's snapshot store), going back to one (the
// world as it is now is kept first), and which world the server loads. A snapshot holds the
// world's Level.sav, LevelMeta.sav, Players/ and any WorldOption.sav, plus the settings files
// and the ban list; never the game's own backup/ folder (it stays where it is, and keeps
// working alongside ours). A brand-new world has nothing to snapshot until the server first
// saves it (about a minute after the first start).

import { existsSync } from 'fs'
import { join } from 'path'
import type { CoreContext, SaveInfo, SaveProvider, SnapshotInfo } from '../../../shared/games/types'
import { createSnapshot, listSnapshots, restoreSnapshot, pruneSnapshots, deleteSnapshot, isSnapshotId, type SnapshotMeta } from '../../../core/main/backups/snapshots'
import { DEFAULT_RETENTION } from '../../../core/main/backups/retention'
import { discoverServerWorlds, readDedicatedServerName, type WorldInfo } from '../shared/saves'
import { serverPaths, joinPath } from '../shared/paths'
import { WORLD_OPTION_FILE } from '../shared/constants'
import type { StoredServer } from '../shared/storedServer'
import { getServer, listServers } from './store'
import { snapshotsRoot } from './paths'
import { realProbe } from './fsProbe'
import { platformOf } from './settingsFile'

export const NOTHING_YET = "There's nothing to back up yet: a brand-new world is first saved about a minute after the server starts. Try again once it has run for a bit."

// one snapshot job at a time per server (an automatic one never races a restore)
const chains = new Map<string, Promise<unknown>>()
function serial<T>(id: string, job: () => Promise<T>): Promise<T> {
  const prev = chains.get(id) || Promise.resolve()
  const next = prev.then(job, job)
  chains.set(id, next.catch(() => undefined))
  return next
}

let running: (id: string) => boolean = () => false
let saveNow: (id: string) => Promise<boolean> = async () => false
// the server module tells this which servers run, and how to ask one to save right now
export function setServerHooks(isRunning: (id: string) => boolean, save: (id: string) => Promise<boolean>) { running = isRunning; saveNow = save }

export function worldsOf(ctx: CoreContext, s: StoredServer): WorldInfo[] {
  return discoverServerWorlds(platformOf(ctx), s.installDir, realProbe)
}

/** The world id the server loads (GameUserSettings.ini), null before its first start. */
export function activeWorldId(ctx: CoreContext, s: StoredServer): string | null {
  const p = serverPaths(platformOf(ctx), s.installDir).gameUserSettings
  return readDedicatedServerName(realProbe.readText(p) ?? '')
}

export function activeWorld(ctx: CoreContext, s: StoredServer): WorldInfo | undefined {
  const id = activeWorldId(ctx, s)
  return worldsOf(ctx, s).find(w => w.id === id?.toUpperCase())
}

/** What a snapshot of this world holds (paths inside the install folder). */
export function snapshotPaths(ctx: CoreContext, s: StoredServer, worldId: string): string[] {
  const plat = platformOf(ctx)
  const p = serverPaths(plat, s.installDir)
  const world = joinPath(plat, p.saveRoot, worldId)
  const inWorld = ['Level.sav', 'LevelMeta.sav', 'Players', WORLD_OPTION_FILE].map(n => joinPath(plat, world, n))
  return [...inWorld, p.settings, p.gameUserSettings, p.banlist]
}

export interface TakeOptions { label?: string; manual?: boolean; undo?: boolean; extra?: Record<string, unknown> }

export function takeSnapshot(ctx: CoreContext, id: string, reason: string, o: TakeOptions = {}): Promise<SnapshotMeta | null> {
  return serial(id, async () => {
    const s = getServer(ctx, id)
    const live = running(id)
    // a running server saves first, so the copy is a finished save
    if (live) await saveNow(id).catch(() => false)
    const worldId = activeWorldId(ctx, s)
    if (!worldId || !existsSync(join(serverPaths(platformOf(ctx), s.installDir).saveRoot, worldId, 'Level.sav'))) return null
    const meta = await createSnapshot(snapshotsRoot(ctx, id), { base: s.installDir, paths: snapshotPaths(ctx, s, worldId) }, {
      reason, ...o, tolerateVanishing: live, extra: { world: worldId, ...(o.extra || {}) },
    })
    pruneSnapshots(snapshotsRoot(ctx, id), { ...DEFAULT_RETENTION, keepLast: s.snapshots.keepLast, dailyDays: s.snapshots.dailyDays })
    return meta
  })
}

export type SnapshotView = SnapshotInfo & { reason: string; files: number; extra?: Record<string, unknown>; manual?: boolean }

export function snapshotList(ctx: CoreContext, id: string): SnapshotView[] {
  return listSnapshots(snapshotsRoot(ctx, id)).map(m => ({
    id: m.id, saveId: id, createdAt: m.createdAt, sizeBytes: m.sizeBytes, reason: m.reason, files: m.files,
    ...(m.label ? { label: m.label } : {}), ...(m.undo ? { undo: true } : {}), ...(m.manual ? { manual: true } : {}), ...(m.extra ? { extra: m.extra } : {}),
  }))
}

export function restore(ctx: CoreContext, id: string, snapshotId: string): Promise<{ success: boolean; message?: string; undoId?: string }> {
  if (running(id)) return Promise.resolve({ success: false, message: 'Stop the server first: a running server would save over the restored world.' })
  if (!isSnapshotId(snapshotId)) return Promise.resolve({ success: false, message: 'Unknown snapshot.' })
  return serial(id, async () => {
    const s = getServer(ctx, id)
    const root = snapshotsRoot(ctx, id)
    const snap = listSnapshots(root).find(m => m.id === snapshotId)
    if (!snap) return { success: false, message: 'That snapshot is gone.' }
    // what's there now, so the restore can be undone
    const worldNow = activeWorldId(ctx, s)
    const undo = worldNow
      ? await createSnapshot(root, { base: s.installDir, paths: snapshotPaths(ctx, s, worldNow) }, { reason: 'before-restore', undo: true, label: `Before going back to ${new Date(snap.createdAt).toLocaleString()}`, extra: { world: worldNow } })
      : null
    await restoreSnapshot(root, snapshotId, { base: s.installDir })
    return { success: true, ...(undo ? { undoId: undo.id } : {}) }
  })
}

export function removeSnapshot(ctx: CoreContext, id: string, snapshotId: string) {
  return serial(id, async () => deleteSnapshot(snapshotsRoot(ctx, id), snapshotId))
}

export const palworldSaves: SaveProvider = {
  requiresStopped: { restore: true, import: true },
  list: async (ctx): Promise<SaveInfo[]> => listServers(ctx).map(s => {
    const w = activeWorld(ctx, s)
    return { id: s.id, name: s.name, profileId: s.id, ...(w ? { sizeBytes: w.sizeBytes } : {}), ...(w?.modifiedAtMs ? { modifiedAt: new Date(w.modifiedAtMs).toISOString() } : {}) }
  }),
  snapshots: async (saveId, ctx) => snapshotList(ctx, saveId),
  snapshot: async (saveId, ctx) => {
    const m = await takeSnapshot(ctx, saveId, 'manual', { manual: true })
    return m ? { success: true } : { success: false, message: NOTHING_YET }
  },
  restore: async (saveId, snapshotId, ctx) => restore(ctx, saveId, snapshotId),
}
