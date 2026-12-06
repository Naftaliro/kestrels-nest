// Snapshots of a game's save files (a server's worlds and player lists), for any game:
//
//   <root>/<id>/files/<path relative to the save folder>   a full copy
//   <root>/<id>/meta.json                                   written last: no meta, no snapshot
//
// A file that hasn't changed since the snapshot before (same size and modified time, and that
// time well before the snapshot before was taken: see LINK_MARGIN_MS) is a hard link to that
// snapshot's copy, so 24 snapshots of a world where only the database
// changes don't take 24 copies of every chunk. Links only ever go between snapshots, never to
// the live files (the game writes into those). Where links don't work (FAT drives) files are
// copied. Each snapshot is still complete on its own.
//
// Restoring copies the snapshot next to the live files first, then swaps each top-level
// entry with a rename, so a failure half way leaves the old files in place. The caller makes
// an undo snapshot before restoring (SaveProvider.restore's rule). No Electron in here.

import { promises as fsp, existsSync, readFileSync, readdirSync, rmSync, statSync, type Stats } from 'fs'
import { join, relative, dirname, isAbsolute, sep } from 'path'
import { planRetention, type RetentionPolicy } from './retention'
import { trackWork } from '../mods/modWork'

export interface SnapshotSource {
  // the save folder everything is relative to
  base: string
  // files and folders inside base to include (ones that don't exist are skipped)
  paths: string[]
}

export interface SnapshotMeta {
  format: 'gh-snapshot'
  version: 1
  id: string
  createdAt: string
  // the PC's clock when it was taken (ms), for telling unchanged files apart (createdAt can be
  // given by the caller); older snapshots don't have it and use createdAt
  takenAt?: number
  reason: string
  label?: string
  // the top-level paths it holds, relative to the save folder, with /
  entries: string[]
  files: number
  sizeBytes: number
  // files shared with the snapshot before (hard links)
  linked: number
  manual?: boolean
  undo?: boolean
  // anything the game wants to remember (the world name, players online)
  extra?: Record<string, unknown>
}

export interface CreateOptions {
  reason: string
  label?: string
  manual?: boolean
  undo?: boolean
  extra?: Record<string, unknown>
  // the game may delete files while this copies (a running server's save): skip those
  tolerateVanishing?: boolean
  now?: Date
}

const ID = /^\d{8}-\d{6}-\d{3}_[a-z0-9-]{1,32}$/

export function isSnapshotId(id: unknown): id is string {
  return typeof id === 'string' && ID.test(id)
}

export function snapshotId(now: Date, reason: string): string {
  const p = (n: number, w = 2) => String(n).padStart(w, '0')
  const r = reason.toLowerCase().replace(/[^a-z0-9-]+/g, '-').slice(0, 32) || 'snapshot'
  return `${now.getFullYear()}${p(now.getMonth() + 1)}${p(now.getDate())}-${p(now.getHours())}${p(now.getMinutes())}${p(now.getSeconds())}-${p(now.getMilliseconds(), 3)}_${r}`
}

const toRel = (base: string, p: string) => relative(base, p).split(sep).join('/')

function insideBase(base: string, p: string): boolean {
  const r = relative(base, p)
  return !!r && !r.startsWith('..') && !isAbsolute(r)
}

async function statOrNull(p: string): Promise<Stats | null> {
  try { return await fsp.stat(p) } catch { return null }
}

// every file under a path (or the path itself), relative to base
async function filesOf(base: string, p: string): Promise<string[]> {
  const st = await statOrNull(p)
  if (!st) return []
  if (st.isFile()) return [toRel(base, p)]
  if (!st.isDirectory()) return []
  const out: string[] = []
  const pending = [p]
  while (pending.length) {
    const dir = pending.pop()!
    let entries
    try { entries = await fsp.readdir(dir, { withFileTypes: true }) } catch { continue }
    for (const e of entries) {
      const full = join(dir, e.name)
      if (e.isDirectory()) pending.push(full)
      else if (e.isFile()) out.push(toRel(base, full))
    }
  }
  return out
}

export function listSnapshots(root: string): SnapshotMeta[] {
  if (!existsSync(root)) return []
  const out: SnapshotMeta[] = []
  for (const id of readdirSync(root)) {
    if (!isSnapshotId(id)) continue
    try {
      const m = JSON.parse(readFileSync(join(root, id, 'meta.json'), 'utf-8')) as SnapshotMeta
      if (m.format === 'gh-snapshot' && m.id === id) out.push(m)
    } catch { /* unfinished: no meta yet */ }
  }
  return out.sort((a, b) => b.id.localeCompare(a.id))
}

// A file rewritten with the same size can keep its modified time where the drive's clock is
// coarse (FAT and exFAT count in 2 s steps, some network shares in 1 s, and a share's clock can be
// a little off from this PC's). So "same size and time" only counts as unchanged when that time is
// this much before the snapshot before was taken: a write after it would carry a later time.
// Files changed in the last few seconds before a snapshot are copied instead of linked.
export const LINK_MARGIN_MS = 10_000

async function pool<T>(items: T[], size: number, fn: (item: T) => Promise<void>) {
  let next = 0
  let failed: unknown = null
  const worker = async () => {
    while (next < items.length && !failed) {
      const item = items[next++]
      try { await fn(item) } catch (e) { failed = failed || e }
    }
  }
  await Promise.all(Array.from({ length: Math.min(size, items.length) }, worker))
  if (failed) throw failed
}

export async function createSnapshot(root: string, src: SnapshotSource, o: CreateOptions): Promise<SnapshotMeta | null> {
  const paths = src.paths.filter(p => insideBase(src.base, p))
  const files = (await Promise.all(paths.map(p => filesOf(src.base, p)))).flat()
  if (!files.length) return null
  let now = o.now || new Date()
  let id = snapshotId(now, o.reason)
  while (existsSync(join(root, id))) { now = new Date(now.getTime() + 1); id = snapshotId(now, o.reason) }
  const dir = join(root, id)
  const prev = listSnapshots(root)[0]
  const takenAt = Date.now()
  const prevTaken = prev ? (typeof prev.takenAt === 'number' ? prev.takenAt : Date.parse(prev.createdAt)) : NaN
  let size = 0
  let linked = 0
  let copied = 0
  try {
    await pool(files, 8, async (rel) => {
      const from = join(src.base, rel)
      const to = join(dir, 'files', rel)
      const st = await statOrNull(from)
      if (!st) { if (o.tolerateVanishing) return; throw new Error(`${rel} went missing while copying.`) }
      await fsp.mkdir(dirname(to), { recursive: true })
      const before = prev ? join(root, prev.id, 'files', rel) : null
      const pst = before ? await statOrNull(before) : null
      if (pst && pst.size === st.size && Math.abs(pst.mtimeMs - st.mtimeMs) < 2 && st.mtimeMs < prevTaken - LINK_MARGIN_MS) {
        try { await fsp.link(before!, to); linked++; size += st.size; return } catch { /* copy instead */ }
      }
      try {
        await fsp.copyFile(from, to)
      } catch (e) {
        if (o.tolerateVanishing && (e as NodeJS.ErrnoException).code === 'ENOENT') return
        throw e
      }
      // keep the source's time, so the next snapshot can tell it hasn't changed
      await fsp.utimes(to, st.atime, st.mtime)
      size += st.size
      copied++
    })
  } catch (e) {
    rmSync(dir, { recursive: true, force: true })
    throw e
  }
  if (!copied && !linked) { rmSync(dir, { recursive: true, force: true }); return null }
  const meta: SnapshotMeta = {
    format: 'gh-snapshot', version: 1, id, createdAt: now.toISOString(), takenAt, reason: o.reason,
    entries: [...new Set(paths.filter(p => existsSync(p)).map(p => toRel(src.base, p)))],
    files: copied + linked, sizeBytes: size, linked,
    ...(o.label ? { label: o.label } : {}), ...(o.manual ? { manual: true } : {}), ...(o.undo ? { undo: true } : {}), ...(o.extra ? { extra: o.extra } : {}),
  }
  await fsp.writeFile(join(dir, 'meta.json'), JSON.stringify(meta, null, 2))
  return meta
}

// Puts a snapshot's files back into the save folder (everything it holds replaces what's
// there now; what it doesn't hold stays). The server must be stopped
export function restoreSnapshot(root: string, id: string, src: Pick<SnapshotSource, 'base'>): Promise<void> {
  // listed as running while it goes, so closing the app asks first
  return trackWork('restore', 'Putting a backup back', () => restoreNow(root, id, src))
}

async function restoreNow(root: string, id: string, src: Pick<SnapshotSource, 'base'>): Promise<void> {
  if (!isSnapshotId(id)) throw new Error('Unknown backup.')
  const meta = listSnapshots(root).find(m => m.id === id)
  if (!meta) throw new Error('That backup is gone.')
  const stage = join(src.base, '.gh-restore')
  const old = join(src.base, '.gh-old')
  rmSync(stage, { recursive: true, force: true })
  rmSync(old, { recursive: true, force: true })
  const entries = meta.entries.filter(e => !e.split('/').includes('..') && existsSync(join(root, id, 'files', e)))
  // 1. a full copy next to the live files (copies, not links: the game writes into these)
  for (const e of entries) await fsp.cp(join(root, id, 'files', e), join(stage, e), { recursive: true, preserveTimestamps: true })
  // 2. swap each entry; on a failure, the ones already swapped go back
  const swapped: string[] = []
  try {
    for (const e of entries) {
      const live = join(src.base, e)
      if (existsSync(live)) { await fsp.mkdir(dirname(join(old, e)), { recursive: true }); await fsp.rename(live, join(old, e)) }
      await fsp.mkdir(dirname(live), { recursive: true })
      await fsp.rename(join(stage, e), live)
      swapped.push(e)
    }
  } catch (err) {
    for (const e of swapped.reverse()) {
      try {
        await fsp.rm(join(src.base, e), { recursive: true, force: true })
        if (existsSync(join(old, e))) await fsp.rename(join(old, e), join(src.base, e))
      } catch { /* as much as possible */ }
    }
    // an entry moved away but not replaced yet
    for (const e of entries) {
      if (!existsSync(join(src.base, e)) && existsSync(join(old, e))) { try { await fsp.rename(join(old, e), join(src.base, e)) } catch { /* left in .gh-old */ } }
    }
    throw err
  } finally {
    rmSync(stage, { recursive: true, force: true })
  }
  rmSync(old, { recursive: true, force: true })
}

export function deleteSnapshot(root: string, id: string) {
  if (!isSnapshotId(id)) throw new Error('Unknown backup.')
  rmSync(join(root, id), { recursive: true, force: true })
}

// Old snapshots go by the policy; returns what was removed
export function pruneSnapshots(root: string, policy: RetentionPolicy, now = Date.now()): string[] {
  const list = listSnapshots(root)
  const plan = planRetention(list.map(m => ({ id: m.id, createdAt: Date.parse(m.createdAt), manual: m.manual, undo: m.undo })), policy, now)
  for (const id of plan.remove) deleteSnapshot(root, id)
  // half-made ones (no meta) from a crash
  if (existsSync(root)) {
    for (const name of readdirSync(root)) {
      if (isSnapshotId(name) && !existsSync(join(root, name, 'meta.json')) && !list.some(m => m.id === name)) {
        try { if (Date.now() - statSync(join(root, name)).mtimeMs > 3_600_000) rmSync(join(root, name), { recursive: true, force: true }) } catch { /* in use */ }
      }
    }
  }
  return plan.remove
}
