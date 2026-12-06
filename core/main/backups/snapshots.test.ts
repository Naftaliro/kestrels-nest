import { describe, it, expect } from 'vitest'
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, existsSync, statSync, rmSync, readdirSync, utimesSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import { createSnapshot, listSnapshots, restoreSnapshot, pruneSnapshots, deleteSnapshot, snapshotId, isSnapshotId } from './snapshots'
import { planRetention, cleanPolicy, DEFAULT_RETENTION } from './retention'

function world() {
  const root = mkdtempSync(join(tmpdir(), 'gh-snap-'))
  const base = join(root, 'save')
  const store = join(root, 'snapshots')
  mkdirSync(join(base, 'worlds_local', 'World'), { recursive: true })
  writeFileSync(join(base, 'worlds_local', 'World', '_main.1.db2'), 'db v1')
  writeFileSync(join(base, 'worlds_local', 'World', '00_00.chunk'), 'chunk')
  writeFileSync(join(base, 'adminlist.txt'), '// admins\r\n')
  // last saved an hour ago, like a world nobody has been in since
  const hourAgo = new Date(Date.now() - 3_600_000)
  for (const f of [join(base, 'worlds_local', 'World', '_main.1.db2'), join(base, 'worlds_local', 'World', '00_00.chunk'), join(base, 'adminlist.txt')]) utimesSync(f, hourAgo, hourAgo)
  const src ={ base, paths: [join(base, 'worlds_local'), join(base, 'adminlist.txt'), join(base, 'bannedlist.txt')] }
  return { root, base, store, src }
}

describe('snapshots', () => {
  it('copies the save files, links unchanged files to the snapshot before, and lists newest first', async () => {
    const w = world()
    const a = await createSnapshot(w.store, w.src, { reason: 'stop', now: new Date(2026, 11, 3, 10, 0, 0) })
    expect(a).toMatchObject({ files: 3, linked: 0, entries: ['worlds_local', 'adminlist.txt'], reason: 'stop' })
    writeFileSync(join(w.base, 'worlds_local', 'World', '_main.1.db2'), 'db v2 longer')
    const b = await createSnapshot(w.store, w.src, { reason: 'auto', now: new Date(2026, 11, 3, 10, 30, 0) })
    // the chunk and the list didn't change: shared with the first snapshot
    expect(b).toMatchObject({ files: 3, linked: 2 })
    expect(listSnapshots(w.store).map(m => m.id)).toEqual([b!.id, a!.id])
    const chunkA = statSync(join(w.store, a!.id, 'files', 'worlds_local', 'World', '00_00.chunk'))
    expect(chunkA.nlink).toBeGreaterThanOrEqual(2)
    // each snapshot stays whole when another one is deleted
    deleteSnapshot(w.store, a!.id)
    expect(readFileSync(join(w.store, b!.id, 'files', 'worlds_local', 'World', '00_00.chunk'), 'utf-8')).toBe('chunk')
  })

  it("copies a file rewritten in the same clock tick as the snapshot before (FAT/exFAT's 2 s steps), never links it", async () => {
    const w = world()
    const chunk = join(w.base, 'worlds_local', 'World', '00_00.chunk')
    // saved just now: a drive with a coarse clock would give the next save the same time
    const tick = new Date(Math.floor(Date.now() / 2000) * 2000)
    utimesSync(chunk, tick, tick)
    const a = await createSnapshot(w.store, w.src, { reason: 'stop' })
    expect(a!.takenAt).toBeTypeOf('number')
    // the game writes it again (same size) inside the same 2 s step: same size, same time
    writeFileSync(chunk, 'CHUNK')
    utimesSync(chunk, tick, tick)
    const b = await createSnapshot(w.store, w.src, { reason: 'auto' })
    expect(readFileSync(join(w.store, b!.id, 'files', 'worlds_local', 'World', '00_00.chunk'), 'utf-8')).toBe('CHUNK')
    expect(readFileSync(join(w.store, a!.id, 'files', 'worlds_local', 'World', '00_00.chunk'), 'utf-8')).toBe('chunk')
    // the files untouched for an hour are still shared
    expect(b).toMatchObject({ files: 3, linked: 2 })
  })

  it('makes nothing when there is nothing to save, and never takes paths outside the save folder', async () => {
    const w = world()
    rmSync(join(w.base, 'worlds_local'), { recursive: true })
    rmSync(join(w.base, 'adminlist.txt'))
    expect(await createSnapshot(w.store, w.src, { reason: 'auto' })).toBeNull()
    writeFileSync(join(w.root, 'secret.txt'), 'x')
    expect(await createSnapshot(w.store, { base: w.base, paths: [join(w.root, 'secret.txt')] }, { reason: 'auto' })).toBeNull()
  })

  it('restores by swapping, leaving things the snapshot never had', async () => {
    const w = world()
    const a = await createSnapshot(w.store, w.src, { reason: 'manual', manual: true })
    writeFileSync(join(w.base, 'worlds_local', 'World', '_main.1.db2'), 'broken')
    writeFileSync(join(w.base, 'worlds_local', 'World', '_main.2.db2'), 'newer')
    writeFileSync(join(w.base, 'bannedlist.txt'), 'made later')
    await restoreSnapshot(w.store, a!.id, w.src)
    expect(readFileSync(join(w.base, 'worlds_local', 'World', '_main.1.db2'), 'utf-8')).toBe('db v1')
    expect(existsSync(join(w.base, 'worlds_local', 'World', '_main.2.db2'))).toBe(false)
    expect(readFileSync(join(w.base, 'bannedlist.txt'), 'utf-8')).toBe('made later')
    expect(readdirSync(w.base).filter(n => n.startsWith('.gh-'))).toEqual([])
    // the snapshot itself is untouched (restored files are copies, not links)
    writeFileSync(join(w.base, 'worlds_local', 'World', '_main.1.db2'), 'played on')
    expect(readFileSync(join(w.store, a!.id, 'files', 'worlds_local', 'World', '_main.1.db2'), 'utf-8')).toBe('db v1')
    await expect(restoreSnapshot(w.store, '../evil', w.src)).rejects.toThrow()
  })

  it('skips files a running server deletes while it copies, when told to', async () => {
    const w = world()
    const gone = join(w.base, 'worlds_local', 'World', '_main.1.db2')
    // tolerated: the file list is made, then a file disappears before its copy
    const p = createSnapshot(w.store, w.src, { reason: 'auto', tolerateVanishing: true })
    rmSync(gone)
    const m = await p
    expect(m).not.toBeNull()
  })

  it('ids sort by time and are checked', () => {
    expect(snapshotId(new Date(2026, 0, 2, 3, 4, 5, 6), 'Before restore!')).toBe('20260102-030405-006_before-restore-')
    expect(isSnapshotId('20260102-030405-006_auto')).toBe(true)
    expect(isSnapshotId('../x')).toBe(false)
  })
})

describe('which snapshots are kept', () => {
  const H = 3_600_000
  const now = new Date(2026, 11, 10, 12, 0, 0).getTime()

  it('keeps the newest 24, one per day for a week, manual ones and the newest undo ones', () => {
    // every 30 minutes for 10 days
    const items = Array.from({ length: 480 }, (_, i) => ({ id: `a${i}`, createdAt: now - i * H / 2 }))
    items.push({ id: 'manual-old', createdAt: now - 40 * 24 * H, manual: true } as never)
    items.push(...[1, 2, 3, 4].map(i => ({ id: `undo${i}`, createdAt: now - i * H, undo: true })) as never[])
    const r = planRetention(items, DEFAULT_RETENTION, now)
    const keep = new Set(r.keep)
    for (let i = 0; i < 24; i++) expect(keep.has(`a${i}`)).toBe(true)
    expect(keep.has('manual-old')).toBe(true)
    expect(['undo1', 'undo2', 'undo3'].every(u => keep.has(u))).toBe(true)
    expect(keep.has('undo4')).toBe(false)
    // 24 newest (half a day, all today) + the newest of each of the 6 days before
    expect(r.keep.filter(id => id.startsWith('a'))).toHaveLength(24 + 6)
    expect(r.remove.length + r.keep.length).toBe(items.length)
  })

  it('takes only sane numbers from settings', () => {
    expect(cleanPolicy({ keepLast: 5, dailyDays: -1, keepUndo: 'x', keepManual: false })).toEqual({ keepLast: 5, dailyDays: 7, keepUndo: 3, keepManual: false })
    expect(cleanPolicy(null)).toEqual(DEFAULT_RETENTION)
  })

  it('prunes the store by the policy', async () => {
    const w = world()
    for (let i = 0; i < 4; i++) await createSnapshot(w.store, w.src, { reason: 'auto', now: new Date(2026, 11, 3, 10, i) })
    const removed = pruneSnapshots(w.store, { ...DEFAULT_RETENTION, keepLast: 2, dailyDays: 0 }, new Date(2026, 11, 3, 12).getTime())
    expect(removed).toHaveLength(2)
    expect(listSnapshots(w.store)).toHaveLength(2)
  })
})
