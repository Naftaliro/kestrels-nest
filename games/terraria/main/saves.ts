// A Terraria server's world: snapshots (the core's snapshot store) of the world file with its
// tModLoader half (.twld) and the game's own .bak files, plus serverconfig.txt and the ban
// list; going back to one (what's there now is kept first); the worlds in the server's folder;
// and bringing in a world from the player's own Terraria or tModLoader, or from another server.

import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'fs'
import { basename, join } from 'path'
import type { CoreContext, SaveInfo, SaveProvider, SnapshotInfo } from '../../../shared/games/types'
import { createSnapshot, deleteSnapshot, isSnapshotId, listSnapshots, pruneSnapshots, restoreSnapshot, type SnapshotMeta } from '../../../core/main/backups/snapshots'
import { DEFAULT_RETENTION } from '../../../core/main/backups/retention'
import { trackWork } from '../../../core/main/mods/modWork'
import { layoutOf, type StoredServer } from '../shared/storedServer'
import { worldFamily, sizeOf, versionLabel, canLoad } from '../shared/worldFile'
import { planAutocreate, worldFileName, type NewWorldOptions } from '../shared/worldGen'
import { clientFolders } from '../shared/clientPaths'
import { WORLD_VERSION, type ServerPlatform } from '../shared/constants'
import { getServer, listServers, patchServer } from './store'
import { snapshotsRoot } from './paths'
import { platformOf, prepare, worldHeaderOf } from './server'

export const NOTHING_YET = "There's nothing to back up yet: the world is made the first time the server starts."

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

export interface WorldView {
  file: string
  name: string
  sizeBytes: number
  modifiedAtMs: number
  version?: number
  versionLabel?: string
  size?: string
  difficulty?: string
  seed?: string
  modded: boolean
  active?: boolean
  /** a tModLoader server can't load it (made by a newer Terraria) */
  tooNew?: boolean
}

function worldView(dir: string, file: string, variant?: StoredServer['variant']): WorldView | null {
  const p = join(dir, file)
  let st
  try { st = statSync(p) } catch { return null }
  if (!st.isFile()) return null
  const h = worldHeaderOf(p)
  const fam = worldFamily(file)
  return {
    file, name: h?.name || fam?.base || file, sizeBytes: st.size + (existsSync(join(dir, `${fam?.base}.twld`)) ? statSync(join(dir, `${fam?.base}.twld`)).size : 0), modifiedAtMs: st.mtimeMs,
    ...(h ? { version: h.version, versionLabel: versionLabel(h.version), size: h.size === 'custom' ? `${h.width}x${h.height}` : h.size, ...(h.difficulty ? { difficulty: h.difficulty } : {}), ...(h.seed ? { seed: h.seed } : {}) } : {}),
    modded: !!fam && existsSync(join(dir, `${fam.base}.twld`)),
    ...(variant === 'tmodloader' && h && !canLoad(h.version, WORLD_VERSION.tml144) ? { tooNew: true } : {}),
  }
}

export function worldsIn(dir: string, variant?: StoredServer['variant']): WorldView[] {
  if (!existsSync(dir)) return []
  let names: string[] = []
  try { names = readdirSync(dir).filter(n => /\.wld$/i.test(n)) } catch { return [] }
  return names.map(n => worldView(dir, n, variant)).filter((w): w is WorldView => !!w).sort((a, b) => b.modifiedAtMs - a.modifiedAtMs)
}

export function serverWorlds(ctx: CoreContext, s: StoredServer): WorldView[] {
  const l = layoutOf(platformOf(ctx), s)
  return worldsIn(l.worldsDir, s.variant).map(w => ({ ...w, active: w.file === s.worldFile }))
}

export function activeWorld(ctx: CoreContext, s: StoredServer): WorldView | undefined {
  return serverWorlds(ctx, s).find(w => w.active)
}

/** What a snapshot holds: the world it loads (all its parts), the settings and the ban list. */
export function snapshotPaths(platform: ServerPlatform, s: StoredServer): string[] {
  const l = layoutOf(platform, s)
  const fam = worldFamily(s.worldFile)
  const parts = fam ? [...fam.files, `${fam.base}.wld.bak2`, `${fam.base}.twld.bak2`] : [s.worldFile]
  return [...parts.map(f => join(l.worldsDir, f)), l.configFile, l.banlist]
}

export interface TakeOptions { label?: string; manual?: boolean; undo?: boolean; extra?: Record<string, unknown> }

export function takeSnapshot(ctx: CoreContext, id: string, reason: string, o: TakeOptions = {}): Promise<SnapshotMeta | null> {
  return serial(id, async () => {
    const s = getServer(ctx, id)
    const platform = platformOf(ctx)
    const live = running(id)
    // a running server saves first, so the copy is a finished save
    if (live) await saveNow(id).catch(() => false)
    if (!existsSync(layoutOf(platform, s).worldPath)) return null
    // the world's own name (from its header, "My World"), not only its file name ("My_World.wld")
    const worldName = activeWorld(ctx, s)?.name
    const meta = await createSnapshot(snapshotsRoot(ctx, id), { base: s.installDir, paths: snapshotPaths(platform, s) }, {
      reason, ...o, tolerateVanishing: live, extra: { world: s.worldFile, ...(worldName ? { worldName } : {}), ...(o.extra || {}) },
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
  if (!isSnapshotId(snapshotId)) return Promise.resolve({ success: false, message: 'Unknown backup.' })
  return serial(id, async () => {
    const s = getServer(ctx, id)
    const platform = platformOf(ctx)
    const root = snapshotsRoot(ctx, id)
    const snap = listSnapshots(root).find(m => m.id === snapshotId)
    if (!snap) return { success: false, message: 'That backup is gone.' }
    const undo = existsSync(layoutOf(platform, s).worldPath)
      ? await createSnapshot(root, { base: s.installDir, paths: snapshotPaths(platform, s) }, { reason: 'before-restore', undo: true, label: `Before going back to ${new Date(snap.createdAt).toLocaleString()}`, extra: { world: s.worldFile } })
      : null
    await restoreSnapshot(root, snapshotId, { base: s.installDir })
    // a snapshot of another world: the server loads that one now
    const w = typeof snap.extra?.world === 'string' ? snap.extra.world : null
    if (w && w !== s.worldFile && worldFamily(w)) patchServer(ctx, id, { worldFile: w, newWorld: undefined })
    return { success: true, ...(undo ? { undoId: undo.id } : {}) }
  })
}

export function removeSnapshot(ctx: CoreContext, id: string, snapshotId: string) {
  return serial(id, async () => deleteSnapshot(snapshotsRoot(ctx, id), snapshotId))
}

// ── worlds from elsewhere ──

export interface WorldSource { from: 'terraria' | 'tmodloader' | 'server'; label: string; dir: string; serverId?: string }

/** Where the player's own worlds are (and the app's other servers'). */
export function worldSources(ctx: CoreContext, home: string, documents?: string): WorldSource[] {
  const out: WorldSource[] = []
  if (ctx.os !== 'darwin') {
    const c = clientFolders(ctx.os, home, { ...(documents ? { documents } : {}), ...(process.env.XDG_DATA_HOME ? { xdgDataHome: process.env.XDG_DATA_HOME } : {}) })
    out.push({ from: 'terraria', label: 'Your Terraria worlds', dir: c.worlds }, { from: 'tmodloader', label: 'Your tModLoader worlds', dir: c.tmlWorlds })
    for (const s of listServers(ctx)) out.push({ from: 'server', label: `Server "${s.name}"`, dir: layoutOf(ctx.os, s).worldsDir, serverId: s.id })
  }
  return out
}

/**
 * Copy a world (all its parts) into the server's Worlds folder and load it from now on. The
 * world's own file name is kept; one already there with that name is snapshotted first.
 */
export function importWorld(ctx: CoreContext, s: StoredServer, sources: WorldSource[], sourceIndex: number, file: string): Promise<{ success: boolean; message?: string; worldFile?: string }> {
  if (running(s.id)) return Promise.resolve({ success: false, message: 'Stop the server first.' })
  const src = sources[sourceIndex]
  const fam = worldFamily(basename(file))
  if (!src || !fam || basename(file) !== file) return Promise.resolve({ success: false, message: 'Pick a world from the list.' })
  if (src.serverId === s.id) return Promise.resolve({ success: false, message: 'That world is already on this server.' })
  const from = join(src.dir, file)
  const h = worldHeaderOf(from)
  if (!h) return Promise.resolve({ success: false, message: "That file isn't a Terraria world (or it's damaged)." })
  if (s.variant === 'tmodloader' && !canLoad(h.version, WORLD_VERSION.tml144)) {
    return Promise.resolve({ success: false, message: `That world was saved by ${versionLabel(h.version)}; tModLoader is still on Terraria 1.4.4 and can't load it.` })
  }
  // listed as running while it copies, so closing the app asks first
  return serial(s.id, () => trackWork('world', `Bringing in ${h.name}`, async () => {
    const platform = platformOf(ctx)
    const l = layoutOf(platform, s)
    mkdirSync(l.worldsDir, { recursive: true })
    const target: StoredServer = { ...s, worldFile: file }
    if (existsSync(join(l.worldsDir, file))) {
      await createSnapshot(snapshotsRoot(ctx, s.id), { base: s.installDir, paths: snapshotPaths(platform, target) }, { reason: 'before-import', undo: true, label: `Before bringing in another "${fam.base}"`, extra: { world: file } })
    }
    let copied = 0
    for (const part of fam.files) {
      const p = join(src.dir, part)
      if (existsSync(p)) { copyFileSync(p, join(l.worldsDir, part)); copied++ }
    }
    patchServer(ctx, s.id, { worldFile: file, newWorld: undefined })
    const notes: string[] = []
    if (s.variant === 'vanilla' && existsSync(join(src.dir, `${fam.base}.twld`))) notes.push(' It was a modded world: the modded parts stay in its .twld, which a vanilla server ignores.')
    return { success: true, worldFile: file, message: `"${h.name}" (${sizeOf(h.width)}, ${copied} file${copied === 1 ? '' : 's'}) is now this server's world.${notes.join('')}` }
  }))
}

/** A new world for the server's next start (it makes it with these settings). */
export function planNewWorld(ctx: CoreContext, s: StoredServer, w: NewWorldOptions): StoredServer {
  const plan = planAutocreate(w)
  const l = layoutOf(platformOf(ctx), s)
  // a world file name that isn't taken in this server's folder
  let file = worldFileName(w.name)
  for (let n = 2; existsSync(join(l.worldsDir, file)) && n < 100; n++) file = worldFileName(`${w.name} ${n}`)
  const next = patchServer(ctx, s.id, { worldFile: file, newWorld: { ...w, seedCode: plan.seed } })
  // the difficulty a word seed can't carry goes into the config file
  prepare(ctx, next)
  let text = ''
  try { text = readFileSync(l.configFile, 'utf-8') } catch { /* made by prepare */ }
  const line = `difficulty=${plan.configDifficulty}`
  writeFileSync(l.configFile, /^difficulty=.*$/m.test(text) ? text.replace(/^difficulty=.*$/m, line) : `${text.replace(/\n?$/, '\n')}${line}\n`)
  return next
}

/** Load another world that's already in the server's folder. */
export function useWorld(ctx: CoreContext, s: StoredServer, file: string) {
  if (running(s.id)) throw new Error('Stop the server first.')
  if (!worldFamily(file) || basename(file) !== file) throw new Error('Pick a world from the list.')
  if (!existsSync(join(layoutOf(platformOf(ctx), s).worldsDir, file))) throw new Error('That world is gone.')
  return patchServer(ctx, s.id, { worldFile: file, newWorld: undefined })
}

export const terrariaSaves: SaveProvider = {
  requiresStopped: { restore: true, import: true },
  list: async (ctx): Promise<SaveInfo[]> => listServers(ctx).map(s => {
    let w: WorldView | undefined
    try { w = activeWorld(ctx, s) } catch { /* not on this OS */ }
    return { id: s.id, name: `${s.name}${w ? ` (${w.name})` : ''}`, profileId: s.id, ...(w ? { sizeBytes: w.sizeBytes, modifiedAt: new Date(w.modifiedAtMs).toISOString() } : {}) }
  }),
  snapshots: async (saveId, ctx) => snapshotList(ctx, saveId),
  snapshot: async (saveId, ctx) => {
    const m = await takeSnapshot(ctx, saveId, 'manual', { manual: true })
    return m ? { success: true } : { success: false, message: NOTHING_YET }
  },
  restore: async (saveId, snapshotId, ctx) => restore(ctx, saveId, snapshotId),
}
