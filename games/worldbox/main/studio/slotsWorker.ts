// Runs in an Electron utility process (slots.ts starts it): opening, editing and writing save
// slots. Big worlds take a few hundred milliseconds to parse and serialize; doing that here keeps
// the window and the main process responsive. Messages are handled one at a time, so two writes
// to the save folder can never overlap.

import { existsSync, readFileSync, statSync } from 'fs'
import { join } from 'path'
import {
  SLOT_FILES,
  clearSlot,
  copySlot,
  parseWbox,
  readMeta,
  readWboxFile,
  restoreSnapshot,
  slotDir,
  snapshotSlot,
  verifySave,
  verifySnapshot,
  writeSlot,
  type SaveData,
  type SnapshotInfo,
} from '../../shared/wbox'
import { catalogFromInput, checkWorld as checkWorldAssets, repairWorld, type CatalogInput, type RepairResult, type WorldCheck } from '../../shared/wbox/repair'
import { AUTOSAVE_FILE, applyEdits, autosaveDir, creatureCensus, findSnapshot, pruneSnapshots, restoreAutosave, snapshotId, worldModel, type WorldEdit } from './slotsCore'
import { findColorLibrary } from './gameColors'
import { worldHistory } from './historyCore'

export type WorkerRequest =
  | { op: 'open'; savesDir: string; slot: number }
  | { op: 'save'; savesDir: string; slot: number; edits: WorldEdit[]; expectModifiedMs: number; snapshotsRoot: string; keep: number }
  | { op: 'import'; savesDir: string; slot: number; file: string; snapshotsRoot: string; keep: number }
  | { op: 'copy'; savesDir: string; from: number; to: number; move: boolean; snapshotsRoot: string; keep: number }
  | { op: 'clear'; savesDir: string; slot: number; snapshotsRoot: string; keep: number }
  | { op: 'restoreAutosave'; autosavesDir: string; id: string; savesDir: string; slot: number; snapshotsRoot: string; keep: number }
  | { op: 'restoreSnapshot'; savesDir: string; snapshotsRoot: string; id: string; slot: number; keep: number }
  | { op: 'verifySnapshot'; snapshotsRoot: string; id: string }
  | { op: 'snapshotNow'; savesDir: string; slot: number; snapshotsRoot: string; keep: number }
  | { op: 'colors'; resourcesAssets: string }
  | { op: 'census'; autosavesDir: string; id: string }
  | { op: 'history'; savesDir: string; autosavesDir: string; snapshotsRoot: string; slot: number; chronicleDirs?: string[] }
  | { op: 'check'; savesDir: string; slots: number[]; catalog: CatalogInput }
  | { op: 'repair'; savesDir: string; slot: number; target: number; catalog: CatalogInput; expectModifiedMs: number; snapshotsRoot: string; keep: number }

export type WorkerReply = { id: number; ok: true; result: unknown } | { id: number; ok: false; message: string; code?: string }

class SlotError extends Error {
  constructor(message: string, public code: string) { super(message) }
}

function mapPath(savesDir: string, slot: number): string {
  return join(slotDir(savesDir, slot), SLOT_FILES.map)
}

function modifiedMs(savesDir: string, slot: number): number {
  return statSync(mapPath(savesDir, slot)).mtimeMs
}

function oldMods(savesDir: string, slot: number): string[] {
  try {
    const m = readMeta(join(slotDir(savesDir, slot), SLOT_FILES.meta))
    return Array.isArray(m.modsActive) ? m.modsActive.filter((x): x is string => typeof x === 'string') : []
  } catch {
    return []
  }
}

const sid = (root: string, s: SnapshotInfo | null) => (s ? snapshotId(root, s) : null)

/** Basic shape check for a world from outside (an imported file) */
function checkWorld(data: SaveData): void {
  if (typeof data.width !== 'number' || typeof data.height !== 'number' || data.width < 1 || data.height < 1) throw new Error("That file isn't a WorldBox world (no map size)")
  if (!Array.isArray(data.tileMap) || !Array.isArray(data.tileArray)) throw new Error("That file isn't a WorldBox world (no tiles)")
}

export interface SlotCheck {
  slot: number
  name: string
  modifiedMs: number
  check: WorldCheck | null
  /** Set when the world couldn't even be read */
  error?: string
}

export interface RepairReply {
  result: RepairResult
  check: WorldCheck
  snapshot: string | null
  modifiedMs: number
}

function handle(req: WorkerRequest): unknown {
  switch (req.op) {
    case 'check': {
      const catalog = catalogFromInput(req.catalog)
      const out: SlotCheck[] = []
      for (const slot of req.slots) {
        const file = mapPath(req.savesDir, slot)
        if (!existsSync(file)) continue
        try {
          const data = readWboxFile(file)
          out.push({ slot, name: String(data.mapStats?.name ?? ''), modifiedMs: modifiedMs(req.savesDir, slot), check: checkWorldAssets(data, catalog) })
        } catch (err) {
          out.push({ slot, name: '', modifiedMs: 0, check: null, error: (err as Error).message })
        }
      }
      return out
    }
    case 'repair': {
      if (!existsSync(mapPath(req.savesDir, req.slot))) throw new SlotError(`Slot ${req.slot} is empty`, 'empty')
      if (Math.abs(modifiedMs(req.savesDir, req.slot) - req.expectModifiedMs) > 1) throw new SlotError('This world was saved again (by WorldBox?) after it was checked. Check it again first.', 'changed')
      // repairing into another slot: copy the world (history database and all) first, then fix the copy
      if (req.target !== req.slot) {
        copySlot(req.savesDir, req.slot, req.target, req.snapshotsRoot)
        pruneSnapshots(req.snapshotsRoot, req.target, req.keep)
      }
      const catalog = catalogFromInput(req.catalog)
      const data = readWboxFile(mapPath(req.savesDir, req.target))
      const before = new Set(verifySave(data))
      const result = repairWorld(data, catalog)
      const added = verifySave(data).filter(p => !before.has(p))
      if (added.length) throw new SlotError(`The repair would damage the world, so nothing was saved: ${added.slice(0, 3).join('; ')}`, 'invalid')
      // the same world minus what can't load: its history database still fits
      const res = writeSlot(req.savesDir, req.target, data, { snapshotsRoot: req.snapshotsRoot, statsDb: 'keep', meta: { modsActive: oldMods(req.savesDir, req.target) }, reason: 'before repairing the world' })
      pruneSnapshots(req.snapshotsRoot, req.target, req.keep)
      const reply: RepairReply = { result, check: checkWorldAssets(data, catalog), snapshot: sid(req.snapshotsRoot, res.snapshot), modifiedMs: modifiedMs(req.savesDir, req.target) }
      return reply
    }
    case 'open': {
      if (!existsSync(mapPath(req.savesDir, req.slot))) throw new SlotError(`Slot ${req.slot} is empty`, 'empty')
      const ms = modifiedMs(req.savesDir, req.slot)
      return worldModel(readWboxFile(mapPath(req.savesDir, req.slot)), req.slot, ms)
    }
    case 'save': {
      const ms = modifiedMs(req.savesDir, req.slot)
      if (Math.abs(ms - req.expectModifiedMs) > 1) throw new SlotError('This world was saved again (by WorldBox?) after you opened it. Reopen it to see the latest version, then make your changes again.', 'changed')
      const data = readWboxFile(mapPath(req.savesDir, req.slot))
      const before = new Set(verifySave(data))
      const done = applyEdits(data, req.edits)
      const added = verifySave(data).filter(p => !before.has(p))
      if (added.length) throw new SlotError(`The changes would damage the world, so nothing was saved: ${added.slice(0, 3).join('; ')}`, 'invalid')
      // the same world, so its history database still fits
      const res = writeSlot(req.savesDir, req.slot, data, { snapshotsRoot: req.snapshotsRoot, statsDb: 'keep', meta: { modsActive: oldMods(req.savesDir, req.slot) }, reason: 'before editing in Save Slots' })
      pruneSnapshots(req.snapshotsRoot, req.slot, req.keep)
      return { model: worldModel(data, req.slot, modifiedMs(req.savesDir, req.slot)), done, snapshot: sid(req.snapshotsRoot, res.snapshot) }
    }
    case 'import': {
      const data = parseWbox(readFileSync(req.file))
      checkWorld(data)
      const problems = verifySave(data)
      // the game marks every world saved with NeoModLoader as modded; keep the load menu's
      // modded icon (the slot's old list if it had one) instead of waiting for the game's next save
      const prevMods = oldMods(req.savesDir, req.slot)
      const res = writeSlot(req.savesDir, req.slot, data, { snapshotsRoot: req.snapshotsRoot, statsDb: 'remove', meta: { modsActive: prevMods.length ? prevMods : ['NeoModLoader'] }, reason: 'before importing a world' })
      pruneSnapshots(req.snapshotsRoot, req.slot, req.keep)
      return { name: String(data.mapStats?.name ?? ''), warnings: problems.length, snapshot: sid(req.snapshotsRoot, res.snapshot) }
    }
    case 'copy': {
      const res = copySlot(req.savesDir, req.from, req.to, req.snapshotsRoot)
      pruneSnapshots(req.snapshotsRoot, req.to, req.keep)
      let cleared: SnapshotInfo | null = null
      if (req.move) {
        cleared = clearSlot(req.savesDir, req.from, req.snapshotsRoot)
        pruneSnapshots(req.snapshotsRoot, req.from, req.keep)
      }
      return { snapshot: sid(req.snapshotsRoot, res.snapshot), sourceSnapshot: sid(req.snapshotsRoot, cleared) }
    }
    case 'clear': {
      const s = clearSlot(req.savesDir, req.slot, req.snapshotsRoot)
      pruneSnapshots(req.snapshotsRoot, req.slot, req.keep)
      return { snapshot: sid(req.snapshotsRoot, s) }
    }
    case 'restoreAutosave': {
      const s = restoreAutosave(req.autosavesDir, req.id, req.savesDir, req.slot, req.snapshotsRoot)
      pruneSnapshots(req.snapshotsRoot, req.slot, req.keep)
      return { snapshot: sid(req.snapshotsRoot, s) }
    }
    case 'restoreSnapshot': {
      const snap = findSnapshot(req.snapshotsRoot, req.id)
      if (!snap) throw new SlotError('That snapshot is gone', 'missing')
      // keep the one being restored out of the pruning, even if it's the oldest
      const before = restoreSnapshot(snap, req.savesDir, req.snapshotsRoot, req.slot)
      pruneSnapshots(req.snapshotsRoot, req.slot, Math.max(req.keep, 2))
      return { snapshot: sid(req.snapshotsRoot, before) }
    }
    case 'verifySnapshot': {
      const snap = findSnapshot(req.snapshotsRoot, req.id)
      if (!snap) throw new SlotError('That snapshot is gone', 'missing')
      return { problems: verifySnapshot(snap) }
    }
    case 'snapshotNow': {
      const s = snapshotSlot(req.savesDir, req.slot, req.snapshotsRoot, 'taken by hand')
      if (!s) throw new SlotError(`Slot ${req.slot} is empty`, 'empty')
      pruneSnapshots(req.snapshotsRoot, req.slot, req.keep)
      return { snapshot: sid(req.snapshotsRoot, s) }
    }
    case 'census': {
      // read only: how many units of each species an autosave holds (Diagnostics, after a freeze)
      const data = parseWbox(readFileSync(join(autosaveDir(req.autosavesDir, req.id), AUTOSAVE_FILE)))
      return { units: (data.actors_data ?? []).length, creatures: creatureCensus(data).slice(0, 8) }
    }
    case 'history':
      // read only: borders over time and the Hall of Legends (historyCore.ts)
      return worldHistory(req.savesDir, req.autosavesDir, req.snapshotsRoot, req.slot, undefined, Array.isArray(req.chronicleDirs) ? req.chronicleDirs.filter((d): d is string => typeof d === 'string') : [])
    case 'colors': {
      if (!existsSync(req.resourcesAssets)) return null
      return findColorLibrary(readFileSync(req.resourcesAssets))
    }
  }
}

interface ParentPort {
  on(event: 'message', cb: (e: { data: { id: number; req: WorkerRequest } }) => void): void
  postMessage(msg: WorkerReply): void
}

const port = (process as unknown as { parentPort?: ParentPort }).parentPort
port?.on('message', ({ data }) => {
  try {
    port.postMessage({ id: data.id, ok: true, result: handle(data.req) })
  } catch (err) {
    port.postMessage({ id: data.id, ok: false, message: (err as Error).message || String(err), code: err instanceof SlotError ? err.code : undefined })
  }
})
