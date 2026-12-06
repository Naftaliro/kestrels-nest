// A Valheim server's worlds: snapshots (the core's snapshot store), restore with an undo
// snapshot first, and bringing a world in from the game on this PC.

import { existsSync, readdirSync, statSync, promises as fsp } from 'fs'
import { join, basename } from 'path'
import type { CoreContext, SaveInfo, SaveProvider, SnapshotInfo } from '../../../shared/games/types'
import { trackWork } from '../../../core/main/mods/modWork'
import { createSnapshot, listSnapshots, restoreSnapshot, pruneSnapshots, deleteSnapshot, isSnapshotId, type SnapshotMeta } from '../../../core/main/backups/snapshots'
import { DEFAULT_RETENTION } from '../../../core/main/backups/retention'
import { discoverWorlds, planWorldUpload, serverDataPaths, type WorldInfo } from '../shared/worlds'
import type { DirEntry } from '../shared/types'
import { getServer, listServers } from './store'
import { saveDirOf, snapshotsRoot } from './paths'

// one snapshot job at a time per server (an automatic one never races a restore)
const chains = new Map<string, Promise<unknown>>()
function serial<T>(id: string, job: () => Promise<T>): Promise<T> {
  const prev = chains.get(id) || Promise.resolve()
  const next = prev.then(job, job)
  chains.set(id, next.catch(() => undefined))
  return next
}

let running: (id: string) => boolean = () => false
export function setRunningCheck(fn: (id: string) => boolean) { running = fn }

export function takeSnapshot(ctx: CoreContext, id: string, reason: string, o: { label?: string; manual?: boolean; undo?: boolean; tolerateVanishing?: boolean; extra?: Record<string, unknown> } = {}): Promise<SnapshotMeta | null> {
  return serial(id, async () => {
    const s = getServer(ctx, id)
    const base = saveDirOf(ctx, s)
    if (!existsSync(base)) return null
    const plat = ctx.os === 'win32' ? 'win32' : 'linux'
    const meta = await createSnapshot(snapshotsRoot(ctx, id), { base, paths: serverDataPaths(base, plat) }, {
      // which world it holds, for the Saves list (a backup made by hand said nothing)
      reason, ...o, extra: { world: s.world, ...o.extra }, tolerateVanishing: o.tolerateVanishing ?? running(id),
    })
    pruneSnapshots(snapshotsRoot(ctx, id), { ...DEFAULT_RETENTION, keepLast: s.snapshots.keepLast, dailyDays: s.snapshots.dailyDays })
    return meta
  })
}

export function snapshotList(ctx: CoreContext, id: string): Array<SnapshotInfo & { reason: string; files: number; extra?: Record<string, unknown>; manual?: boolean }> {
  return listSnapshots(snapshotsRoot(ctx, id)).map(m => ({
    id: m.id, saveId: id, createdAt: m.createdAt, sizeBytes: m.sizeBytes, reason: m.reason, files: m.files,
    ...(m.label ? { label: m.label } : {}), ...(m.undo ? { undo: true } : {}), ...(m.manual ? { manual: true } : {}), ...(m.extra ? { extra: m.extra } : {}),
  }))
}

export function restore(ctx: CoreContext, id: string, snapshotId: string): Promise<{ success: boolean; message?: string; undoId?: string }> {
  if (running(id)) return Promise.resolve({ success: false, message: 'Stop the server first: a running server would save over the restored world.' })
  if (!isSnapshotId(snapshotId)) return Promise.resolve({ success: false, message: 'Unknown backup.' })
  return serial(id, async () => {
    const s = getServer(ctx, id)
    const root = snapshotsRoot(ctx, id)
    const snap = listSnapshots(root).find(m => m.id === snapshotId)
    if (!snap) return { success: false, message: 'That backup is gone.' }
    const base = saveDirOf(ctx, s)
    const plat = ctx.os === 'win32' ? 'win32' : 'linux'
    // what's there now, so the restore can be undone (labelled like the other games' undo points)
    const undo = existsSync(base) ? await createSnapshot(root, { base, paths: serverDataPaths(base, plat) }, {
      reason: 'before-restore', undo: true, extra: { world: s.world },
      label: `Before going back to ${new Date(snap.createdAt).toLocaleString()}`,
    }) : null
    await restoreSnapshot(root, snapshotId, { base })
    return { success: true, ...(undo ? { undoId: undo.id } : {}) }
  })
}

export function removeSnapshot(ctx: CoreContext, id: string, snapshotId: string) {
  return serial(id, async () => deleteSnapshot(snapshotsRoot(ctx, id), snapshotId))
}

// ── worlds in a save folder ──

function entriesOf(dir: string): DirEntry[] {
  if (!existsSync(dir)) return []
  return readdirSync(dir, { withFileTypes: true }).map(e => {
    const full = join(dir, e.name)
    let size = 0
    let mtimeMs: number | undefined
    try { const st = statSync(full); size = st.size; mtimeMs = st.mtimeMs } catch { /* gone */ }
    return { name: e.name, isDirectory: e.isDirectory(), size, mtimeMs }
  })
}

export function worldsIn(saveDir: string): WorldInfo[] {
  const wl = join(saveDir, 'worlds_local')
  return discoverWorlds(entriesOf(wl), name => entriesOf(join(wl, name)))
}

// A world from the game on this PC (or any save folder) copied into a server's save folder.
// The server must be stopped; what it replaces goes into an undo snapshot first
export async function uploadWorld(ctx: CoreContext, id: string, sourceSaveDir: string, worldName: string, useIt: boolean): Promise<{ success: boolean; message?: string; warnings?: string[] }> {
  if (running(id)) return { success: false, message: 'Stop the server first.' }
  const world = worldsIn(sourceSaveDir).find(w => w.name === worldName)
  if (!world) return { success: false, message: `There's no world called ${worldName} there.` }
  // listed as running while it copies, so closing the app asks first
  return serial(id, () => trackWork('world', `Bringing in ${worldName}`, async () => {
    const s = getServer(ctx, id)
    const base = saveDirOf(ctx, s)
    const plat = ctx.os === 'win32' ? 'win32' : 'linux'
    const plan = planWorldUpload(world, sourceSaveDir, base, entriesOf(join(base, 'worlds_local')), plat)
    if (existsSync(base)) await createSnapshot(snapshotsRoot(ctx, id), { base, paths: serverDataPaths(base, plat) }, { reason: 'before-upload', undo: true, label: `Before bringing in ${worldName}` })
    for (const op of plan.ops) {
      await fsp.rm(op.to, { recursive: true, force: true })
      await fsp.cp(op.from, op.to, { recursive: true, preserveTimestamps: true })
    }
    if (useIt && s.world !== plan.worldArg) {
      const { updateServer } = await import('./store')
      updateServer(ctx, id, { world: plan.worldArg })
    }
    return { success: true, warnings: plan.warnings }
  }))
}

export const valheimSaves: SaveProvider = {
  requiresStopped: { restore: true, import: true },
  list: async (ctx): Promise<SaveInfo[]> => listServers(ctx).map(s => {
    const w = worldsIn(saveDirOf(ctx, s)).find(x => x.name === s.world)
    return { id: s.id, name: `${s.world} (${s.name})`, profileId: s.id, ...(w ? { sizeBytes: w.sizeBytes } : {}), ...(w?.lastModifiedMs ? { modifiedAt: new Date(w.lastModifiedMs).toISOString() } : {}) }
  }),
  snapshots: async (saveId, ctx) => snapshotList(ctx, saveId),
  snapshot: async (saveId, ctx) => {
    const m = await takeSnapshot(ctx, saveId, 'manual', { manual: true })
    return m ? { success: true } : { success: false, message: "There's nothing to back up yet: the server hasn't saved a world." }
  },
  restore: async (saveId, snapshotId, ctx) => restore(ctx, saveId, snapshotId),
  import: async (source, ctx, saveId) => {
    if (!saveId) return { success: false, message: 'Pick the server to bring the world into.' }
    // source: a world folder inside a worlds_local folder
    const worldDir = source.replace(/[\\/]+$/, '')
    const saveDir = join(worldDir, '..', '..')
    return uploadWorld(ctx, saveId, saveDir, basename(worldDir), true)
  },
}
