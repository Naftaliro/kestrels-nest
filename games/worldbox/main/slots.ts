// WorldBox's save slots on the main side: the slot list with each world's facts (from map.meta,
// cheap), snapshots and restores, autosave restores, and Check & repair. Parsing and writing a
// world runs in a worker thread (slotsWorkerEntry.ts -> dist-electron/worldboxSlots.js; in
// process when that file isn't there, as in tests). Studio's safety rules, kept as they were:
//   - one writer at a time (withSlotWrite);
//   - every write snapshots the slot first (shared/wbox writeSlot/restoreSnapshot);
//   - while WorldBox runs, the slot it most likely has open (saved since it started) is refused,
//     and any other write needs the user's go-ahead;
// and one of our own: Steam Cloud brings deleted slots back and doesn't like new ones it didn't
// make, so nothing here makes or empties a slot. Restores go into a slot that holds a world.

import { existsSync, readFileSync, statSync } from 'fs'
import { join } from 'path'
import { Worker } from 'worker_threads'
import { SLOT_FILES, slotDir, slotFolderName } from '../shared/wbox'
import { discoverMods, gameAssetIds, installedModAssets } from '../shared/mods'
import type { CatalogInput } from '../shared/wbox/repair'
import {
  cleanSlot, deleteSnapshot, findSnapshot, likelyOpenSlot, listAutosaves, slotCards, snapshotEntries, snapshotUsage,
  type AutosaveInfo, type SlotCard, type SnapshotEntry,
} from './studio/slotsCore'
import { handle, type RepairReply, type SlotCheck, type WorkerRequest } from './studio/slotsWorker'
import type { WbHost } from './host'
import { trackWork } from '../../../core/main/mods/modWork'


// ── one writer at a time ──
let tail: Promise<unknown> = Promise.resolve()
export function withSlotWrite<T>(fn: () => Promise<T>): Promise<T> {
  const run = tail.then(fn, fn)
  tail = run.catch(() => undefined)
  return run
}

// ── the worker ──
type Ask = (req: WorkerRequest) => Promise<unknown>
let ask: Ask | null = null
let workerFile: string | null = null

export function setSlotsWorkerFile(file: string | null) { workerFile = file; ask = null }

function workerAsk(file: string): Ask {
  let w: Worker | null = null
  let seq = 0
  let idle: ReturnType<typeof setTimeout> | null = null
  const pending = new Map<number, { resolve: (v: unknown) => void; reject: (e: Error) => void }>()
  const start = () => {
    // read here and handed over as text: in the packaged app the file is inside app.asar
    const nw = new Worker(readFileSync(file, 'utf-8'), { eval: true, resourceLimits: { maxOldGenerationSizeMb: 2048 } })
    nw.on('message', (m: { id: number; ok: boolean; value?: unknown; error?: string; code?: string }) => {
      const p = pending.get(m.id)
      if (!p) return
      pending.delete(m.id)
      if (m.ok) p.resolve(m.value)
      else p.reject(Object.assign(new Error(m.error || 'The save worker failed.'), m.code ? { code: m.code } : {}))
    })
    const fail = (e: Error) => { for (const p of pending.values()) p.reject(e); pending.clear(); if (w === nw) w = null }
    nw.on('error', fail)
    nw.on('exit', code => fail(new Error(`The save worker stopped (${code}).`)))
    nw.unref()
    return nw
  }
  return (req) => new Promise((resolve, reject) => {
    if (!w) w = start()
    if (idle) clearTimeout(idle)
    idle = setTimeout(() => { if (!pending.size && w) { void w.terminate(); w = null } }, 120_000)
    idle.unref?.()
    const id = ++seq
    pending.set(id, { resolve, reject })
    w.postMessage({ id, req })
  })
}

function send<T>(req: WorkerRequest): Promise<T> {
  if (!ask) ask = workerFile && existsSync(workerFile) ? workerAsk(workerFile) : async (r) => handle(r)
  return ask(req) as Promise<T>
}

// ── is the game running, and which world might it have open ──
let runningSince: number | null = null
async function gameState(wb: WbHost) {
  const running = await wb.isGameRunning().catch(() => true)
  if (!running) runningSince = null
  else if (runningSince === null) runningSince = Date.now()
  return { running, since: runningSince }
}

// slots the app itself wrote while the game ran don't count as "open in the game"
const appWrites = new Map<string, number>()
const writeKey = (savesDir: string, slot: number) => `${savesDir}|${slot}`
function rememberWrite(savesDir: string, slot: number) {
  try { appWrites.set(writeKey(savesDir, slot), statSync(join(slotDir(savesDir, slot), SLOT_FILES.map)).mtimeMs) } catch { /* gone */ }
}
function withoutAppWrites(savesDir: string, cards: SlotCard[]): SlotCard[] {
  return cards.map(c => (c.savedWhileRunning && appWrites.get(writeKey(savesDir, c.slot)) === (c.modifiedMs ?? null) ? { ...c, savedWhileRunning: false } : c))
}

export class SlotRefused extends Error { constructor(message: string, public code: string) { super(message) } }

export const RUNNING_MESSAGE = 'WorldBox is running. If this world is open in the game, the game will overwrite the change the next time it saves. Close WorldBox first, or go ahead anyway.'

export async function writeGuard(wb: WbHost, savesDir: string, targets: number[], confirmRunning: boolean) {
  const g = await gameState(wb)
  if (!g.running) return
  const open = likelyOpenSlot(withoutAppWrites(savesDir, slotCards(savesDir, {}, g.since)))
  if (open !== null && targets.includes(open)) throw new SlotRefused(`Slot ${open} looks like the world open in WorldBox right now (it was saved while the game was running). Close WorldBox first; otherwise the game would save over this.`, 'open-in-game')
  if (!confirmRunning) throw new SlotRefused(RUNNING_MESSAGE, 'game-running')
}

function mustHoldWorld(savesDir: string, slot: number) {
  if (!existsSync(join(slotDir(savesDir, slot), SLOT_FILES.map))) {
    throw new SlotRefused(`Slot ${slot} is empty. Restores only go into a slot that already holds a world: Steam Cloud keeps its own list of slots, and a slot it didn't make can come back wrong. Save any world into slot ${slot} in WorldBox first, or pick another slot.`, 'empty-slot')
  }
}

// ── reading ──

export interface SlotsDirs { savesDir: string; autosavesDir: string; snapshotsRoot: string; keep: number }

export interface SlotsView {
  found: boolean
  savesDir: string
  running: boolean
  likelyOpen: number | null
  slots: SlotCard[]
  autosaves: AutosaveInfo[]
  snapshots: SnapshotEntry[]
  usage: { bytes: number; count: number }
}

export async function slotsView(wb: WbHost, d: SlotsDirs, bindings: Record<string, string>): Promise<SlotsView> {
  const g = await gameState(wb)
  const found = existsSync(d.savesDir)
  const slots = found ? slotCards(d.savesDir, bindings, g.since) : []
  const u = snapshotUsage(d.snapshotsRoot)
  return {
    found, savesDir: d.savesDir, running: g.running,
    likelyOpen: g.running ? likelyOpenSlot(withoutAppWrites(d.savesDir, slots)) : null,
    slots: slots.filter(s => s.occupied),
    autosaves: existsSync(d.autosavesDir) ? listAutosaves(d.autosavesDir) : [],
    snapshots: snapshotEntries(d.snapshotsRoot),
    usage: { bytes: u.bytes, count: u.count },
  }
}

const previewCache = new Map<string, string>()
export function previewDataUrl(file: string): string | null {
  if (!existsSync(file)) return null
  const st = statSync(file)
  if (st.size > 8 * 1024 * 1024) return null
  const key = `${file}|${st.mtimeMs}|${st.size}`
  const hit = previewCache.get(key)
  if (hit) return hit
  const url = `data:image/png;base64,${readFileSync(file).toString('base64')}`
  if (previewCache.size > 80) previewCache.delete(previewCache.keys().next().value as string)
  previewCache.set(key, url)
  return url
}
export function slotPreview(d: SlotsDirs, slot: unknown): string | null {
  const s = cleanSlot(slot)
  return previewDataUrl(join(slotDir(d.savesDir, s), SLOT_FILES.previewSmall)) || previewDataUrl(join(slotDir(d.savesDir, s), SLOT_FILES.preview))
}

// ── writing ──

export async function snapshotNow(wb: WbHost, d: SlotsDirs, slot: unknown) {
  const s = cleanSlot(slot)
  // reading only: a snapshot is a copy, safe while the game runs
  void wb
  return withSlotWrite(() => send<{ snapshot: string | null }>({ op: 'snapshotNow', savesDir: d.savesDir, slot: s, snapshotsRoot: d.snapshotsRoot, keep: d.keep }))
}

export async function restoreSnapshot(wb: WbHost, d: SlotsDirs, id: unknown, slot: unknown, confirmRunning: boolean) {
  const snap = findSnapshot(d.snapshotsRoot, id)
  if (!snap) throw new SlotRefused('That backup is gone.', 'missing')
  const s = slot === undefined || slot === null ? snap.slot : cleanSlot(slot)
  mustHoldWorld(d.savesDir, s)
  await writeGuard(wb, d.savesDir, [s], confirmRunning)
  const r = await trackWork('restore', `WorldBox: putting a backup back into slot ${s}`, () => withSlotWrite(() => send<{ snapshot: string | null }>({ op: 'restoreSnapshot', savesDir: d.savesDir, snapshotsRoot: d.snapshotsRoot, id: String(id), slot: s, keep: d.keep })))
  rememberWrite(d.savesDir, s)
  return r
}

export async function restoreAutosave(wb: WbHost, d: SlotsDirs, id: unknown, slot: unknown, confirmRunning: boolean) {
  if (typeof id !== 'string' || !/^[A-Za-z0-9 _.-]{1,80}$/.test(id)) throw new SlotRefused('Pick an autosave.', 'bad')
  const s = cleanSlot(slot)
  mustHoldWorld(d.savesDir, s)
  await writeGuard(wb, d.savesDir, [s], confirmRunning)
  const r = await trackWork('restore', `WorldBox: putting an autosave back into slot ${s}`, () => withSlotWrite(() => send<{ snapshot: string | null }>({ op: 'restoreAutosave', autosavesDir: d.autosavesDir, id, savesDir: d.savesDir, slot: s, snapshotsRoot: d.snapshotsRoot, keep: d.keep })))
  rememberWrite(d.savesDir, s)
  return r
}

export function removeSnapshot(d: SlotsDirs, id: unknown) {
  if (!deleteSnapshot(d.snapshotsRoot, id)) throw new SlotRefused('That backup is gone.', 'missing')
}

export async function verifySnapshot(d: SlotsDirs, id: unknown) {
  return send<{ problems: string[] }>({ op: 'verifySnapshot', snapshotsRoot: d.snapshotsRoot, id: String(id) })
}

// ── Check & repair: the game's own asset ids plus every mod's, against what the world uses ──

let gameIdsMemo: { key: string; ids: string[] } | null = null
export async function assetCatalog(wb: WbHost): Promise<CatalogInput | null> {
  const install = await wb.game()
  if (!install) return null
  const dll = join(install.managedDir, 'Assembly-CSharp.dll')
  let key: string
  try { const st = statSync(dll); key = `${dll}|${st.size}|${st.mtimeMs}` } catch { return null }
  if (gameIdsMemo?.key !== key) {
    const ids = await gameAssetIds(install)
    if (!ids) return null
    gameIdsMemo = { key, ids: [...ids] }
  }
  const inv = await discoverMods(install)
  const mods = await installedModAssets(inv.mods)
  return { gameIds: gameIdsMemo.ids, mods: mods.map(m => ({ name: m.name, uid: m.uid, enabled: m.enabled, ids: [...m.ids] })) }
}

export const NO_CATALOG = "The game's own files couldn't be read to check against. Make sure WorldBox's folder is found (Play tab)."

export async function checkSlots(wb: WbHost, d: SlotsDirs, which: unknown) {
  const catalog = await assetCatalog(wb)
  if (!catalog) throw new SlotRefused(NO_CATALOG, 'no-catalog')
  const slots = which === 'all' ? slotCards(d.savesDir, {}, null).filter(c => c.occupied).map(c => c.slot) : [cleanSlot(which)]
  return send<SlotCheck[]>({ op: 'check', savesDir: d.savesDir, slots, catalog })
}

// repairs in place only (repairing into another slot would make a slot)
export async function repairSlot(wb: WbHost, d: SlotsDirs, slot: unknown, expectModifiedMs: unknown, confirmRunning: boolean) {
  const s = cleanSlot(slot)
  if (typeof expectModifiedMs !== 'number') throw new SlotRefused('Check the world again first.', 'changed')
  mustHoldWorld(d.savesDir, s)
  await writeGuard(wb, d.savesDir, [s], confirmRunning)
  const catalog = await assetCatalog(wb)
  if (!catalog) throw new SlotRefused(NO_CATALOG, 'no-catalog')
  const r = await trackWork('restore', `WorldBox: repairing the world in slot ${s}`, () => withSlotWrite(() => send<RepairReply>({ op: 'repair', savesDir: d.savesDir, slot: s, target: s, catalog, expectModifiedMs, snapshotsRoot: d.snapshotsRoot, keep: d.keep })))
  rememberWrite(d.savesDir, s)
  return r
}

export const saveIdOf = (slot: number) => slotFolderName(slot)
export function slotOfSaveId(id: string): number {
  const m = /^save(\d{1,2})$/.exec(id)
  if (!m) throw new SlotRefused('Pick a world.', 'bad')
  return cleanSlot(Number(m[1]))
}
