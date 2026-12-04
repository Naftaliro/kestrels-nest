// A 7 Days to Die server's world: snapshots (the core's snapshot store, hard links for files
// that didn't change), going back to one (the world as it is now is kept first). A snapshot
// holds the save the server loads (Saves/<world>/<save name>), a random world it generated
// (GeneratedWorlds/<world>), serveradmin.xml and the server's serverconfig.xml. A running
// server is asked to save first (saveworld); a restore needs it stopped.

import { join } from 'path'
import type { CoreContext, SaveInfo, SaveProvider, SnapshotInfo } from '../../../shared/games/types'
import { createSnapshot, listSnapshots, restoreSnapshot, pruneSnapshots, deleteSnapshot, isSnapshotId, type SnapshotMeta } from '../../../core/main/backups/snapshots'
import { DEFAULT_RETENTION } from '../../../core/main/backups/retention'
import { findSave, listSaves, snapshotEntries, type SaveLocation } from '../shared/saves'
import type { StoredServer } from '../shared/storedServer'
import { getServer, listServers } from './store'
import { snapshotsRoot } from './paths'
import { realProbe, folderBytes } from './fsProbe'
import { readConfigValues } from './serverConfig'

export const NOTHING_YET = "There's nothing to back up yet: the server makes the world the first time it starts. Start it once, then try again."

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

export function activeSave(s: StoredServer, values: Record<string, string> = readConfigValues(s)): SaveLocation | null {
  if (!s.dataDir) return null
  return findSave(join, s.dataDir, values, realProbe)
}

export function savesOf(s: StoredServer) {
  return s.dataDir ? listSaves(join, s.dataDir, realProbe) : []
}

export function worldView(s: StoredServer) {
  const loc = activeSave(s)
  if (!loc) return null
  return { world: loc.world, game: loc.game, generated: !!loc.generatedDir, modifiedAtMs: loc.modifiedAtMs, sizeBytes: folderBytes(join(s.dataDir, loc.saveDir)) }
}

export interface TakeOptions { label?: string; manual?: boolean; undo?: boolean; extra?: Record<string, unknown> }

export function takeSnapshot(ctx: CoreContext, id: string, reason: string, o: TakeOptions = {}): Promise<SnapshotMeta | null> {
  return serial(id, async () => {
    const s = getServer(ctx, id)
    const live = running(id)
    // a running server saves first, so the copy is a finished save
    if (live) await saveNow(id).catch(() => false)
    const loc = activeSave(s)
    if (!loc) return null
    const meta = await createSnapshot(snapshotsRoot(ctx, id), { base: s.dataDir, paths: snapshotEntries(loc).map(p => join(s.dataDir, p)) }, {
      reason, ...o, tolerateVanishing: live, extra: { world: loc.world, game: loc.game, ...(o.extra || {}) },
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
    // what's there now (the save the snapshot is of, and the one the server would load), so the restore can be undone
    const now = activeSave(s)
    const paths = new Set([...snapshotEntries(now), ...snap.entries])
    const undo = await createSnapshot(root, { base: s.dataDir, paths: [...paths].map(p => join(s.dataDir, p)) }, {
      reason: 'before-restore', undo: true, label: `Before going back to ${new Date(snap.createdAt).toLocaleString()}`, extra: now ? { world: now.world, game: now.game } : {},
    })
    await restoreSnapshot(root, snapshotId, { base: s.dataDir })
    return { success: true, ...(undo ? { undoId: undo.id } : {}) }
  })
}

export function removeSnapshot(ctx: CoreContext, id: string, snapshotId: string) {
  return serial(id, async () => deleteSnapshot(snapshotsRoot(ctx, id), snapshotId))
}

export const sevenDaysSaves: SaveProvider = {
  requiresStopped: { restore: true },
  list: async (ctx): Promise<SaveInfo[]> => listServers(ctx).map(s => {
    const loc = activeSave(s)
    return { id: s.id, name: s.name, profileId: s.id, ...(loc?.modifiedAtMs ? { modifiedAt: new Date(loc.modifiedAtMs).toISOString() } : {}) }
  }),
  snapshots: async (saveId, ctx) => snapshotList(ctx, saveId),
  snapshot: async (saveId, ctx) => {
    const m = await takeSnapshot(ctx, saveId, 'manual', { manual: true })
    return m ? { success: true } : { success: false, message: NOTHING_YET }
  },
  restore: async (saveId, snapshotId, ctx) => restore(ctx, saveId, snapshotId),
}
