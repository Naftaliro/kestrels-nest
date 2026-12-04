// NeoModLoader's own on/off switch: StreamingAssets/mods/NML/mod_compile_records.json, keyed by
// mod UID, with a "disabled" flag per mod (utils/ModInfoUtils.cs isModDisabled/setModDisabled).
// The same file holds compile timestamps; zeroing them makes NML recompile that mod next start.
// NML reads the file once at startup and rewrites all of it whenever it saves, so it must only
// be edited while the game is closed. Unknown fields are kept as they are.

import { promises as fs } from 'fs'
import path from 'path'

export interface CompileRecord {
  dependencies: string[]
  disabled: boolean
  mod_id: string
  optional_dependencies: string[]
  compile_environment?: string | null
  /** .NET ticks of the newest source file at the last compile */
  timestamp: number | string
  /** .NET ticks of the last successful compile */
  compile_timestamp: number | string
  [extra: string]: unknown
}

export type CompileRecords = Record<string, CompileRecord>

export function newRecord(uid: string): CompileRecord {
  return { dependencies: [], disabled: false, mod_id: uid, optional_dependencies: [], timestamp: 0, compile_timestamp: 0 }
}

/**
 * Parse the records file. Ticks (~6.4e17) are beyond 2^53, so they're read as text first and
 * kept exact: JSON.parse would round them, and writing a rounded compile_timestamp back could
 * make NML think a mod is older/newer than it is.
 */
export function parseRecords(text: string): CompileRecords {
  const trimmed = text.replace(/^﻿/, '').trim()
  if (!trimmed) return {}
  const safe = trimmed.replace(/("(?:timestamp|compile_timestamp)"\s*:\s*)(-?\d+)/g, '$1"__big:$2"')
  const raw = JSON.parse(safe) as Record<string, Record<string, unknown>> | null
  const out: CompileRecords = {}
  if (!raw || typeof raw !== 'object') return out
  for (const [uid, rec] of Object.entries(raw)) {
    if (!rec || typeof rec !== 'object') continue
    const big = (v: unknown): number | string => {
      if (typeof v === 'string' && v.startsWith('__big:')) {
        const s = v.slice(6)
        return Number.isSafeInteger(Number(s)) ? Number(s) : s
      }
      return typeof v === 'number' ? v : 0
    }
    out[uid] = {
      ...rec,
      dependencies: Array.isArray(rec.dependencies) ? (rec.dependencies as string[]) : [],
      disabled: rec.disabled === true,
      mod_id: typeof rec.mod_id === 'string' ? rec.mod_id : uid,
      optional_dependencies: Array.isArray(rec.optional_dependencies) ? (rec.optional_dependencies as string[]) : [],
      timestamp: big(rec.timestamp),
      compile_timestamp: big(rec.compile_timestamp),
    }
  }
  return out
}

/** Serialize like Newtonsoft's Formatting.Indented (2 spaces), keeping big tick values exact. */
export function serializeRecords(records: CompileRecords): string {
  const marked: Record<string, unknown> = {}
  for (const [uid, rec] of Object.entries(records)) {
    marked[uid] = {
      ...rec,
      timestamp: `__big:${rec.timestamp}`,
      compile_timestamp: `__big:${rec.compile_timestamp}`,
    }
  }
  return JSON.stringify(marked, null, 2).replace(/"__big:(-?\d+)"/g, '$1')
}

export interface RecordsFile {
  path: string
  records: CompileRecords
  /** UIDs from the legacy NML/disabled_mods.txt (NML folds these in and deletes the file) */
  legacyDisabled: string[]
  /** The file was there but couldn't be read; it's kept as a .corrupt copy before it's replaced */
  unreadable?: boolean
}

export async function readRecordsFile(nmlDir: string): Promise<RecordsFile> {
  const p = path.join(nmlDir, 'mod_compile_records.json')
  let records: CompileRecords = {}
  let unreadable = false
  try {
    records = parseRecords(await fs.readFile(p, 'utf8'))
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code !== 'ENOENT') {
      // NML itself falls back to an empty table when the file is unreadable; do the same
      records = {}
      unreadable = true
    }
  }
  let legacyDisabled: string[] = []
  try {
    legacyDisabled = (await fs.readFile(path.join(nmlDir, 'disabled_mods.txt'), 'utf8'))
      .split(/\r?\n/).map(s => s.trim()).filter(Boolean)
  } catch { /* none */ }
  return { path: p, records, legacyDisabled, ...(unreadable ? { unreadable } : {}) }
}

export function isDisabled(file: RecordsFile, uid: string): boolean {
  return file.records[uid]?.disabled === true || file.legacyDisabled.includes(uid)
}

export function setDisabled(records: CompileRecords, uid: string, disabled: boolean): void {
  const rec = records[uid] ?? (records[uid] = newRecord(uid))
  rec.disabled = disabled
}

/** NML's clearModCompileTimestamp: forces a recompile of that mod at next start. */
export function clearCompileTimestamp(records: CompileRecords, uid: string): void {
  const rec = records[uid] ?? (records[uid] = newRecord(uid))
  rec.timestamp = 0
  rec.compile_timestamp = 0
}

/** Write the records (and fold in + remove the legacy disabled_mods.txt) atomically. */
export async function writeRecordsFile(nmlDir: string, file: RecordsFile): Promise<void> {
  for (const uid of file.legacyDisabled) setDisabled(file.records, uid, true)
  await fs.mkdir(nmlDir, { recursive: true })
  // every other mod's on/off state was in there: keep what was there before replacing it
  if (file.unreadable) {
    await fs.copyFile(file.path, `${file.path}.corrupt-${Date.now()}`).catch(() => {})
    file.unreadable = false
  }
  const tmp = `${file.path}.tmp-${process.pid}-${Date.now()}`
  await fs.writeFile(tmp, serializeRecords(file.records), 'utf8')
  await fs.rename(tmp, file.path)
  if (file.legacyDisabled.length) {
    await fs.rm(path.join(nmlDir, 'disabled_mods.txt'), { force: true })
    file.legacyDisabled = []
  }
}
