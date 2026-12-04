// A Satisfactory server's world: snapshots (the core's snapshot store), going back to one, and
// saves up and down through the server's API.
//
// The server keeps every world in ONE folder per user, shared by all servers on this PC
// (shared/saves.ts). So a snapshot holds the save files of this server's world (its session)
// only, read from each file's header, and nothing of other worlds or the per-port server
// settings. Going back to one puts those files back and takes this world's newer saves away
// (the server loads a world's newest save); the world as it was is kept first as an undo
// snapshot.

import { existsSync, openSync, readSync, closeSync, readdirSync, statSync, rmSync } from 'fs'
import { join } from 'path'
import type { CoreContext, SaveInfo, SaveProvider, SnapshotInfo } from '../../../shared/games/types'
import { createSnapshot, listSnapshots, restoreSnapshot, pruneSnapshots, deleteSnapshot, isSnapshotId, type SnapshotMeta } from '../../../core/main/backups/snapshots'
import { DEFAULT_RETENTION } from '../../../core/main/backups/retention'
import { readSaveHeader } from '../shared/saveHeader'
import { filesToClearAfterRestore, groupWorlds, snapshotEntries, SERVER_SAVES, worldOf, type SaveFileInfo, type WorldInfo } from '../shared/saves'
import type { StoredServer } from '../shared/storedServer'
import { getServer, listServers } from './store'
import { saveRootOf, snapshotsRoot } from './paths'

export const NOTHING_YET = "There's nothing to back up yet: this server's world hasn't been saved. Start the server once (the app makes the world), then try again."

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
export function setServerHooks(isRunning: (id: string) => boolean, save: (id: string) => Promise<boolean>) { running = isRunning; saveNow = save }

function headBytes(path: string, n = 4096): Uint8Array {
  const buf = Buffer.alloc(n)
  const fd = openSync(path, 'r')
  try { const got = readSync(fd, buf, 0, n, 0); return new Uint8Array(buf.subarray(0, got)) } finally { closeSync(fd) }
}

/** Every .sav in the servers' saves folder, with its header. */
export function saveFiles(ctx: CoreContext): SaveFileInfo[] {
  const root = saveRootOf(ctx)
  if (!root) return []
  const dir = join(root, SERVER_SAVES)
  if (!existsSync(dir)) return []
  const out: SaveFileInfo[] = []
  for (const name of readdirSync(dir)) {
    if (!/\.sav$/i.test(name)) continue
    try {
      const st = statSync(join(dir, name))
      if (!st.isFile()) continue
      out.push({ file: name, sizeBytes: st.size, mtimeMs: st.mtimeMs, header: readSaveHeader(headBytes(join(dir, name))) })
    } catch { /* gone or locked */ }
  }
  return out
}

export const worldOfServer = (ctx: CoreContext, s: StoredServer): WorldInfo | undefined => worldOf(saveFiles(ctx), s.sessionName)
export const allWorlds = (ctx: CoreContext) => groupWorlds(saveFiles(ctx))

function snapshotPaths(ctx: CoreContext, world: WorldInfo | undefined): string[] {
  const root = saveRootOf(ctx)
  if (!root || !world) return []
  const bp = join(root, 'blueprints', world.session)
  return snapshotEntries(world, existsSync(bp)).map(e => join(root, ...e.split('/')))
}

export interface TakeOptions { label?: string; manual?: boolean; undo?: boolean; extra?: Record<string, unknown> }

export function takeSnapshot(ctx: CoreContext, id: string, reason: string, o: TakeOptions = {}): Promise<SnapshotMeta | null> {
  return serial(id, async () => {
    const s = getServer(ctx, id)
    const live = running(id)
    // a running server saves first, so the copy has what's happening now
    if (live) await saveNow(id).catch(() => false)
    const root = saveRootOf(ctx)
    const world = worldOfServer(ctx, s)
    if (!root || !world) return null
    const meta = await createSnapshot(snapshotsRoot(ctx, id), { base: root, paths: snapshotPaths(ctx, world) }, {
      reason, ...o, tolerateVanishing: live, extra: { session: world.session, playSeconds: world.playSeconds, ...(o.extra || {}) },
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

export function restore(ctx: CoreContext, id: string, snapshotId: string): Promise<{ success: boolean; message?: string; undoId?: string; removed?: number }> {
  if (running(id)) return Promise.resolve({ success: false, message: 'Stop the server first: a running server would save over the restored world.' })
  if (!isSnapshotId(snapshotId)) return Promise.resolve({ success: false, message: 'Unknown snapshot.' })
  return serial(id, async () => {
    const s = getServer(ctx, id)
    const root = saveRootOf(ctx)
    if (!root) return { success: false, message: "The app can't find the saves folder on this PC." }
    const snaps = snapshotsRoot(ctx, id)
    const snap = listSnapshots(snaps).find(m => m.id === snapshotId)
    if (!snap) return { success: false, message: 'That snapshot is gone.' }
    const session = typeof snap.extra?.session === 'string' ? snap.extra.session : s.sessionName
    if (session.toLowerCase() !== s.sessionName.toLowerCase()) return { success: false, message: `That snapshot is of another world ("${session}"), not this server's.` }
    // the world as it is now, so going back can be undone
    const before = worldOfServer(ctx, s)
    const undo = before
      ? await createSnapshot(snaps, { base: root, paths: snapshotPaths(ctx, before) }, { reason: 'before-restore', undo: true, label: `Before going back to ${new Date(snap.createdAt).toLocaleString()}`, extra: { session: before.session } })
      : null
    await restoreSnapshot(snaps, snapshotId, { base: root })
    // this world's saves made after the snapshot would load instead of it: they go (the undo snapshot has them)
    const clear = filesToClearAfterRestore(worldOfServer(ctx, s), snap.entries)
    for (const rel of clear) rmSync(join(root, ...rel.split('/')), { force: true })
    return { success: true, ...(undo ? { undoId: undo.id } : {}), removed: clear.length }
  })
}

export function removeSnapshot(ctx: CoreContext, id: string, snapshotId: string) {
  return serial(id, async () => deleteSnapshot(snapshotsRoot(ctx, id), snapshotId))
}

export const satisfactorySaves: SaveProvider = {
  requiresStopped: { restore: true, import: true },
  list: async (ctx): Promise<SaveInfo[]> => {
    const files = saveFiles(ctx)
    return listServers(ctx).map(s => {
      const w = worldOf(files, s.sessionName)
      return { id: s.id, name: `${s.name} (${s.sessionName})`, profileId: s.id, ...(w ? { sizeBytes: w.sizeBytes, modifiedAt: new Date(w.newestAtMs).toISOString() } : {}) }
    })
  },
  snapshots: async (saveId, ctx) => snapshotList(ctx, saveId),
  snapshot: async (saveId, ctx) => {
    const m = await takeSnapshot(ctx, saveId, 'manual', { manual: true })
    return m ? { success: true } : { success: false, message: NOTHING_YET }
  },
  restore: async (saveId, snapshotId, ctx) => restore(ctx, saveId, snapshotId),
}
