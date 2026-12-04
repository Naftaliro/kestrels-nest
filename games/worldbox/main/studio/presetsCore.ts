// Applying a difficulty & pace preset to the installed suite mods. Before anything is written, the
// settings files the preset touches are copied into a backup folder (with a manifest saying
// which files didn't exist yet), so "Undo last preset" puts them back exactly. The files live in
// each mod's data folder (mods_config/<UID>/); a mod that hasn't started since 1.2 still has its
// old copy in the mod folder, which is what gets backed up then, and undo writes it back to the
// data folder (the mod reads that one first, so it's the same settings). No Electron here,
// so tests run it against fake game folders; mods.ts wires it to IPC.

import { promises as fs } from 'fs'
import path from 'path'
import { dataWritePath, discoverMods, GameRunningError, readModConfig, resolveDataFile, writeModConfig, type ConfigSchema, type ModDataLocation } from '../../shared/mods'
import { PRESETS, findPreset, presetChanges, type Preset, type PresetChange } from '../../shared/mods/presets'
import { bundledMods, configSchemasFor, dataLocation, friendlyError, type ModsDeps, type OpResult } from './modsCore'

export interface PresetInfo {
  id: string
  name: string
  tagline: string
  description: string
}

export interface PresetPreview {
  preset: PresetInfo
  changes: PresetChange[]
  unchanged: number
  /** mods the preset sets but that aren't installed (e.g. ModernAge) */
  skipped: string[]
}

export interface PresetBackupInfo {
  id: string
  presetId: string
  presetName: string
  created: string
}

interface BackupManifest {
  presetId: string
  presetName: string
  created: string
  files: { folder: string; fileName: string; existed: boolean }[]
}

const KEEP_BACKUPS = 10
const BACKUP_ID = /^\d{8}T\d{6}-\d{3}-[a-z0-9-]{1,40}$/

export function listPresets(): PresetInfo[] {
  return PRESETS.map(({ id, name, tagline, description }) => ({ id, name, tagline, description }))
}

interface Target { folder: string; loc: ModDataLocation; schemas: ConfigSchema[] }

/** Installed suite mods the preset touches: folder -> where its settings live + its schemas */
async function targets(deps: ModsDeps, preset: Preset): Promise<Map<string, Target>> {
  const out = new Map<string, Target>()
  const bundled = await bundledMods(deps.resourcesDir)
  const inv = await discoverMods(deps.install)
  for (const folder of Object.keys(preset.settings)) {
    const b = bundled.find(x => x.folder === folder)
    if (!b) continue
    const mod = inv.mods.find(m => m.uid === b.decl.uid && m.source === 'mods' && !m.shadowedBy)
      ?? (deps.modsConfigDir ? inv.mods.find(m => m.uid === b.decl.uid && m.source === 'workshop' && !m.shadowedBy) : undefined)
    if (!mod) continue
    out.set(folder, { folder, loc: dataLocation(deps, mod), schemas: await configSchemasFor(b) })
  }
  return out
}

async function currentValues(t: Map<string, Target>, preset: Preset): Promise<Record<string, Record<string, Record<string, unknown>>>> {
  const cur: Record<string, Record<string, Record<string, unknown>>> = {}
  for (const [folder, files] of Object.entries(preset.settings)) {
    const tg = t.get(folder)
    if (!tg) continue
    cur[folder] = {}
    for (const fileName of Object.keys(files)) {
      const schema = tg.schemas.find(s => s.fileName === fileName)
      if (schema) cur[folder][fileName] = (await readModConfig(tg.loc, schema)).values
    }
  }
  return cur
}

export async function previewPreset(deps: ModsDeps, id: string): Promise<PresetPreview | null> {
  const preset = findPreset(id)
  if (!preset) return null
  const t = await targets(deps, preset)
  const res = presetChanges(preset, await currentValues(t, preset))
  const { name, tagline, description } = preset
  return { preset: { id, name, tagline, description }, ...res }
}

function stamp(d = new Date()): string {
  const p = (n: number, w = 2) => String(n).padStart(w, '0')
  return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}T${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}-${p(d.getMilliseconds(), 3)}`
}

export async function applyPreset(deps: ModsDeps, id: string, backupRoot: string): Promise<OpResult & { changed?: number; skipped?: string[]; backup?: string }> {
  try {
    const preset = findPreset(id)
    if (!preset) return { success: false, message: 'Unknown preset.' }
    if (await deps.isGameRunning()) throw new GameRunningError()
    const t = await targets(deps, preset)
    if (t.size === 0) return { success: false, message: 'None of the mods this preset changes are installed.' }

    // 1. back up every file we're about to touch
    const backupId = `${stamp()}-${preset.id}`
    const dir = path.join(backupRoot, backupId)
    await fs.mkdir(dir, { recursive: true })
    const manifest: BackupManifest = { presetId: preset.id, presetName: preset.name, created: new Date().toISOString(), files: [] }
    for (const [folder, files] of Object.entries(preset.settings)) {
      const tg = t.get(folder)
      if (!tg) continue
      for (const fileName of Object.keys(files)) {
        if (!tg.schemas.some(s => s.fileName === fileName)) continue
        const { path: src, where } = await resolveDataFile(tg.loc, fileName)
        let existed = where !== 'none'
        if (existed) { try { await fs.copyFile(src, path.join(dir, `${folder}__${fileName}`)) } catch { existed = false } }
        manifest.files.push({ folder, fileName, existed })
      }
    }
    await fs.writeFile(path.join(dir, 'manifest.json'), JSON.stringify(manifest, null, 2), 'utf8')

    // 2. write the preset's values over each file (other settings are kept)
    let changed = 0
    const skipped: string[] = []
    for (const [folder, files] of Object.entries(preset.settings)) {
      const tg = t.get(folder)
      if (!tg) { skipped.push(folder); continue }
      for (const [fileName, values] of Object.entries(files)) {
        const schema = tg.schemas.find(s => s.fileName === fileName)
        if (!schema) continue
        const res = await writeModConfig(tg.loc, schema, values)
        if (!res.ok) throw new Error(`${folder}: ${Object.entries(res.errors).map(([k, v]) => `${k} ${v}`).join(', ')}`)
        changed += Object.keys(values).length
      }
    }
    await pruneBackups(backupRoot)
    return { success: true, changed, skipped, backup: backupId, message: `${preset.name} applied. It takes effect the next time WorldBox starts.` }
  } catch (e) {
    return { success: false, message: friendlyError(e) }
  }
}

export async function listPresetBackups(backupRoot: string): Promise<PresetBackupInfo[]> {
  let names: string[] = []
  try { names = await fs.readdir(backupRoot) } catch { return [] }
  const out: PresetBackupInfo[] = []
  for (const n of names.filter(x => BACKUP_ID.test(x)).sort().reverse()) {
    try {
      const m = JSON.parse(await fs.readFile(path.join(backupRoot, n, 'manifest.json'), 'utf8')) as BackupManifest
      out.push({ id: n, presetId: m.presetId, presetName: m.presetName, created: m.created })
    } catch { /* unfinished backup: ignore */ }
  }
  return out
}

async function pruneBackups(backupRoot: string): Promise<void> {
  const all = await listPresetBackups(backupRoot)
  for (const b of all.slice(KEEP_BACKUPS)) await fs.rm(path.join(backupRoot, b.id), { recursive: true, force: true })
}

/** Put back the settings files exactly as they were before the most recent preset. */
export async function undoLastPreset(deps: ModsDeps, backupRoot: string): Promise<OpResult> {
  try {
    if (await deps.isGameRunning()) throw new GameRunningError()
    const last = (await listPresetBackups(backupRoot))[0]
    if (!last) return { success: false, message: 'There is no preset to undo.' }
    const dir = path.join(backupRoot, last.id)
    const m = JSON.parse(await fs.readFile(path.join(dir, 'manifest.json'), 'utf8')) as BackupManifest
    // only the folders listed in the manifest, whatever the preset says today
    const t = await targets(deps, { id: m.presetId, name: m.presetName, tagline: '', description: '', settings: Object.fromEntries(m.files.map(f => [f.folder, {}])) })
    for (const f of m.files) {
      if (!/^[\w.-]+\.json$/.test(f.fileName) || !/^[\w.-]+$/.test(f.folder)) continue
      const tg = t.get(f.folder)
      if (!tg) continue
      const dst = await dataWritePath(tg.loc, f.fileName)
      if (f.existed) {
        const tmp = `${dst}.tmp-${process.pid}`
        await fs.copyFile(path.join(dir, `${f.folder}__${f.fileName}`), tmp)
        await fs.rename(tmp, dst)
      } else {
        await fs.rm(dst, { force: true })
      }
    }
    await fs.rm(dir, { recursive: true, force: true })
    return { success: true, message: `Settings put back to how they were before ${m.presetName}.` }
  } catch (e) {
    return { success: false, message: friendlyError(e) }
  }
}
