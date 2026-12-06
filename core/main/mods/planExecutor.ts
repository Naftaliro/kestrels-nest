// Runs a game's ModInstallPlan (the file operations a mod install, update, toggle or removal
// needs) for any game. The game only plans; the core checks and does:
//   - every path, after links and junctions, must be inside the folders allowed for this plan
//     (the target and the game's own folders). One bad path and nothing is touched
//   - files are written next to where they go and renamed into place, so a crash never leaves
//     half a DLL
//   - whatever gets replaced or removed is moved into an undo folder first, and a journal says
//     what was done. If anything fails half way, everything done so far is put back. undoPlan()
//     puts a finished plan back later ("Undo last change")
// No Electron in here.

import { promises as fsp, existsSync, mkdirSync, appendFileSync, readFileSync, rmSync, readdirSync } from 'fs'
import { dirname, join, isAbsolute, resolve, basename } from 'path'
import { randomBytes } from 'crypto'
import type { ModFileOp, ModInstallPlan } from '../../../shared/games/types'
import { insideRoots } from '../security/allowedPaths'
import type { HostOS } from '../platform/index'
import { modRecoveryDone, trackModWork } from './modWork'
import { nextStampMs, stampText } from '../clockStamp'

export interface ExecuteOptions {
  // every path the plan writes, renames, deletes or chmods must be inside one of these
  allowedRoots: string[]
  // paths a 'copy' may read from (a download's unpacked folder), besides allowedRoots
  sourceRoots?: string[]
  // <undo dir>/<plan id>/: the journal and the files that were replaced or removed
  undoDir: string
  // how many finished plans keep their undo folder (oldest go first)
  keepUndo?: number
  label?: string
  os?: HostOS
  // files the plan doesn't change but that belong with it (a mod set's own list): copied into
  // the undo folder first, put back by undoPlan
  keep?: string[]
}

type JournalEntry =
  | { kind: 'created-file'; path: string }
  // a temp file about to be written next to its place: removed if the plan is put back
  | { kind: 'temp-file'; path: string }
  | { kind: 'created-dir'; path: string }
  | { kind: 'moved-away'; path: string; saved: string }
  | { kind: 'renamed'; from: string; to: string }
  | { kind: 'mode'; path: string; mode: number }

export interface PlanResult {
  undoId: string
  // files written or copied (not counting ones left alone by ifMissing)
  written: number
  skipped: number
  removed: number
}

export interface UndoInfo {
  id: string
  createdAt: string
  label?: string
  target: string
  done: boolean
  kept?: Array<{ path: string; saved: string }>
}

const hostOs = (): HostOS => (process.platform === 'win32' ? 'windows' : 'linux')

function full(p: string, base: string): string {
  return isAbsolute(p) ? resolve(p) : resolve(base, p)
}

// Everything wrong with a plan before it runs (empty when it can run)
export function planProblems(plan: ModInstallPlan, o: Pick<ExecuteOptions, 'allowedRoots' | 'sourceRoots' | 'os'>): string[] {
  const os = o.os || hostOs()
  const problems: string[] = []
  if (!plan || !plan.target || typeof plan.target.dir !== 'string' || !isAbsolute(plan.target.dir)) return ['The plan has no folder to install into.']
  if (!o.allowedRoots.length) return ['No folders are allowed for this plan.']
  const base = plan.target.dir
  const inAllowed = (p: string) => insideRoots(p, o.allowedRoots, os)
  const inSource = (p: string) => inAllowed(p) || insideRoots(p, o.sourceRoots || [], os)
  if (!inAllowed(base)) problems.push(`${base} isn't a folder this can change.`)
  for (const op of plan.ops) {
    const paths: Array<[string, (p: string) => boolean]> = op.op === 'copy'
      ? [[op.from, inSource], [op.to, inAllowed]]
      : op.op === 'rename' ? [[op.from, inAllowed], [op.to, inAllowed]] : [[op.path, inAllowed]]
    for (const [p, ok] of paths) {
      if (typeof p !== 'string' || !p || p.includes('\0')) { problems.push('A path in the plan is broken.'); continue }
      if (!ok(full(p, base))) problems.push(`${p} is outside the folders this may change.`)
    }
    if (op.op === 'chmod' && !(Number.isInteger(op.mode) && op.mode >= 0 && op.mode <= 0o777)) problems.push(`Bad file mode for ${op.path}.`)
    if (op.op === 'write' && typeof op.bytesBase64 !== 'string') problems.push(`No data for ${op.path}.`)
  }
  return problems
}

class Journal {
  readonly entries: JournalEntry[] = []
  constructor(readonly dir: string) {}
  add(e: JournalEntry) {
    this.entries.push(e)
    // one line per step, written before the next one starts, so even a crash leaves a record
    appendFileSync(join(this.dir, 'journal.jsonl'), JSON.stringify(e) + '\n', 'utf-8')
  }
}

async function exists(p: string): Promise<boolean> {
  try { await fsp.lstat(p); return true } catch { return false }
}

// a move that also works across drives (the undo folder can be on another one)
async function move(from: string, to: string) {
  await fsp.mkdir(dirname(to), { recursive: true })
  try {
    await fsp.rename(from, to)
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code !== 'EXDEV') throw e
    await fsp.cp(from, to, { recursive: true, preserveTimestamps: true })
    await fsp.rm(from, { recursive: true, force: true })
  }
}

async function mkdirs(dir: string, j: Journal) {
  const missing: string[] = []
  let d = dir
  while (!(await exists(d))) {
    missing.unshift(d)
    const up = dirname(d)
    if (up === d) break
    d = up
  }
  for (const m of missing) {
    await fsp.mkdir(m)
    j.add({ kind: 'created-dir', path: m })
  }
}

let counter = 0
async function putFile(dest: string, data: Uint8Array | { copyFrom: string }, j: Journal, saved: string): Promise<void> {
  await mkdirs(dirname(dest), j)
  const tmp = `${dest}.gh-${process.pid}-${++counter}.tmp`
  // journaled first, so an interrupted plan doesn't leave the temp file behind
  j.add({ kind: 'temp-file', path: tmp })
  if ('copyFrom' in data) await fsp.copyFile(data.copyFrom, tmp)
  else await fsp.writeFile(tmp, data)
  try {
    if (await exists(dest)) {
      // the one being replaced goes to the undo folder first
      await move(dest, saved)
      j.add({ kind: 'moved-away', path: dest, saved })
    }
    await fsp.rename(tmp, dest)
    j.add({ kind: 'created-file', path: dest })
  } catch (e) {
    await fsp.rm(tmp, { force: true })
    throw e
  }
}

async function rollback(entries: JournalEntry[]) {
  for (const e of [...entries].reverse()) {
    try {
      if (e.kind === 'created-file' || e.kind === 'temp-file') await fsp.rm(e.path, { force: true })
      else if (e.kind === 'created-dir') { try { await fsp.rmdir(e.path) } catch { /* not empty: something else is in it now */ } }
      else if (e.kind === 'moved-away') { await fsp.rm(e.path, { recursive: true, force: true }); await move(e.saved, e.path) }
      else if (e.kind === 'renamed') await move(e.to, e.from)
      else if (e.kind === 'mode') await fsp.chmod(e.path, e.mode)
    } catch { /* keep going: put back as much as possible */ }
  }
}

// Ids sort by time, and "the newest change" is the first of them (undo, and which ones are kept):
// nextStampMs keeps two changes in the same millisecond in the order they were made
function newId(): string {
  return `${stampText(nextStampMs())}-${randomBytes(3).toString('hex')}`
}

export async function executePlan(plan: ModInstallPlan, o: ExecuteOptions): Promise<PlanResult> {
  const problems = planProblems(plan, o)
  if (problems.length) throw new Error(problems[0])
  // plans an earlier run left half done are put back first
  await modRecoveryDone()
  return trackModWork(o.label || 'A mod change', () => runPlan(plan, o))
}

async function runPlan(plan: ModInstallPlan, o: ExecuteOptions): Promise<PlanResult> {
  const base = plan.target.dir
  const id = newId()
  const dir = join(o.undoDir, id)
  mkdirSync(join(dir, 'saved'), { recursive: true })
  const kept: Array<{ path: string; saved: string }> = []
  for (const [i, p] of (o.keep || []).entries()) {
    if (!existsSync(p) || !insideRoots(p, o.allowedRoots, o.os || hostOs())) continue
    const saved = join(dir, `kept-${i}`)
    await fsp.copyFile(p, saved)
    kept.push({ path: p, saved })
  }
  const info: UndoInfo = { id, createdAt: new Date().toISOString(), target: base, done: false, ...(o.label ? { label: o.label } : {}), ...(kept.length ? { kept } : {}) }
  await fsp.writeFile(join(dir, 'info.json'), JSON.stringify(info, null, 2))
  const j = new Journal(dir)
  let n = 0
  const savedPath = () => join(dir, 'saved', String(++n))
  const result: PlanResult = { undoId: id, written: 0, skipped: 0, removed: 0 }
  try {
    for (const op of plan.ops) await runOp(op, base, j, savedPath, result)
  } catch (e) {
    await rollback(j.entries)
    rmSync(dir, { recursive: true, force: true })
    throw e
  }
  await fsp.writeFile(join(dir, 'info.json'), JSON.stringify({ ...info, done: true }, null, 2))
  pruneUndo(o.undoDir, o.keepUndo ?? 10)
  return result
}

async function runOp(op: ModFileOp, base: string, j: Journal, saved: () => string, r: PlanResult) {
  switch (op.op) {
    case 'mkdir':
      await mkdirs(full(op.path, base), j)
      return
    case 'write':
    case 'writeBytes': {
      const dest = full(op.path, base)
      if (op.ifMissing && (await exists(dest))) { r.skipped++; return }
      const bytes = op.op === 'write' ? Buffer.from(op.bytesBase64, 'base64') : op.bytes
      await putFile(dest, bytes, j, saved())
      r.written++
      return
    }
    case 'copy': {
      const dest = full(op.to, base)
      if (op.ifMissing && (await exists(dest))) { r.skipped++; return }
      await putFile(dest, { copyFrom: full(op.from, base) }, j, saved())
      r.written++
      return
    }
    case 'rename': {
      const from = full(op.from, base)
      const to = full(op.to, base)
      if (!(await exists(from))) throw new Error(`${basename(from)} isn't there to rename.`)
      if (await exists(to)) { const s = saved(); await move(to, s); j.add({ kind: 'moved-away', path: to, saved: s }) }
      await mkdirs(dirname(to), j)
      await fsp.rename(from, to)
      j.add({ kind: 'renamed', from, to })
      return
    }
    case 'delete': {
      const p = full(op.path, base)
      if (!(await exists(p))) return
      const s = saved()
      await move(p, s)
      j.add({ kind: 'moved-away', path: p, saved: s })
      r.removed++
      return
    }
    case 'chmod': {
      const p = full(op.path, base)
      const before = (await fsp.stat(p)).mode & 0o777
      await fsp.chmod(p, op.mode)
      j.add({ kind: 'mode', path: p, mode: before })
      return
    }
  }
}

function readJournal(dir: string): JournalEntry[] {
  try {
    return readFileSync(join(dir, 'journal.jsonl'), 'utf-8').split('\n').filter(Boolean).map(l => JSON.parse(l) as JournalEntry)
  } catch { return [] }
}

export function listUndo(undoDir: string): UndoInfo[] {
  if (!existsSync(undoDir)) return []
  const out: UndoInfo[] = []
  for (const name of readdirSync(undoDir)) {
    try {
      const info = JSON.parse(readFileSync(join(undoDir, name, 'info.json'), 'utf-8')) as UndoInfo
      if (info.done) out.push(info)
    } catch { /* not ours */ }
  }
  return out.sort((a, b) => b.id.localeCompare(a.id))
}

// Puts a finished plan back: what it wrote goes, what it replaced or removed returns
export async function undoPlan(undoDir: string, id: string): Promise<void> {
  if (!/^[A-Za-z0-9-]+$/.test(id)) throw new Error('Unknown change.')
  const dir = join(undoDir, id)
  if (!existsSync(join(dir, 'info.json'))) throw new Error('That change can no longer be undone.')
  let info: UndoInfo | null = null
  try { info = JSON.parse(readFileSync(join(dir, 'info.json'), 'utf-8')) as UndoInfo } catch { /* old or broken: files only */ }
  await rollback(readJournal(dir))
  for (const k of info?.kept || []) {
    if (k.saved.startsWith(dir) && existsSync(k.saved)) await fsp.copyFile(k.saved, k.path).catch(() => undefined)
  }
  rmSync(dir, { recursive: true, force: true })
}

// "Undo last change" from the window: only the newest finished change in that undo folder
// (undoing an older one would delete files a newer change wrote)
export async function undoLatestPlan(undoDir: string, id: string): Promise<void> {
  const newest = listUndo(undoDir)[0]
  if (!newest || newest.id !== id) throw new Error('Only the most recent mod change can be undone.')
  await undoPlan(undoDir, id)
}

// An interrupted plan (the app was closed half way) is put back the next time: the core calls
// this for every game's <game data>/undo at startup (core/main/games.ts recoverModPlans)
export async function recoverInterrupted(undoDir: string): Promise<number> {
  if (!existsSync(undoDir)) return 0
  let n = 0
  for (const name of readdirSync(undoDir)) {
    if (!/^[A-Za-z0-9-]+$/.test(name)) continue
    const dir = join(undoDir, name)
    try {
      if (!existsSync(join(dir, 'info.json'))) {
        // closed before the plan wrote its info: only an empty start, nothing done yet
        if (!readJournal(dir).length && isEmptyStart(dir)) rmSync(dir, { recursive: true, force: true })
        continue
      }
      const info = JSON.parse(readFileSync(join(dir, 'info.json'), 'utf-8')) as UndoInfo
      if (info.done) continue
      await rollback(readJournal(dir))
      rmSync(dir, { recursive: true, force: true })
      n++
    } catch { /* not ours */ }
  }
  return n
}

function isEmptyStart(dir: string): boolean {
  try {
    const names = readdirSync(dir)
    return names.every(n => n === 'saved') && (!names.includes('saved') || !readdirSync(join(dir, 'saved')).length)
  } catch { return false }
}

function pruneUndo(undoDir: string, keep: number) {
  const done = listUndo(undoDir)
  for (const old of done.slice(Math.max(0, keep))) rmSync(join(undoDir, old.id), { recursive: true, force: true })
}
