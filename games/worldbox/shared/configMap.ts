// The suite mods' settings in the core's config editor. Studio reads each mod's settings class
// from its C# source (shared/mods/configs.ts: types, defaults, ranges, choices, the comment
// that explains it); this turns that into the core's ConfigSchema, so the Configs tab is the
// app's usual form (with history and undo) instead of a second editor. Pure.
//
// What doesn't fit a form field stays as it is in the file: maps and lists (species caps, a
// queue) are shown read-only, and the in-game updater switch is the app's job.

import type { ConfigField as StudioField, ConfigSchema as StudioSchema } from './mods/configs'
import type { ConfigField, ConfigSchema } from '../../../shared/config/schema'

// fields the app looks after itself (Studio hides these too)
export const MANAGED_BY_APP: Record<string, string> = {
  AutoUpdateMods: 'The app keeps the suite up to date, so the old in-game updater stays off.',
}

// Unity KeyCode names for the hotkey pickers (the file holds the number)
export type KeyCodes = Array<{ name: string; value: number }>

// "EnableAutoEspionage" -> "Enable auto espionage" (Studio's humanize)
export function humanize(name: string): string {
  const words = name
    .replace(/_/g, ' ')
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .replace(/([A-Z]+)([A-Z][a-z])/g, '$1 $2')
    .trim()
    .split(/\s+/)
  return words.map((w, i) => (i === 0 ? w[0].toUpperCase() + w.slice(1) : /^[A-Z0-9]{2,}$/.test(w) ? w : w.toLowerCase())).join(' ')
}

// the comment's "(range 15 to 60)" is shown as the field's limits already
function cleanHelp(text: string | undefined): string | undefined {
  if (!text) return undefined
  const t = text.replace(/\s*\(range\s+-?[\d.]+\s*(?:\.\.|-|to)\s*-?[\d.]+\)\s*/i, ' ').trim()
  return t || undefined
}

function oneField(f: StudioField, keyCodes: KeyCodes): ConfigField | null {
  const base = {
    key: f.name,
    label: humanize(f.name),
    ...(cleanHelp(f.description) ? { help: cleanHelp(f.description) } : {}),
    ...(f.section ? { category: f.section } : {}),
    side: 'client' as const,
  }
  switch (f.type) {
    case 'bool':
      return { ...base, type: 'bool', ...(typeof f.default === 'boolean' ? { default: f.default } : {}) }
    case 'int':
    case 'float':
      return {
        ...base, type: f.type,
        ...(f.min !== undefined ? { min: f.min } : {}),
        ...(f.max !== undefined ? { max: f.max } : {}),
        ...(f.type === 'float' && f.min !== undefined && f.max !== undefined && f.max - f.min <= 2 ? { step: 0.01 } : {}),
        ...(typeof f.default === 'number' ? { default: f.default } : {}),
      }
    case 'string':
      if (f.choices?.length) return { ...base, type: 'enum', options: f.choices.map(c => ({ value: c, label: c })), ...(typeof f.default === 'string' ? { default: f.default } : {}) }
      return { ...base, type: 'string', ...(typeof f.default === 'string' ? { default: f.default } : {}) }
    case 'enum':
      if (!f.enumValues?.length) return null
      return {
        ...base, type: 'enum',
        options: f.enumValues.map(e => ({ value: String(e.value), label: humanize(e.name) })),
        ...(typeof f.default === 'number' ? { default: String(f.default) } : {}),
      }
    case 'keycode': {
      const options = keyCodes.map(k => ({ value: String(k.value), label: k.name }))
      if (typeof f.default === 'number' && !options.some(o => o.value === String(f.default))) options.unshift({ value: String(f.default), label: `Key ${f.default}` })
      return { ...base, type: 'enum', options, ...(typeof f.default === 'number' ? { default: String(f.default) } : {}), help: [cleanHelp(f.description), 'A key on the keyboard.'].filter(Boolean).join(' ') }
    }
    case 'map':
    case 'list':
      return { ...base, type: 'string', readOnly: true, advanced: true, help: [cleanHelp(f.description), 'A list the mod keeps itself; change it in the game.'].filter(Boolean).join(' ') }
    default:
      return null
  }
}

// The core form for one settings file
export function toCoreSchema(s: StudioSchema, keyCodes: KeyCodes): ConfigSchema {
  const fields: ConfigField[] = []
  const categories: string[] = []
  for (const f of s.fields) {
    if (f.name in MANAGED_BY_APP) continue
    const c = oneField(f, keyCodes)
    if (!c) continue
    fields.push(c)
    if (c.category && !categories.includes(c.category)) categories.push(c.category)
  }
  // fields before the first section comment go first, under "General"
  return { fields, categories: ['General', ...categories] }
}

// The id a settings file has in the Configs tab: <mod folder>.<file without .json>, made safe
// for the core's id check ([A-Za-z0-9_.-]{1,64})
export function configFileId(folder: string, fileName: string): string {
  return `${folder}.${fileName.replace(/\.json$/i, '')}`.replace(/[^A-Za-z0-9_.-]/g, '_').slice(0, 64)
}

// "corescale_config.json" of CoreScale -> "CoreScale"; a second file of the same mod
// ("apexfactions_dragons_config.json") -> "ApexFactions: dragons"
export function configFileLabel(modName: string, fileName: string, folder: string): string {
  const stem = fileName.replace(/_config\.json$/i, '').replace(/\.json$/i, '')
  const own = folder.toLowerCase()
  const extra = stem.toLowerCase().startsWith(own) ? stem.slice(own.length).replace(/^_+/, '') : ''
  return extra && stem.toLowerCase() !== own ? `${modName}: ${humanize(extra).toLowerCase()}` : modName
}
