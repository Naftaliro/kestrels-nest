// A Don't Starve Together server's snapshots (the core's snapshot store): the cluster's
// settings and admin lists and both worlds (each shard's save/ folder, world settings and mod
// list). Never the server token or the logs. Going back to one keeps what's there now first.
// A running server is asked to save first (c_save on the surface, which saves both worlds).
// The game's own rollback (its last few daily saves) is separate: "Roll back" on the Server tab.

import { existsSync } from 'fs'
import type { CoreContext, SaveInfo, SaveProvider, SnapshotInfo } from '../../../shared/games/types'
import { createSnapshot, listSnapshots, restoreSnapshot, pruneSnapshots, deleteSnapshot, isSnapshotId, type SnapshotMeta } from '../../../core/main/backups/snapshots'
import { DEFAULT_RETENTION } from '../../../core/main/backups/retention'
import { snapshotPaths } from '../shared/saves'
import { getServer, listServers } from './store'
import { snapshotsRoot } from './paths'
import { clusterPath, platformOf, worldExists } from './files'

export const NOTHING_YET = "There's nothing to back up yet: the world is made the first time the server starts. Start it once, then try again."

const chains = new Map<string, Promise<unknown>>()
function serial<T>(id: string, job: () => Promise<T>): Promise<T> {
  const prev = chains.get(id) || Promise.resolve()
  const next = prev.then(job, job)
  chains.set(id, next.catch(() => undefined))
  return next
}

let running: (id: string) => boolean = () => false
let saveNow: (id: string) => Promise<boolean> = async () => false
export function setServerHooks(isRunning: (id: string) => boolean, save: (id: string) => Promise<boolean>) { running = isRunning; saveNow = save }

export interface TakeOptions { label?: string; manual?: boolean; undo?: boolean; extra?: Record<string, unknown> }

export function takeSnapshot(ctx: CoreContext, id: string, reason: string, o: TakeOptions = {}): Promise<SnapshotMeta | null> {
  return serial(id, async () => {
    const s = getServer(ctx, id)
    if (!worldExists(ctx, s)) return null
    const live = running(id)
    if (live) await saveNow(id).catch(() => false)
    const base = clusterPath(ctx, s)
    const meta = await createSnapshot(snapshotsRoot(ctx, id), { base, paths: snapshotPaths(platformOf(ctx), s) }, { reason, ...o, tolerateVanishing: live, ...(o.extra ? { extra: o.extra } : {}) })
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
    const base = clusterPath(ctx, s)
    const undo = existsSync(base) && worldExists(ctx, s)
      ? await createSnapshot(root, { base, paths: snapshotPaths(platformOf(ctx), s) }, { reason: 'before-restore', undo: true, label: `Before going back to ${new Date(snap.createdAt).toLocaleString()}` })
      : null
    await restoreSnapshot(root, snapshotId, { base })
    return { success: true, ...(undo ? { undoId: undo.id } : {}) }
  })
}

export function removeSnapshot(ctx: CoreContext, id: string, snapshotId: string) {
  return serial(id, async () => deleteSnapshot(snapshotsRoot(ctx, id), snapshotId))
}

export const dstSaves: SaveProvider = {
  requiresStopped: { restore: true, import: true },
  list: async (ctx): Promise<SaveInfo[]> => listServers(ctx).map(s => ({ id: s.id, name: s.name, profileId: s.id })),
  snapshots: async (saveId, ctx) => snapshotList(ctx, saveId),
  snapshot: async (saveId, ctx) => {
    const m = await takeSnapshot(ctx, saveId, 'manual', { manual: true })
    return m ? { success: true } : { success: false, message: NOTHING_YET }
  },
  restore: async (saveId, snapshotId, ctx) => restore(ctx, saveId, snapshotId),
}
