// Difficulty & pace presets: named groups of suite mod settings applied together. The data lives
// in presets.json (shared with tools/balancelab, which runs worlds with each preset). Pure logic
// here: checking a preset against the mods' config schemas and listing what applying it changes.

import presetData from './presets.json'
import { validateConfig, type ConfigSchema } from './configs'

/** mod folder -> settings file -> values */
export type PresetSettings = Record<string, Record<string, Record<string, unknown>>>

export interface Preset {
  id: string
  name: string
  tagline: string
  description: string
  settings: PresetSettings
}

export const PRESETS: Preset[] = (presetData as { presets: Preset[] }).presets

export function findPreset(id: unknown): Preset | undefined {
  return typeof id === 'string' ? PRESETS.find(p => p.id === id) : undefined
}

/** Problems with a preset given each mod folder's config schemas (empty = fine). */
export function checkPreset(preset: Preset, schemasByFolder: Record<string, ConfigSchema[]>): string[] {
  const problems: string[] = []
  for (const [folder, files] of Object.entries(preset.settings)) {
    const schemas = schemasByFolder[folder]
    if (!schemas) { problems.push(`${preset.id}: unknown mod ${folder}`); continue }
    for (const [fileName, values] of Object.entries(files)) {
      const schema = schemas.find(s => s.fileName === fileName)
      if (!schema) { problems.push(`${preset.id}: ${folder} has no ${fileName}`); continue }
      for (const key of Object.keys(values)) {
        if (!schema.fields.some(f => f.name === key)) problems.push(`${preset.id}: ${folder}/${fileName} has no setting ${key}`)
      }
      const res = validateConfig(schema, values)
      for (const [k, msg] of Object.entries(res.errors)) problems.push(`${preset.id}: ${folder}/${fileName} ${k}: ${msg}`)
    }
  }
  return problems
}

export interface PresetChange {
  folder: string
  fileName: string
  key: string
  label: string
  from: unknown
  to: unknown
}

/** Turn "EnableAutoEspionage" into "Enable auto espionage" for the change list */
export function settingLabel(key: string): string {
  const words = key.replace(/([a-z0-9])([A-Z])/g, '$1 $2').replace(/([A-Z]+)([A-Z][a-z])/g, '$1 $2').split(' ')
  return words.map((w, i) => (i === 0 ? w : /^[A-Z0-9]{2,}$/.test(w) ? w : w.toLowerCase())).join(' ')
}

function same(a: unknown, b: unknown): boolean {
  if (typeof a === 'number' && typeof b === 'number') return Math.abs(a - b) < 1e-9
  return JSON.stringify(a) === JSON.stringify(b)
}

/**
 * What applying the preset would change, given the current values of each installed mod's
 * settings files (folder -> file -> values). Mods that aren't installed are listed in `skipped`.
 */
export function presetChanges(preset: Preset, current: Record<string, Record<string, Record<string, unknown>> | undefined>): { changes: PresetChange[]; unchanged: number; skipped: string[] } {
  const changes: PresetChange[] = []
  const skipped: string[] = []
  let unchanged = 0
  for (const [folder, files] of Object.entries(preset.settings)) {
    const cur = current[folder]
    if (!cur) { skipped.push(folder); continue }
    for (const [fileName, values] of Object.entries(files)) {
      const now = cur[fileName] ?? {}
      for (const [key, to] of Object.entries(values)) {
        const from = now[key]
        if (same(from, to)) unchanged++
        else changes.push({ folder, fileName, key, label: settingLabel(key), from, to })
      }
    }
  }
  return { changes, unchanged, skipped }
}
